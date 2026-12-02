// Живая проверка круга 13a: ручные серверы агентов становятся общими одним «да». Песочница во временном каталоге (дом,
// папки настроек агентов, XDG, конфигурация miksy — свои): у Claude, Codex и opencode — свои ручные серверы-заглушки
// (глобально, с «токеном»; в проекте), домашний skill. Затем настоящие miksy setup --yes (строка «Найдено…»),
// adopt --all --dry-run / --yes, sync --global / --all, doctor; агенты: claude mcp list, codex mcp list, opencode mcp list —
// у каждого по одной записи каждого сервера, серверы запускаются. Не входит в bun test.
//   bun test/live/adopt13a.ts [агенты через запятую, по умолчанию claude,codex,opencode]
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseToml } from "../../src/toml";
import { readJsoncText } from "../../src/jsonc";
import { mcpEntries } from "../../adapters/opencode/forms";

const win = process.platform === "win32";
const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const STUB = `${HERE}/test/live/stub.mjs`;
const BUN = process.execPath.replaceAll("\\", "/");
const agents = (process.argv[2] ?? "claude,codex,opencode").split(",").filter(Boolean);
// Ненастоящий токен — по частям (в исходнике целого нет)
const TOKEN = ["gh", "p_", "Live13aLive13aLive13aLive13aLive13a12"].join("");

mkdirSync(join(tmpdir(), "q13a"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q13a")), "box").replaceAll("\\", "/");
if (!root.includes("/q13a/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`, logs = `${root}/logs`;
const p1 = `${ws}/Org/p1`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.codex`, `${home}/.claude`, `${home}/.config`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });

const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+|XDG_\w+)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`,
    CODEX_HOME: `${home}/.codex`, CLAUDE_CONFIG_DIR: `${home}/.claude`, MIKSY_CONFIG: config,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache` };
};
const run = (args: string[], cwd = root, timeout = 240000) => {
  const t = performance.now();
  const r = Bun.spawnSync(args, { cwd, env: { ...env(), PWD: cwd }, stdout: "pipe", stderr: "pipe", timeout, stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), s: (performance.now() - t) / 1000 };
};
const miksy = (...a: string[]) => run([BUN, `${HERE}/src/cli.ts`, ...a]);
let bad = 0;
const record = (item: string, ok: boolean, detail: unknown = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const started = (n: string) => existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter((l) => l.includes('"start"')).length : 0;
const args = (n: string) => [STUB, "--name", n, "--log", `${logs}/${n}.jsonl`];

// Конфигурация без серверов в слоях; workspace с одним проектом
put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [${agents.join(", ")}]\nagent_dirs: { claude: ${home}/.claude, codex: ${home}/.codex }\n`);
mkdirSync(p1, { recursive: true });
Bun.spawnSync(["git", "init", "-q", p1]);

// Ручные серверы: g — у всех агентов (одно и то же, с «токеном» в env), только-Claude — solo, в проекте — p (Claude)
// и po (opencode, свой opencode.json проекта); домашний skill Claude
if (agents.includes("claude")) put(`${home}/.claude/.claude.json`, JSON.stringify({
  mcpServers: { g: { type: "stdio", command: BUN, args: args("g"), env: { GH_TOKEN: TOKEN } }, solo: { type: "stdio", command: BUN, args: args("solo") } },
  projects: { [p1]: { mcpServers: { p: { type: "stdio", command: BUN, args: args("p") } } } },
}, null, 2));
if (agents.includes("codex")) put(`${home}/.codex/config.toml`, `[mcp_servers.g]\ncommand = ${JSON.stringify(BUN)}\nargs = ${JSON.stringify(args("g"))}\n\n[mcp_servers.g.env]\nGH_TOKEN = "${TOKEN}"\n`);
if (agents.includes("opencode")) {
  put(`${home}/.config/opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { servers: { g: { type: "local", command: [BUN, ...args("g")], environment: { GH_TOKEN: TOKEN } } } } }, null, 2));
  put(`${p1}/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { servers: { po: { type: "local", command: [BUN, ...args("po")] } } } }, null, 2));
}
put(`${home}/.claude/skills/my-notes/SKILL.md`, "---\nname: my-notes\ndescription: заметки\n---\nЗаметки.\n");

let r = miksy("setup", "--yes");
record("setup --yes: ничего не перенесено, строка «Найдено у агентов»", r.code === 0 && /Найдено у агентов: .*adopt --all/.test(r.out) && !existsSync(`${config}/layers/global/mcp`), `${r.s.toFixed(1)} с; ${(r.out.match(/Найдено у агентов:[^\n]*/) ?? [""])[0].slice(0, 160)}`);
r = miksy("adopt", "--all", "--dry-run");
record("adopt --all --dry-run: список, ничего не записано", r.code === 0 && /• MCP-сервер g — /.test(r.out) && !existsSync(`${config}/layers/global/mcp`), r.out.split("\n").filter((l) => /^\s+•/.test(l)).map((l) => l.trim()).join(" | "));
record("токена нет в выводе", !(r.out + r.err).includes(TOKEN));
r = miksy("adopt", "--all", "--yes");
record("adopt --all --yes", r.code === 0, `${r.s.toFixed(1)} с; ${r.out.split("\n").filter((l) => /^✓|Не перенесено/.test(l)).join(" | ")}`);
record("слои: global g, solo, skill; проект Org/p1 — p/po; токен — ссылкой", existsSync(`${config}/layers/global/mcp/g.yaml`) && !readFileSync(`${config}/layers/global/mcp/g.yaml`, "utf8").includes(TOKEN)
  && readFileSync(`${config}/local/secrets.env`, "utf8").includes(TOKEN) && existsSync(`${config}/layers/global/skills/my-notes/SKILL.md`)
  && (!agents.includes("claude") || existsSync(`${config}/layers/tree/Org/p1/mcp/p.yaml`)) && (!agents.includes("opencode") || existsSync(`${config}/layers/tree/Org/p1/mcp/po.yaml`)));
for (const a of [["sync", "--global"], ["sync", "--all", "--yes"]]) {
  r = miksy(...a);
  record(`miksy ${a.join(" ")}`, r.code === 0, `${r.s.toFixed(1)} с; ${(r.out.match(/справка: запись [^\n]*/g) ?? []).map((l) => l.replace(/ — перенесено.*/, "")).join("; ")}`);
}
r = miksy("doctor");
record("doctor: нет «Добавлено агентами»", !/Добавлено агентами/.test(r.out), (r.out.match(/Проблем: \d+/) ?? ["Проблем нет"])[0]);
r = miksy("adopt", "--all", "--dry-run");
record("adopt --all после записи — пусто", /Добавок агентов нет/.test(r.out));

// Файлы агентов: по одной записи, токена открытым текстом нет
const count = (text: string, n: string) => (text.match(new RegExp(`"${n}"\\s*:`, "g")) ?? []).length;
if (agents.includes("claude")) {
  const d = JSON.parse(readFileSync(`${home}/.claude/.claude.json`, "utf8"));
  record("Claude ~/.claude.json: g, solo по одной; p в проекте; токена нет", JSON.stringify(Object.keys(d.mcpServers ?? {}).sort()) === JSON.stringify(["g", "solo"]) && Object.keys(d.projects?.[p1]?.mcpServers ?? {}).includes("p") && !JSON.stringify(d).includes(TOKEN), { global: Object.keys(d.mcpServers ?? {}), p1: Object.keys(d.projects?.[p1]?.mcpServers ?? {}) });
  const list = strip(run(["claude", "mcp", "list"], p1).out);
  writeFileSync(`${logs}/claude-mcp-list.txt`, list);
  for (const n of ["g", "solo", "p"]) {
    const lines = list.split("\n").filter((l) => new RegExp(`^${n}:`).test(l.trim()));
    record(`claude mcp list: ${n} — одна строка, Connected`, lines.length === 1 && /Connected|✓/.test(lines[0]), lines.map((l) => l.trim().slice(0, 120)));
  }
}
if (agents.includes("codex")) {
  const t = readFileSync(`${home}/.codex/config.toml`, "utf8");
  const servers = Object.keys((parseToml(t) as { mcp_servers?: object }).mcp_servers ?? {}).sort();
  record("Codex config.toml: g и solo по одному; токена нет", JSON.stringify(servers) === JSON.stringify(["g", "solo"]) && !t.includes(TOKEN), servers);
  const list = strip(run(["codex", "mcp", "list"], p1).out);
  writeFileSync(`${logs}/codex-mcp-list.txt`, list);
  record("codex mcp list: g — одна строка", list.split("\n").filter((l) => /^g\s/.test(l.trim())).length === 1, list.split("\n").filter((l) => /^(g|solo)\s/.test(l.trim())).map((l) => l.trim().slice(0, 100)));
}
if (agents.includes("opencode")) {
  const g = readJsoncText(readFileSync(`${home}/.config/opencode/opencode.json`, "utf8")) as { mcp?: unknown };
  const pj = readJsoncText(readFileSync(`${p1}/opencode.json`, "utf8")) as { mcp?: unknown };
  record("opencode: g, solo по одному; в проекте po; токена нет", JSON.stringify(Object.keys(mcpEntries(g.mcp)).sort()) === JSON.stringify(["g", "solo"]) && Object.keys(mcpEntries(pj.mcp)).includes("po") && !JSON.stringify(g).includes(TOKEN), { global: Object.keys(mcpEntries(g.mcp)), p1: Object.keys(mcpEntries(pj.mcp)) });
  let list = "";
  for (let i = 0; i < 3 && !/\bg\b/.test(list); i++) { list = strip(run(["opencode", "mcp", "list"], p1).out); if (!/\bg\b/.test(list)) await Bun.sleep(3000); }
  writeFileSync(`${logs}/opencode-mcp-list.txt`, list);
  for (const n of ["g", "solo", "po"]) {
    const lines = list.split("\n").filter((l) => new RegExp(`\\b${n}\\b`).test(l) && /connected|failed|disabled/i.test(l));
    record(`opencode mcp list: ${n} — одна строка, connected`, lines.length === 1 && /connected/i.test(lines[0]) && !/fail/i.test(lines[0]), lines.map((l) => l.trim().slice(0, 100)));
  }
  run(["opencode", "service", "stop"], p1, 60000);
}
record("заглушка g запускалась", started("g") > 0, { g: started("g"), solo: started("solo"), p: started("p"), po: started("po") });

console.log(`\nИтог: ${bad ? `${bad} ❌` : "всё ✅"} — песочница: ${root}`);
process.exit(bad ? 1 : 0);
