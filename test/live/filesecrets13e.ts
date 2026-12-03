// Живая проверка круга 13e: значения секретов, которые .cmd-обёртка Windows не передаёт (" в аргументе и составной
// переменной, \ в конце аргумента, длиннее 1023 байт), и прочие трудные для cmd (%, ^, !, кириллица), а также текст,
// похожий на подстановки самого opencode ({env:…}, {file:…}) и на экранирование JSON. Настоящий miksy sync --global в
// песочнице пишет каждый сервер; opencode (Windows, 2.1+) подключает его; заглушка пишет в журнал только длину и отпечаток
// значения (переменная целиком, составная переменная, аргумент) и имя родителя. Значения — ненастоящие. Итог — таблица:
// записан ли сервер через {file:}, connected, дошло ли значение байт в байт. Не входит в bun test.
//   bun test/live/filesecrets13e.ts [случай,случай…]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const BUN = process.execPath.replaceAll("\\", "/");
mkdirSync(join(tmpdir(), "q13e"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q13e")), "sync box").replaceAll("\\", "/");
if (!root.includes("/q13e/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, logs = `${root}/logs`, ws = `${root}/work`, config = `${root}/конфиг miksy`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.config`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, `${ws}/p1`, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });
Bun.spawnSync(["git", "init", "-q", `${ws}/p1`]);
// Файл, на который ссылается значение «{file:…}»: если opencode подставит его повторно, отпечаток не совпадёт
const OTHER = `${root}/other.txt`;
put(OTHER, "SUBSTITUTED-FROM-FILE");
const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+|XDG_\w+|SEC_\w+)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`, MIKSY_CONFIG: config,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache`,
    SEC_PROBE: "SUBSTITUTED-FROM-ENV" };
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

const STUB = `${root}/stub.mjs`;
put(STUB, `import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const [log, ...rest] = process.argv.slice(2);
const one = (v) => v === undefined ? null : { len: Buffer.byteLength(v), sha: sha(v) };
let parent = "?";
try {
  parent = process.platform === "win32"
    ? spawnSync("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Process -Filter 'ProcessId=" + process.ppid + "').Name"], { encoding: "utf8" }).stdout.trim()
    : spawnSync("ps", ["-o", "comm=", "-p", String(process.ppid)], { encoding: "utf8" }).stdout.trim();
} catch {}
appendFileSync(log, JSON.stringify({ ev: "start", v: one(process.env.SEC_V), w: one(process.env.SEC_W), args: rest.map(one), parent }) + "\\n");
let buf = "";
process.stdin.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "s", version: "0" } } }) + "\\n");
  else if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [] } : {} }) + "\\n"); } });
`);

const ALL: [string, string][] = [
  ["quote", 'ab"cd'],
  ["quotes2", '"x" y "z"'],
  ["bsend", "abc\\"],
  ["bsquote", 'a\\"b'],
  ["percent", "%PATH%x%"],
  ["caret", "a^b^^c"],
  ["bang", "a!b!c"],
  ["amp", "a&b|c<d>e"],
  ["cyr", "ключ-значение"],
  ["long", "L".repeat(1500)],
  ["envref", "{env:SEC_PROBE}"],
  ["fileref", `{file:${OTHER}}`],
  ["jsonesc", "a\\nb\\u0041c\\\\d"],
  ["dollar", "$HOME${HOME}$(x)"],
];
// Аргумент — имена случаев через запятую (по умолчанию все)
const only = process.argv[2]?.split(",");
const CASES = only ? ALL.filter(([n]) => only.includes(n)) : ALL;
const enc = (v: string) => `"${v.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
for (const [n] of CASES)
  put(`${config}/layers/global/mcp/${n}.yaml`, `name: ${n}\ncommand: ${JSON.stringify(BUN)}\nargs: [${JSON.stringify(STUB)}, ${JSON.stringify(`${logs}/${n}.jsonl`)}, "--token=\${S_${n}}"]\nenv:\n  SEC_V: "\${S_${n}}"\n  SEC_W: "pre-\${S_${n}}"\n`);
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [opencode]\n`);
put(`${config}/local/secrets.env`, CASES.map(([n, v]) => `S_${n}=${enc(v)}`).join("\n") + "\n");

const r = Bun.spawnSync([BUN, `${HERE}/src/cli.ts`, "sync", "--global"], { cwd: root, env: env(), stdout: "pipe", stderr: "pipe" });
const out = (r.stdout.toString() + r.stderr.toString()).replaceAll(root, "<песочница>");
console.log(`miksy sync --global: код ${r.exitCode}`);
for (const l of out.split("\n").filter((l) => /пропущ|не передаётся|искажённ|1023|⚠/.test(l))) console.log("  " + l.trim());
const conf = JSON.parse(readFileSync(`${home}/.config/opencode/opencode.json`, "utf8"));
const strip = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
let list = "";
// Первый вызов после запуска сервиса opencode может ответить «No MCP servers configured» — повтор
for (let i = 0; i < 8 && (i === 0 || /pending|No MCP servers/.test(list)); i++) { if (i) Bun.sleepSync(3000); const x = Bun.spawnSync(["opencode", "mcp", "list"], { cwd: `${ws}/p1`, env: env(), stdout: "pipe", stderr: "pipe", timeout: 240000 }); list = strip(x.stdout.toString() + x.stderr.toString()); }
Bun.spawnSync(["opencode", "service", "stop"], { cwd: `${ws}/p1`, env: env(), stdout: "pipe", stderr: "pipe" });

let bad = 0;
console.log("\nслучай    | запись     | mcp list   | env целиком | env составн. | аргумент | родитель");
for (const [n, v] of CASES) {
  const entry = conf.mcp?.servers?.[n];
  const how = !entry ? "нет (пропуск)" : JSON.stringify(entry).includes("{file:") ? "{file:}" : "обёртка";
  const line = list.split("\n").find((l) => new RegExp(`\\b${n}\\b`).test(l))?.trim() ?? "";
  const st = /connected/i.test(line) && !/fail/i.test(line) ? "connected" : line ? "failed" : "—";
  const ev = existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.ev === "start") : null;
  const ok = (x: { sha: string; len?: number } | null | undefined, want: string) => (!ev ? "—" : x?.sha === sha(want) ? "да" : `НЕТ (${x ? x.len + " байт" : "нет"})`);
  const cells = [ok(ev?.v, v), ok(ev?.w, `pre-${v}`), ok(ev?.args?.[0], `--token=${v}`)];
  if (entry && (st !== "connected" || cells.some((c) => c !== "да"))) bad++;
  console.log(`${n.padEnd(9)} | ${how.padEnd(10)} | ${st.padEnd(10)} | ${cells[0].padEnd(11)} | ${cells[1].padEnd(12)} | ${cells[2].padEnd(8)} | ${ev?.parent ?? "—"}`);
}
console.log(`\nИтог: ${bad ? `${bad} ❌ (записан, но не дошёл)` : "всё записанное дошло байт в байт"} — песочница: ${root}`);
process.exit(bad ? 1 : 0);
