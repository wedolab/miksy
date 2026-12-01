// Живая проверка круга 12x: сколько процессов между агентом и MCP-сервером. Песочница во временном каталоге (дом, папки
// настроек агентов, XDG, APPDATA, конфигурация miksy, команда miksy — своя), настоящие miksy sync / trust --confirm, затем
// сами агенты: Codex (app-server, mcpServerStatus/list — без модели), opencode (mcp list), Claude (mcp list). Заглушка
// сервера пишет в журнал родителя и деда (src: test/live/stub.mjs). Настоящие конфиги агентов и miksy не читаются и не
// меняются. Не входит в bun test.
//   bun test/live/procs12x.ts [claude,codex,opencode] [каталог движка] [notoken]
// notoken — агенты запускаются без переменной TEAM_TOKEN: что они показывают и не ломаются ли остальные серверы
// Каталог движка — другой копии miksy (например, выгрузка main — «было»); по умолчанию — этот.
// Проект p1: сервер слоя с секретом (l_sec — через miksy mcp), сервер команды stdio (t_stub, .mcp.json, ${TEAM_V:-…}),
// HTTP команды с токеном (t_http в .mcp.json — Codex и opencode; o_http в .opencode/opencode.json — Claude и Codex)
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const win = process.platform === "win32";
const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const agents = (process.argv[2] ?? "claude,codex,opencode").split(",");
const ENGINE = resolve(process.argv[3] && process.argv[3] !== "-" ? process.argv[3] : HERE).replaceAll("\\", "/");
const noToken = process.argv[4] === "notoken";
const CLI = `${ENGINE}/src/cli.ts`;
const STUB = `${HERE}/test/live/stub.mjs`;
const STUB_HTTP = `${HERE}/test/live/stub-http.ts`;
const BUN = process.execPath.replaceAll("\\", "/");
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);
const TOKEN = "tok-12x-live-abcdef";
const PORT = 47900 + Math.floor(Math.random() * 90);
const { shimFiles } = await import(`${ENGINE}/src/shim.ts`);

mkdirSync(join(tmpdir(), "q12x"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q12x")), "box").replaceAll("\\", "/");
if (!root.includes("/q12x/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`, logs = `${root}/logs`, bin = `${root}/bin`;
const p1 = `${ws}/Org/p1`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.codex`, `${home}/.claude`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`, `${home}/.config`]) mkdirSync(d, { recursive: true });

const env = (extra: Record<string, string> = {}): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|TEAM_V|TEAM_TOKEN)$/i.test(k)) delete e[k];
  const pathKey = Object.keys(e).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const path = `${win ? bin.replaceAll("/", "\\") : bin}${win ? ";" : ":"}${e[pathKey] ?? ""}`;
  delete e[pathKey];
  return { ...e, PATH: path, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`,
    CODEX_HOME: `${home}/.codex`, CLAUDE_CONFIG_DIR: `${home}/.claude`, MIKSY_CONFIG: config, ...(!noToken && { TEAM_TOKEN: TOKEN }),
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache`, ...extra };
};
const run = (args: string[], cwd = root, timeout = 240000) => {
  const r = Bun.spawnSync(args, { cwd, env: { ...env(), PWD: cwd }, stdout: "pipe", stderr: "pipe", timeout, stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const results: { item: string; ok: boolean | null; detail: unknown }[] = [];
const record = (item: string, ok: boolean | null, detail: unknown = "") => {
  results.push({ item, ok, detail });
  console.log(`${ok === null ? "❓" : ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const git = (dir: string, ...args: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { stdout: "pipe", stderr: "pipe" });
const readLog = (n: string): any[] => existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const stub = (n: string) => [STUB, "--name", n, "--log", `${logs}/${n}.jsonl`, "--vars", "TEAM_V,SEC_V"];
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

// Команда miksy песочницы (как setup) — на выбранный движок
for (const s of shimFiles(win ? "windows" : process.platform === "darwin" ? "macos" : "linux", BUN, CLI)) put(`${bin}/${s.name}`, s.text);
if (!win) Bun.spawnSync(["chmod", "755", `${bin}/miksy`]);
console.log(`движок: ${ENGINE}; шим: ${readFileSync(`${bin}/${win ? "miksy.cmd" : "miksy"}`, "utf8").includes("mcp-path") ? "с быстрым путём" : "прежний"}`);

const http = Bun.spawn([BUN, STUB_HTTP, "--port", String(PORT), "--log", `${logs}/http.jsonl`, "--expect-sha", sha(`Bearer ${TOKEN}`)], { stdout: "ignore", stderr: "ignore" });
const URL = `http://127.0.0.1:${PORT}/mcp`;

put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/layers/tree/instructions/00.md`, "# workspace\n");
put(`${config}/layers/tree/Org/p1/mcp/l_sec.yaml`, [`name: l_sec`, `command: "${BUN}"`, `args: ${JSON.stringify(stub("l_sec"))}`, "env:", "  SEC_V: ${SEC_TOKEN}", ""].join("\n"));
put(`${config}/local/secrets.env`, "SEC_TOKEN=artificial-sec-12x\n");
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [${agents.join(", ")}]\nagent_dirs: { claude: ${home}/.claude, codex: ${home}/.codex }\n`);
mkdirSync(p1, { recursive: true });
git(p1, "init", "-q");
put(`${p1}/.mcp.json`, JSON.stringify({ mcpServers: {
  t_stub: { command: BUN, args: stub("t_stub"), env: { TEAM_V: "${TEAM_V:-from-default}" } },
  t_http: { type: "http", url: URL, headers: { Authorization: "Bearer ${TEAM_TOKEN}" } },
} }, null, 2));
put(`${p1}/.opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { o_http: { type: "remote", url: URL, headers: { Authorization: "Bearer {env:TEAM_TOKEN}" } } } }, null, 2));
git(p1, "add", ".");
git(p1, "commit", "-q", "-m", "team");

for (const args of [["sync", p1], ["trust", p1, "--confirm"]]) {
  const r = run([BUN, CLI, ...args]);
  writeFileSync(`${logs}/miksy-${args[0]}.log`, r.out + r.err);
  record(`miksy ${args[0]}`, r.code === 0 || r.code === 3, r.code === 0 ? "" : (r.out + r.err).slice(-600));
}
const cfgText = (p: string) => existsSync(p) ? readFileSync(p, "utf8") : "";
writeFileSync(`${logs}/configs.txt`, [cfgText(`${p1}/.codex/config.toml`), cfgText(`${p1}/opencode.json`), cfgText(`${home}/.claude.json`)].join("\n---\n"));

// Кто между агентом и сервером: родитель и дед заглушки (Windows — имена процессов; macOS, Linux — имя родителя)
const chain = (n: string, from: number) => readLog(n).slice(from).filter((e) => e.ev === "start").map((e) => win ? `${e.parent} ← ${e.grandparent}` : `${e.parent}`);
const marks = () => Object.fromEntries(["l_sec", "t_stub"].map((n) => [n, readLog(n).length]));
const httpAuthed = () => readLog("http").filter((e) => e.ev === "http" && e.auth?.ok).length;
const procs = () => {
  if (win) {
    const r = Bun.spawnSync(["powershell", "-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "Name='bun.exe'" | Where-Object { $_.CommandLine -like '*bridge.ts*' -and $_.CommandLine -like '*${PORT}*' } | Measure-Object).Count`], { stdout: "pipe" });
    return Number(r.stdout.toString().trim() || 0);
  }
  const r = Bun.spawnSync(["sh", "-c", `ps -axo command | grep -E '^[^ ]*bun[^ ]* .*bridge[.]ts.*${PORT}' | wc -l`], { stdout: "pipe" });
  return Number(r.stdout.toString().trim() || 0);
};

async function codexStatus(project: string) {
  const p = Bun.spawn(["codex", "app-server"], { cwd: project, env: { ...env(), PWD: project }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const pending = new Map<number, (v: any) => void>();
  let id = 0;
  const send = (method: string, params: unknown) => new Promise<any>((res) => {
    const i = ++id; pending.set(i, res);
    p.stdin.write(JSON.stringify({ id: i, method, params }) + "\n"); p.stdin.flush();
  });
  (async () => {
    let buf = "";
    for await (const chunk of p.stdout) {
      buf += new TextDecoder().decode(chunk);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
      }
    }
    for (const [k, res] of pending) { res({ error: "app-server завершился" }); pending.delete(k); }
  })();
  const timer = setTimeout(() => p.kill(), 90000);
  let bridges = 0;
  try {
    await send("initialize", { clientInfo: { name: "q12x", version: "1.0.0" } });
    p.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const thread = await Promise.race([send("thread/start", { cwd: project, ephemeral: true }), Bun.sleep(30000).then(() => ({}))]);
    await Bun.sleep(12000);
    bridges = procs();
    const list = await Promise.race([send("mcpServerStatus/list", { detail: "full", threadId: thread.result?.thread?.id }), Bun.sleep(20000).then(() => ({}))]);
    return { list: (list.result?.data ?? []) as any[], bridges };
  } finally { clearTimeout(timer); p.stdin.end(); p.kill(); await p.exited; }
}

if (agents.includes("codex")) {
  const m = marks(), h = httpAuthed();
  const { list, bridges } = await codexStatus(p1);
  writeFileSync(`${logs}/codex-status.json`, JSON.stringify(list, null, 2));
  record("Codex: l_sec — между агентом и сервером", null, chain("l_sec", m.l_sec));
  record("Codex: t_stub — между агентом и сервером", null, chain("t_stub", m.t_stub));
  record("Codex: HTTP команды с токеном дошли до заглушки (с верным заголовком)", httpAuthed() > h, { authed: httpAuthed() - h, bridges });
  if (list.length) record("Codex: статус серверов", null, list.map((s) => `${s.name}:${Object.keys(s.tools ?? {}).length}`));
}

if (agents.includes("opencode")) {
  const m = marks(), h = httpAuthed();
  let text = "";
  // Первый ответ бывает пустым, пока служба opencode поднимается (как в 12v) — до трёх попыток
  try { for (let i = 0; i < 3 && !/l_sec/.test(text); i++) { const r = run(["opencode", "mcp", "list"], p1, 240000); text = strip(r.out + r.err); if (!/l_sec/.test(text)) await Bun.sleep(3000); } }
  finally { run(["opencode", "service", "stop"], p1, 60000); }
  writeFileSync(`${logs}/opencode-mcp-list.txt`, text);
  const line = (n: string) => text.split("\n").find((l) => new RegExp(`\\b${n}\\b`).test(l))?.trim() ?? "absent";
  for (const n of ["l_sec", "t_stub", "t_http"]) record(`opencode: ${n} connected`, /connected/i.test(line(n)) && !/fail|error|disconnected/i.test(line(n)), line(n));
  record("opencode: l_sec — между агентом и сервером", null, chain("l_sec", m.l_sec));
  record("opencode: t_stub — между агентом и сервером", null, chain("t_stub", m.t_stub));
  record("opencode: HTTP команды с токеном — с верным заголовком", httpAuthed() > h, httpAuthed() - h);
}

if (agents.includes("claude")) {
  const h = httpAuthed();
  const text = strip(run(["claude", "mcp", "list"], p1, 240000).out);
  writeFileSync(`${logs}/claude-mcp-list.txt`, text);
  const line = (n: string) => text.split("\n").find((l) => l.startsWith(n))?.trim() ?? "absent";
  if (noToken) { record("Claude без TEAM_TOKEN: список серверов", null, text.split("\n").filter((l) => /^(o_http|t_stub|t_http)/.test(l))); }
  else record("Claude: o_http Connected", /Connected/i.test(line("o_http")) && !/Failed/i.test(line("o_http")), line("o_http"));
  record("Claude: HTTP команды с токеном — с верным заголовком", httpAuthed() > h, httpAuthed() - h);
}

http.kill();
const bad = results.filter((r) => r.ok === false).length;
console.log(`\nИтог: ${results.filter((r) => r.ok).length} ✅, ${bad} ❌, ${results.filter((r) => r.ok === null).length} ❓ — логи: ${logs}`);
process.exit(bad ? 1 : 0);
