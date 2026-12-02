// Живая проверка круга 12y: форма серверов opencode. Песочница во временном каталоге (дом, XDG, конфигурация miksy, команда
// miksy — своя), настоящие miksy sync, затем opencode: mcp list, debug config, журнал заглушек. Не входит в bun test.
//   bun test/live/forms12y.ts [каталог прежнего движка | -] [каталог opencode 1.x для PATH | -]
// Прежний движок (например, выгрузка main до 12y) пишет серверы в прежней форме — затем этот движок переносит их.
// Каталог opencode 1.x — где лежит команда opencode 1.x (песочница npm): тогда miksy пишет прежнюю форму, а 1.x её читает
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const win = process.platform === "win32";
const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const OLD = process.argv[2] && process.argv[2] !== "-" ? resolve(process.argv[2]).replaceAll("\\", "/") : null;
const V1DIR = process.argv[3] && process.argv[3] !== "-" ? resolve(process.argv[3]) : null;
const STUB = `${HERE}/test/live/stub.mjs`;
const BUN = process.execPath.replaceAll("\\", "/");

mkdirSync(join(tmpdir(), "q12y"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q12y")), "box").replaceAll("\\", "/");
if (!root.includes("/q12y/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`, logs = `${root}/logs`;
const p1 = `${ws}/Org/p1`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.config/opencode`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });

const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+)$/i.test(k)) delete e[k];
  const pathKey = Object.keys(e).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const path = `${V1DIR ? V1DIR + (win ? ";" : ":") : ""}${e[pathKey] ?? ""}`;
  delete e[pathKey];
  return { ...e, PATH: path, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`, MIKSY_CONFIG: config,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache` };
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
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const started = (n: string) => existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter((l) => l.includes('"start"')).length : 0;
const stub = (n: string) => JSON.stringify([STUB, "--name", n, "--log", `${logs}/${n}.jsonl`]);

put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/layers/global/mcp/g1.yaml`, `name: g1\ncommand: "${BUN}"\nargs: ${stub("g1")}\n`);
put(`${config}/layers/global/mcp/g_off.yaml`, `name: g_off\ncommand: "${BUN}"\nargs: ${stub("g_off")}\nagents:\n  opencode:\n    raw: { enabled: false }\n`);
put(`${config}/layers/tree/mcp/p1s.yaml`, `name: p1s\ncommand: "${BUN}"\nargs: ${stub("p1s")}\n`);
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [opencode]\n`);
mkdirSync(p1, { recursive: true });
Bun.spawnSync(["git", "init", "-q"], { cwd: p1 });
// Запись пользователя в прежней форме в конфиге машины
put(`${home}/.config/opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { mine: { type: "local", command: [BUN, STUB, "--name", "mine", "--log", `${logs}/mine.jsonl`] } } }, null, 2) + "\n");

const cfgs = () => ({ global: JSON.parse(readFileSync(`${home}/.config/opencode/opencode.json`, "utf8")).mcp, project: existsSync(`${p1}/opencode.json`) ? JSON.parse(readFileSync(`${p1}/opencode.json`, "utf8")).mcp : null });
const sync = (engine: string, tag: string) => {
  for (const a of [["sync", "--global"], ["sync", p1]]) {
    const r = run([BUN, `${engine}/src/cli.ts`, ...a]);
    writeFileSync(`${logs}/miksy-${tag}-${a[1] === "--global" ? "g" : "p"}.log`, r.out + r.err);
    record(`miksy ${tag} ${a.join(" ").replace(ws, "<ws>")}`, r.code === 0 && !/КОНФЛИКТ/.test(r.out), r.code === 0 ? (r.out.match(/записать \(форма[^)]*\)|слить .*opencode\.json.*/g) ?? []).join("; ") : (r.out + r.err).slice(-500));
  }
};
const ver = strip(run(["opencode", "--version"], p1).out).trim();
console.log(`opencode: ${ver}; прежний движок: ${OLD ?? "нет"}`);
if (OLD) { sync(OLD, "прежний"); record("прежний движок: прежняя форма", null, cfgs()); }
sync(HERE, "этот");
const c = cfgs();
const v1 = /^v?1\./.test(ver);
writeFileSync(`${logs}/configs.json`, JSON.stringify(c, null, 2));
record(v1 ? "opencode 1.x: miksy пишет прежнюю форму" : "форма записи — mcp.servers, своих в прежнем месте нет",
  v1 ? !!c.global.g1 && !c.global.servers : !!c.global.servers?.g1 && !c.global.g1 && !c.global.g_off && !!c.project?.servers?.p1s && !c.project?.p1s, c);
record("запись пользователя mine в прежней форме — на месте", !!c.global.mine, Object.keys(c.global));
record("enabled в записях miksy нет (новая форма)", v1 || !JSON.stringify(c).includes('"enabled"'));

let list = "";
try { for (let i = 0; i < 3 && !/g1/.test(list); i++) { const r = run(["opencode", "mcp", "list"], p1); list = strip(r.out + r.err); if (!/g1/.test(list)) await Bun.sleep(3000); } }
finally { writeFileSync(`${logs}/mcp-list.txt`, list); }
const line = (n: string) => list.split("\n").find((l) => new RegExp(`\\b${n}\\b`).test(l))?.trim() ?? "absent";
for (const n of ["g1", "p1s", "mine"]) record(`opencode: ${n} connected`, /connected/i.test(line(n)) && !/fail|error|disabled/i.test(line(n)), line(n));
record("opencode: g_off выключен и не запущен", /disabled/i.test(line("g_off")) && started("g_off") === 0, { line: line("g_off"), started: started("g_off") });
if (!v1) {
  const dbg = strip(run(["opencode", "debug", "config"], p1).out);
  writeFileSync(`${logs}/debug-config.txt`, dbg);
  record("debug config: серверы miksy — по одному разу", ["g1", "p1s", "g_off"].every((n) => (dbg.match(new RegExp(`"${n}":`, "g")) ?? []).length === 1), ["g1", "p1s", "g_off"].map((n) => `${n}×${(dbg.match(new RegExp(`"${n}":`, "g")) ?? []).length}`));
}
run(["opencode", "service", "stop"], p1, 60000);
const bad = results.filter((r) => r.ok === false).length;
console.log(`\nИтог: ${results.filter((r) => r.ok).length} ✅, ${bad} ❌, ${results.filter((r) => r.ok === null).length} ❓ — логи: ${logs}`);
process.exit(bad ? 1 : 0);
