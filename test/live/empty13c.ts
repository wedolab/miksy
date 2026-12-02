// Живая проверка круга 13c: как агенты ведут себя с пустым MCP-сервером, который завершается. Песочница во временном
// каталоге (дом, CODEX_HOME, XDG — свои). Четыре сервера-заглушки (test/live/empty13c.mjs): e_stay (живёт — как сейчас),
// e_init (выход после initialized), e_tools (выход после tools/list), e_refuse (ошибка initialize и выход) и обычный
// ok (для сравнения). Codex — app-server: thread/start, ожидание, mcpServerStatus/list, ещё ожидание (повторные запуски);
// opencode — opencode serve: GET /mcp дважды с паузой. Итог — таблица: статус у агента, сколько раз запускался, ошибки.
// Не входит в bun test.   bun test/live/empty13c.ts [codex,opencode]
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const STUB = `${HERE}/test/live/empty13c.mjs`;
const OK = `${HERE}/test/live/stub.mjs`;
const BUN = process.execPath.replaceAll("\\", "/");
const agents = (process.argv[2] ?? "codex,opencode").split(",").filter(Boolean);
mkdirSync(join(tmpdir(), "q13c"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q13c")), "box").replaceAll("\\", "/");
if (!root.includes("/q13c/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, logs = `${root}/logs`, p1 = `${root}/work/p1`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.codex`, `${home}/.config`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, p1, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });
Bun.spawnSync(["git", "init", "-q", p1]);
const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+|XDG_\w+)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`, CODEX_HOME: `${home}/.codex`, CLAUDE_CONFIG_DIR: `${home}/.claude`,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache` };
};
const MODES = ["stay", "init", "tools", "refuse"] as const;
const names = [...MODES.map((m) => `e_${m}`), "ok"];
const argsOf = (n: string) => (n === "ok" ? [OK, "--name", "ok", "--log", `${logs}/ok.jsonl`] : [STUB, n.slice(2), `${logs}/${n}.jsonl`]);
const events = (n: string) => existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const starts = (n: string) => events(n).filter((e) => e.ev === "start").length;
const reset = () => { for (const n of names) rmSync(`${logs}/${n}.jsonl`, { force: true }); };
const table: Record<string, Record<string, string>> = {};

// Codex: app-server, сессия (thread/start), статус серверов, повторные запуски за ~40 с
async function codex() {
  const toml = names.map((n) => `[mcp_servers.${n}]\ncommand = ${JSON.stringify(BUN)}\nargs = ${JSON.stringify(argsOf(n))}\n`).join("\n");
  put(`${home}/.codex/config.toml`, toml);
  reset();
  const p = Bun.spawn(["codex", "app-server"], { cwd: p1, env: { ...env(), PWD: p1 }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const pending = new Map<number, (v: any) => void>();
  const notes: any[] = [];
  let id = 0;
  const send = (method: string, params: unknown) => new Promise<any>((res) => { const i = ++id; pending.set(i, res); p.stdin.write(JSON.stringify({ id: i, method, params }) + "\n"); p.stdin.flush(); });
  (async () => {
    let buf = "";
    for await (const chunk of p.stdout) {
      buf += new TextDecoder().decode(chunk);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } else if (m.method) notes.push(m);
      }
    }
    for (const [k, res] of pending) { res({ error: "app-server завершился" }); pending.delete(k); }
  })();
  const timer = setTimeout(() => p.kill(), 150000);
  try {
    await send("initialize", { clientInfo: { name: "q13c", version: "1.0.0" } });
    p.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const thread = await Promise.race([send("thread/start", { cwd: p1, ephemeral: true }), Bun.sleep(30000).then(() => ({}))]);
    await Bun.sleep(10000);
    const list1 = await Promise.race([send("mcpServerStatus/list", { detail: "full", threadId: thread.result?.thread?.id }), Bun.sleep(20000).then(() => ({}))]);
    const s1 = Object.fromEntries(names.map((n) => [n, starts(n)]));
    await Bun.sleep(30000);
    const list2 = await Promise.race([send("mcpServerStatus/list", { detail: "full", threadId: thread.result?.thread?.id }), Bun.sleep(20000).then(() => ({}))]);
    writeFileSync(`${logs}/codex-status.json`, JSON.stringify({ list1, list2, notes: notes.filter((n) => /mcp|error|warn/i.test(JSON.stringify(n))).slice(0, 50) }, null, 2));
    const by = (l: any, n: string) => (l.result?.data ?? []).find((s: any) => s.name === n);
    for (const n of names) {
      const a = by(list1, n), b = by(list2, n);
      const errs = notes.filter((x) => JSON.stringify(x).includes(n) && /error|fail|warn/i.test(JSON.stringify(x))).map((x) => x.method);
      table[`codex ${n}`] = { "статус 1": a ? `${a.authStatus ?? ""} tools:${Object.keys(a.tools ?? {}).length}` : "нет", "статус 2": b ? `tools:${Object.keys(b.tools ?? {}).length}` : "нет", "запусков (10 с / 40 с)": `${s1[n]} / ${starts(n)}`, "уведомления об ошибке": [...new Set(errs)].join(",") || "—" };
    }
  } finally {
    clearTimeout(timer); p.stdin.end();
    // Windows: дерево целиком (codex из npm — обёртка и exe), иначе процесс песочницы останется
    if (process.platform === "win32") Bun.spawnSync(["taskkill", "/pid", String(p.pid), "/T", "/F"], { stdout: "pipe", stderr: "pipe" });
    p.kill(); await p.exited;
  }
}

// opencode: mcp list (подключается к каждому серверу) — дважды с паузой; служба opencode остаётся между ними
async function opencode() {
  put(`${home}/.config/opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { servers: Object.fromEntries(names.map((n) => [n, { type: "local", command: [BUN, ...argsOf(n)] }])) } }, null, 2));
  reset();
  const strip = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  const list = () => { let t = ""; for (let i = 0; i < 3 && !/\bok\b/.test(t); i++) { const r = Bun.spawnSync(["opencode", "mcp", "list"], { cwd: p1, env: { ...env(), PWD: p1 }, stdout: "pipe", stderr: "pipe", timeout: 240000 }); t = strip(r.stdout.toString() + r.stderr.toString()); } return t; };
  try {
    const t1 = list();
    const s1 = Object.fromEntries(names.map((n) => [n, starts(n)]));
    await Bun.sleep(30000);
    const t2 = list();
    writeFileSync(`${logs}/opencode-mcp-list.txt`, t1 + "\n----\n" + t2);
    const line = (t: string, n: string) => t.split("\n").find((l) => new RegExp(`\\b${n}\\b`).test(l))?.trim().replace(/\s+/g, " ").slice(0, 90) ?? "нет";
    for (const n of names) table[`opencode ${n}`] = { "статус 1": line(t1, n), "статус 2": line(t2, n), "запусков (10 с / 40 с)": `${s1[n]} / ${starts(n)}`, "уведомления об ошибке": "—" };
  } finally { Bun.spawnSync(["opencode", "service", "stop"], { cwd: p1, env: env(), stdout: "pipe", stderr: "pipe" }); }
}

if (agents.includes("codex")) await codex();
if (agents.includes("opencode")) await opencode();
console.table(table);
writeFileSync(`${logs}/table.json`, JSON.stringify(table, null, 2));
console.log(`логи: ${logs}`);
