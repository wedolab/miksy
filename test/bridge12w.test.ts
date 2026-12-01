// Круг 12w: мост miksy — поток сообщений сервера (GET): уведомления и запросы сервера доходят до агента, ответы агента —
// на сервер; 405 — тихо без потока; обрыв — переподключение с Last-Event-ID и пределом; 404 — восстановление сессии;
// EOF — поток закрыт до DELETE; 202 на запрос — ответ из потока; события в SSE-ответе POST; тексты редиректа и
// устаревшего транспорта. Локальный сервер — в этом процессе, мост — отдельным процессом
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BRIDGE = join(import.meta.dir, "..", "src", "bridge.ts");
const TOK = "tok-12w-secret-value";
const secrets = mkdtempSync(join(tmpdir(), "b12w-"));
mkdirSync(secrets, { recursive: true });
writeFileSync(join(secrets, "TOK"), TOK + "\n");

type Mode = { get: "stream" | "405" | "drop-once" | "empty" | "404-once"; post?: "202-then-stream" | "sse-events" | "redirect" | "legacy" };
let mode: Mode = { get: "stream" };
let sessions = 0;
const seen: { method: string; rpc?: string; id?: unknown; session?: string | null; last?: string | null; auth?: string | null; result?: unknown }[] = [];
const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
let streamAborted = 0;
const enc = new TextEncoder();
const sse = (o: object, id?: string, retry?: number) => enc.encode(`${retry ? `retry: ${retry}\n` : ""}${id ? `id: ${id}\n` : ""}data: ${JSON.stringify(o)}\n\n`);
let gets = 0, got404 = false;
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1", idleTimeout: 0,
  async fetch(req) {
    const session = req.headers.get("mcp-session-id");
    const auth = req.headers.get("authorization");
    if (req.method === "DELETE") { seen.push({ method: "DELETE", session }); return new Response(null, { status: 200 }); }
    if (req.method === "GET") {
      gets++;
      seen.push({ method: "GET", session, last: req.headers.get("last-event-id"), auth });
      if (mode.get === "405") return new Response("no", { status: 405 });
      if (mode.get === "404-once" && !got404) { got404 = true; return new Response("gone", { status: 404 }); }
      if (mode.get === "empty") return new Response(enc.encode("retry: 50\n\n"), { headers: { "content-type": "text/event-stream" } });
      if (mode.get === "drop-once" && gets === 1)
        return new Response(new ReadableStream({ start(c) { c.enqueue(sse({ jsonrpc: "2.0", method: "notifications/message", params: { data: "first" } }, "7", 50)); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
      return new Response(new ReadableStream({
        start(c) {
          streams.push(c);
          c.enqueue(sse({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }, "1"));
          c.enqueue(sse({ jsonrpc: "2.0", id: "srv-1", method: "roots/list" }, "2"));
          c.enqueue(sse({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: `token is ${TOK}` } }, "3"));
        },
        cancel() { streamAborted++; },
      }), { headers: { "content-type": "text/event-stream" } });
    }
    const body: any = await req.json();
    seen.push({ method: "POST", rpc: body?.method, id: body?.id, session, auth, ...(body?.method === undefined && { result: body?.result }) });
    if (mode.post === "redirect") return new Response(null, { status: 302, headers: { location: "https://other.example.net/login?x=1" } });
    if (mode.post === "legacy" && body?.method === "initialize") return new Response("no", { status: 405 });
    if (body?.method === "initialize") {
      sessions++;
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "s12w", version: "1" } } }, { headers: { "mcp-session-id": `s${sessions}` } });
    }
    if (body?.id === undefined || body?.method === undefined) return new Response(null, { status: 202 });
    if (mode.post === "202-then-stream" && body.method === "tools/list") {
      setTimeout(() => streams.at(-1)?.enqueue(sse({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "late", inputSchema: { type: "object" } }] } })), 200);
      return new Response(null, { status: 202 });
    }
    if (mode.post === "sse-events" && body.method === "tools/list")
      return new Response(new ReadableStream({ start(c) {
        c.enqueue(sse({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1, echo: req.headers.get("x-env") } }));
        c.enqueue(sse({ jsonrpc: "2.0", id: "srv-in-post", method: "sampling/createMessage", params: {} }));
        c.enqueue(sse({ jsonrpc: "2.0", id: body.id, result: { tools: [] } }));
        c.close();
      } }), { headers: { "content-type": "text/event-stream" } });
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [] } });
  },
});
afterAll(() => server.stop(true));
const URL = `http://127.0.0.1:${server.port}/mcp`;

// Мост как агент: строки JSON-RPC в stdin, сообщения из stdout
function bridge(extra: string[] = [], env: Record<string, string> = {}) {
  const p = Bun.spawn([process.execPath, "--no-env-file", BRIDGE, "--name", "t", "--secrets", secrets, "--url", URL, "--header", "Authorization=Bearer {secret:TOK}", ...extra],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  const msgs: any[] = [];
  let raw = "";
  (async () => {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of p.stdout) {
      const t = dec.decode(chunk);
      raw += t;
      buf += t;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { msgs.push(JSON.parse(line)); } catch { /* не JSON */ } }
    }
  })();
  const send = (o: object) => { p.stdin.write(JSON.stringify(o) + "\n"); p.stdin.flush(); };
  const until = async (f: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await Bun.sleep(25); return f(); };
  const init = async () => {
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await until(() => msgs.some((m) => m.id === 1));
  };
  const close = async () => { p.stdin.end(); await p.exited; return { raw, err: await new Response(p.stderr).text() }; };
  return { p, msgs, send, until, init, close };
}
const reset = (m: Mode) => { mode = m; seen.length = 0; gets = 0; got404 = false; streams.length = 0; streamAborted = 0; };

describe("12w: поток сообщений сервера (GET)", () => {
  test("уведомление и запрос сервера — агенту, ответ агента — серверу; секрет маскирован; EOF — поток закрыт, DELETE ушёл", async () => {
    reset({ get: "stream" });
    const b = bridge();
    await b.init();
    expect(await b.until(() => b.msgs.some((m) => m.method === "notifications/tools/list_changed"))).toBe(true);
    expect(await b.until(() => b.msgs.some((m) => m.method === "roots/list" && m.id === "srv-1"))).toBe(true);
    const get = seen.find((s) => s.method === "GET")!;
    expect(get.session).toBe(`s${sessions}`);
    expect(get.auth).toBe(`Bearer ${TOK}`);
    b.send({ jsonrpc: "2.0", id: "srv-1", result: { roots: [] } });
    expect(await b.until(() => seen.some((s) => s.method === "POST" && s.id === "srv-1" && s.result !== undefined))).toBe(true);
    expect(await b.until(() => b.msgs.some((m) => m.method === "notifications/message"))).toBe(true);
    const { raw, err } = await b.close();
    expect(raw).toContain("token is <secret:TOK>");
    expect(raw + err).not.toContain(TOK);
    expect(seen.some((s) => s.method === "DELETE")).toBe(true);
    expect(streamAborted).toBeGreaterThan(0);
  }, 30000);

  test("405 — без потока и без строки в stderr; запросы работают", async () => {
    reset({ get: "405" });
    const b = bridge();
    await b.init();
    await b.until(() => seen.some((s) => s.method === "GET"));
    b.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(await b.until(() => b.msgs.some((m) => m.id === 2 && m.result))).toBe(true);
    await Bun.sleep(300);
    const { err } = await b.close();
    expect(err).toBe("");
    expect(gets).toBe(1);
  }, 30000);

  test("обрыв — переподключение с Last-Event-ID", async () => {
    reset({ get: "drop-once" });
    const b = bridge();
    await b.init();
    expect(await b.until(() => seen.filter((s) => s.method === "GET").length >= 2)).toBe(true);
    expect(seen.filter((s) => s.method === "GET")[1]!.last).toBe("7");
    await b.close();
  }, 30000);

  test("обрывы без событий — предел: 5 попыток, одна строка, без бесконечного цикла", async () => {
    reset({ get: "empty" });
    const b = bridge();
    await b.init();
    await Bun.sleep(3000);
    const { err } = await b.close();
    expect(gets).toBe(5);
    expect(err).toContain("поток сообщений сервера 127.0.0.1");
    expect(err).toContain("обрывается (5 раз подряд) — больше не переподключаюсь; ответы на запросы идут как обычно");
  }, 30000);

  test("404 на поток — восстановление сессии и поток новой сессии", async () => {
    reset({ get: "404-once" });
    const before = sessions;
    const b = bridge();
    await b.init();
    expect(await b.until(() => seen.filter((s) => s.method === "GET").length >= 2)).toBe(true);
    const g = seen.filter((s) => s.method === "GET");
    expect(g[0]!.session).toBe(`s${before + 1}`);
    expect(g[1]!.session).toBe(`s${before + 2}`);
    await b.close();
  }, 30000);

  test("202 на запрос — ответ приходит из потока", async () => {
    reset({ get: "stream", post: "202-then-stream" });
    const b = bridge();
    await b.init();
    await b.until(() => streams.length > 0);
    b.send({ jsonrpc: "2.0", id: 5, method: "tools/list" });
    expect(await b.until(() => b.msgs.some((m) => m.id === 5 && m.result?.tools?.[0]?.name === "late"))).toBe(true);
    expect(b.msgs.some((m) => m.id === 5 && m.error)).toBe(false);
    await b.close();
  }, 30000);

  test("события сервера внутри SSE-ответа POST — агенту; переменная окружения ({env:}) маскируется", async () => {
    reset({ get: "405", post: "sse-events" });
    const b = bridge(["--header", "X-Env={env:B12W_VALUE}"], { B12W_VALUE: "env-value-12w-xyz" });
    await b.init();
    b.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    expect(await b.until(() => b.msgs.some((m) => m.id === 3 && m.result))).toBe(true);
    expect(b.msgs.some((m) => m.method === "notifications/progress")).toBe(true);
    expect(b.msgs.some((m) => m.method === "sampling/createMessage" && m.id === "srv-in-post")).toBe(true);
    const { raw } = await b.close();
    expect(raw).toContain("<secret:B12W_VALUE>");
    expect(raw).not.toContain("env-value-12w-xyz");
  }, 30000);
});

describe("12w: тексты для человека", () => {
  test("редирект — куда (только хост) и почему мост туда не идёт", async () => {
    reset({ get: "405", post: "redirect" });
    const b = bridge();
    b.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(await b.until(() => b.msgs.some((m) => m.id === 1 && m.error))).toBe(true);
    const m = b.msgs.find((x) => x.id === 1).error.message;
    expect(m).toContain(`127.0.0.1:${server.port} перенаправляет на other.example.net (HTTP 302) — мост по перенаправлениям не ходит, чтобы секретные заголовки не ушли на другой адрес; укажите в настройках сервера (слой или файл команды) конечный адрес`);
    expect(m).not.toContain("login?x=1");
    await b.close();
  }, 30000);

  test("устаревший транспорт HTTP+SSE — подсказка адреса Streamable HTTP", async () => {
    reset({ get: "405", post: "legacy" });
    const b = bridge();
    b.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(await b.until(() => b.msgs.some((m) => m.id === 1 && m.error))).toBe(true);
    expect(b.msgs.find((x) => x.id === 1).error.message).toContain("похоже, сервер на устаревшем транспорте HTTP+SSE (2024-11-05), мост miksy его не поддерживает; если у сервера есть адрес Streamable HTTP (обычно …/mcp), укажите его");
    await b.close();
  }, 30000);
});
