// Живая проверка круга 13d, вторая часть: настоящий miksy sync --global в песочнице записывает opencode stdio-сервер
// с секретом через {file:} (Windows, opencode 2.1+), opencode подключает его, значение доходит, родитель сервера —
// opencode (без cmd.exe обёртки). Значение — ненастоящее, в журнал — только длина и отпечаток. Не входит в bun test.
//   bun test/live/filesecrets13d-sync.ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const BUN = process.execPath.replaceAll("\\", "/");
const win = process.platform === "win32";
mkdirSync(join(tmpdir(), "q13d"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q13d")), "sync box").replaceAll("\\", "/");
if (!root.includes("/q13d/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, logs = `${root}/logs`, ws = `${root}/work`, config = `${root}/конфиг miksy`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.config`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, `${ws}/p1`, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });
Bun.spawnSync(["git", "init", "-q", `${ws}/p1`]);
const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+|XDG_\w+|SEC_V)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`, MIKSY_CONFIG: config,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache` };
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
let bad = 0;
const record = (item: string, ok: boolean, detail: unknown = "") => { if (!ok) bad++; console.log(`${ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`); };

// Заглушка: длина и отпечаток SEC_V и аргумента, имя родительского процесса
const STUB = `${root}/stub.mjs`;
put(STUB, `import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const [log, ...rest] = process.argv.slice(2);
const v = process.env.SEC_V;
let parent = "?";
try {
  parent = process.platform === "win32"
    ? spawnSync("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Process -Filter 'ProcessId=" + process.ppid + "').Name"], { encoding: "utf8" }).stdout.trim()
    : spawnSync("ps", ["-o", "comm=", "-p", String(process.ppid)], { encoding: "utf8" }).stdout.trim();
} catch {}
appendFileSync(log, JSON.stringify({ ev: "start", env: v === undefined ? null : { len: [...v].length, sha: sha(v) }, args: rest.map((a) => sha(a)), parent }) + "\\n");
let buf = "";
process.stdin.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "s", version: "0" } } }) + "\\n");
  else if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [] } : {} }) + "\\n"); } });
`);
// " в значении ядро отсеивает по правилам обёртки .cmd (ещё до выбора {file:}) — без неё; \ и пробел внутри — да
const VALUE = "Fake\\Value 13d";
put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/layers/global/mcp/sec.yaml`, `name: sec\ncommand: ${JSON.stringify(BUN)}\nargs: [${JSON.stringify(STUB)}, ${JSON.stringify(`${logs}/sec.jsonl`)}, "--token=\${SEC_T}"]\nenv:\n  SEC_V: "\${SEC_T}"\n`);
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [opencode]\n`);
put(`${config}/local/secrets.env`, `SEC_T=${JSON.stringify(VALUE)}\n`);

const r = Bun.spawnSync([BUN, `${HERE}/src/cli.ts`, "sync", "--global"], { cwd: root, env: env(), stdout: "pipe", stderr: "pipe" });
const out = r.stdout.toString() + r.stderr.toString();
record("miksy sync --global", r.exitCode === 0, r.exitCode === 0 ? "" : out.slice(-600));
const conf = readFileSync(`${home}/.config/opencode/opencode.json`, "utf8");
const entry = JSON.parse(conf).mcp.servers.sec;
const byFile = JSON.stringify(entry).includes("{file:");
record(win ? "Windows: запись через {file:}, без обёртки" : "macOS/Linux: обёртка (exec)", win ? byFile && !JSON.stringify(entry).includes("-stdio-") : !byFile, { command: entry.command.map((c: string) => c.replace(root, "<песочница>")), environment: entry.environment && Object.fromEntries(Object.entries(entry.environment).map(([k, v]) => [k, String(v).replace(root, "<песочница>")])) });
record("значения секрета в конфиге opencode нет", !conf.includes("Value 13d"));
const strip = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
let list = "";
for (let i = 0; i < 6 && (!/\bsec\b/.test(list) || /pending/.test(list)); i++) { if (i) Bun.sleepSync(3000); const x = Bun.spawnSync(["opencode", "mcp", "list"], { cwd: `${ws}/p1`, env: env(), stdout: "pipe", stderr: "pipe", timeout: 240000 }); list = strip(x.stdout.toString() + x.stderr.toString()); }
Bun.spawnSync(["opencode", "service", "stop"], { cwd: `${ws}/p1`, env: env(), stdout: "pipe", stderr: "pipe" });
const line = list.split("\n").find((l) => /\bsec\b/.test(l))?.trim() ?? "нет";
record("opencode mcp list: sec connected", /connected/i.test(line) && !/fail/i.test(line), line);
const ev = existsSync(`${logs}/sec.jsonl`) ? readFileSync(`${logs}/sec.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.ev === "start") : null;
record("значение дошло как есть (env и аргумент)", !!ev && ev.env?.sha === sha(VALUE) && ev.args[0] === sha(`--token=${VALUE}`), ev ? { env: ev.env, arg: ev.args[0] === sha(`--token=${VALUE}`) } : "сервер не запускался");
record(win ? "родитель сервера — opencode, не cmd.exe" : "родитель сервера", !!ev && (win ? /opencode/i.test(ev.parent) : true), ev?.parent);
record("обёрток opencode в local/run нет (Windows)", !win || !existsSync(`${config}/local/run/opencode`) || !readdirSync(`${config}/local/run/opencode`, { recursive: true }).map(String).some((p) => /-stdio-/.test(p)));
console.log(`\nИтог: ${bad ? `${bad} ❌` : "всё ✅"} — песочница: ${root}`);
process.exit(bad ? 1 : 0);
