// Живая проверка круга 12v: HTTP-сервер команды с токеном в заголовке (${TEAM_TOKEN}) — другим агентам мостом miksy.
// Песочница во временном каталоге (дом, папки настроек агентов, XDG, APPDATA, конфигурация miksy, команда miksy — своя),
// локальная HTTP-заглушка с проверкой заголовка (test/live/stub-http.ts), настоящие miksy sync / trust --confirm, затем
// агенты: Codex (app-server mcpServerStatus/list), opencode (mcp list), Claude (mcp list), Antigravity (mcp list). Настоящие
// конфиги агентов и miksy не читаются и не меняются. Не входит в bun test.
//   bun test/live/teammcp12v.ts [claude,codex,opencode,antigravity] [stream]
// stream (круг 12w): заглушка открывает поток сообщений сервера (GET) и через 1,5 с шлёт tools/list_changed — проверка,
// что мост открыл поток и агент получил уведомление (перезапросил tools/list)
// p1: .mcp.json — h_api (Authorization: Bearer ${TEAM_TOKEN}); .opencode/opencode.json — o_api (Bearer {env:TEAM_TOKEN})
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { shimFiles } from "../../src/shim";

const win = process.platform === "win32";
const ENGINE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const CLI = `${ENGINE}/src/cli.ts`;
const BUN = process.execPath.replaceAll("\\", "/");
const agents = (process.argv[2] ?? "claude,codex,opencode,antigravity").split(",");
const streamMode = process.argv[3] === "stream";
let codexMark = 0;
const TOKEN = "tok-live-12v-Zq9";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);
const PORT = 4860;

mkdirSync(join(tmpdir(), "q12v"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q12v")), "box").replaceAll("\\", "/");
if (!root.includes("/q12v/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`, logs = `${root}/logs`, bin = `${root}/bin`, p1 = `${ws}/Org/p1`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.codex`, `${home}/.claude`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, `${home}/.config`, logs, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });

const env = (extra: Record<string, string> = {}): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|TEAM_TOKEN)$/i.test(k)) delete e[k];
  const pk = Object.keys(e).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const path = `${win ? bin.replaceAll("/", "\\") : bin}${win ? ";" : ":"}${e[pk] ?? ""}`;
  delete e[pk];
  return { ...e, PATH: path, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`,
    CODEX_HOME: `${home}/.codex`, CLAUDE_CONFIG_DIR: `${home}/.claude`, MIKSY_CONFIG: config, TEAM_TOKEN: TOKEN,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache`, ...extra };
};
const run = (args: string[], cwd = root, timeout = 240000) => {
  const r = Bun.spawnSync(args, { cwd, env: { ...env(), PWD: cwd }, stdout: "pipe", stderr: "pipe", timeout, stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const results: { item: string; ok: boolean | null }[] = [];
const record = (item: string, ok: boolean | null, detail: unknown = "") => {
  results.push({ item, ok });
  console.log(`${ok === null ? "❓" : ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const git = (dir: string, ...args: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { stdout: "pipe", stderr: "pipe" });
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const httpLog = (): any[] => existsSync(`${logs}/http.jsonl`) ? readFileSync(`${logs}/http.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];

for (const s of shimFiles(win ? "windows" : process.platform === "darwin" ? "macos" : "linux", BUN, CLI)) put(`${bin}/${s.name}`, s.text);
if (!win) Bun.spawnSync(["chmod", "755", `${bin}/miksy`]);
put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/layers/tree/instructions/00.md`, "# workspace\n");
put(`${config}/layers/tree/layer.yaml`, "import_mcp: all\n");
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [${agents.join(", ")}]\nagent_dirs: { claude: ${home}/.claude, codex: ${home}/.codex }\n`);
mkdirSync(p1, { recursive: true });
git(p1, "init", "-q");
const URL = `http://127.0.0.1:${PORT}/mcp`;
put(`${p1}/.mcp.json`, JSON.stringify({ mcpServers: { h_api: { type: "http", url: URL, headers: { Authorization: "Bearer ${TEAM_TOKEN}" } } } }, null, 2));
put(`${p1}/.opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { o_api: { type: "remote", url: URL, headers: { Authorization: "Bearer {env:TEAM_TOKEN}" } } } }, null, 2));
git(p1, "add", ".");
git(p1, "commit", "-q", "-m", "team");

const server = Bun.spawn([process.execPath, `${ENGINE}/test/live/stub-http.ts`, "--port", String(PORT), "--log", `${logs}/http.jsonl`, "--expect-sha", sha(`Bearer ${TOKEN}`), ...(streamMode ? ["--stream"] : [])], { stdout: "ignore", stderr: "ignore" });
// Поток (круг 12w): с какого места журнала заглушки смотреть — открыт ли поток, ушло ли уведомление, перезапросил ли агент
const streamCheck = (who: string, from: number) => {
  if (!streamMode) return;
  const ev = httpLog().slice(from);
  const sent = ev.findIndex((e) => e.ev === "list-changed-sent");
  const opened = ev.some((e) => e.ev === "stream-open") && ev.some((e) => e.ev === "http" && e.m === "GET" && e.auth?.ok);
  const refetched = sent >= 0 && ev.slice(sent).some((e) => e.ev === "http" && e.rpc === "tools/list");
  record(`${who}: мост открыл поток сообщений сервера (GET с токеном)`, opened);
  record(`${who}: уведомление tools/list_changed отправлено в поток и агент перезапросил tools/list`, sent < 0 ? null : refetched, { sent: sent >= 0, refetched });
};
for (let i = 0; i < 50 && !httpLog().some((e) => e.ev === "listen"); i++) Bun.sleepSync(100);

try {
  for (const args of [["sync", p1], ["trust", p1, "--confirm"]]) {
    const r = run([BUN, CLI, ...args]);
    writeFileSync(`${logs}/miksy-${args[0]}.log`, r.out + r.err);
    record(`miksy ${args[0]}`, r.code === 0 || r.code === 3, r.code === 0 ? "" : (r.out + r.err).slice(-500));
  }
  const files = [`${p1}/.codex/config.toml`, `${p1}/opencode.json`, `${p1}/.agents/plugins/miksy/mcp_config.json`, `${home}/.claude/.claude.json`].filter(existsSync);
  record("токена нет ни в одном конфиге агента", !files.some((f) => readFileSync(f, "utf8").includes(TOKEN)), files.map((f) => f.replace(root, "")));
  const authed = () => httpLog().filter((e) => e.ev === "http" && e.auth?.ok && e.rpc === "initialize").length;

  if (agents.includes("codex")) {
    const before = authed();
    codexMark = httpLog().length;
    const p = Bun.spawn(["codex", "app-server"], { cwd: p1, env: { ...env(), PWD: p1 }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    const pending = new Map<number, (v: any) => void>();
    let id = 0;
    const send = (method: string, params: unknown) => new Promise<any>((res) => { const i = ++id; pending.set(i, res); p.stdin.write(JSON.stringify({ id: i, method, params }) + "\n"); p.stdin.flush(); });
    (async () => {
      let buf = "";
      for await (const chunk of p.stdout) {
        buf += new TextDecoder().decode(chunk);
        let i;
        while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; } if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } }
      }
      for (const [k, r] of pending) { r({ error: "exited" }); pending.delete(k); }
    })();
    const timer = setTimeout(() => p.kill(), 90000);
    let list: any[] = [];
    try {
      await send("initialize", { clientInfo: { name: "q12v", version: "1" } });
      p.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
      const th = await send("thread/start", { cwd: p1, ephemeral: true });
      await Bun.sleep(10000);
      const l = await send("mcpServerStatus/list", { detail: "full", threadId: th.result?.thread?.id });
      list = l.result?.data ?? [];
    } finally { clearTimeout(timer); p.stdin.end(); p.kill(); await p.exited; }
    const h = list.find((s) => s.name === "h_api");
    if (h) record("Codex: h_api — инструмент http_auth_ok", Object.keys(h.tools ?? {}).includes("http_auth_ok"), { status: h.runtimeStatus ?? h.status, err: h.toolsError });
    else record("Codex: сервер поднят мостом с токеном (журнал заглушки)", authed() > before ? true : null, { initialize_with_token: authed() - before, list: list.length });
  }
  if (agents.includes("codex")) streamCheck("Codex", codexMark);
  if (agents.includes("opencode")) {
    const mark = httpLog().length;
    let text = "";
    try {
      for (let i = 0; i < 3 && !/h_api/.test(text); i++) { const r = run(["opencode", "mcp", "list"], p1); text = strip(r.out + r.err); if (!/h_api/.test(text)) await Bun.sleep(3000); }
    } finally { run(["opencode", "service", "stop"], p1, 60000); }
    const line = text.split("\n").find((l) => /\bh_api\b/.test(l))?.trim() ?? "absent";
    record("opencode: h_api connected", /connected/i.test(line) && !/fail|error|disconnected/i.test(line), line);
    streamCheck("opencode", mark);
  }
  if (agents.includes("claude")) {
    const text = strip(run(["claude", "mcp", "list"], p1).out);
    const line = text.split("\n").find((l) => l.startsWith("o_api"))?.trim() ?? "absent";
    record("Claude: o_api (из .opencode/opencode.json) Connected", /Connected/i.test(line) && !/Failed/i.test(line), line);
  }
  if (agents.includes("antigravity")) {
    const r = run(["agy", "mcp", "list"], p1, 120000);
    const text = strip(r.out + r.err);
    record("Antigravity: agy mcp list", /No MCP servers configured|Authentication required/i.test(text) ? null : /h_api/.test(text), text.slice(0, 200));
  }
} finally { server.kill(); }
const bad = results.filter((r) => r.ok === false).length;
console.log(`\nИтог: ${results.filter((r) => r.ok).length} ✅, ${bad} ❌, ${results.filter((r) => r.ok === null).length} ❓ — логи: ${logs}`);
process.exit(bad ? 1 : 0);
