// Круг 12u: off/on — одна логика для серверов и skills (без пути — на этой машине, с путём — в проекте); вопрос
// «заменить?» для своей записи, которая запускает то же. Только временные каталоги и настоящий git
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { cliFixture, expectCode, put, said } from "./helpers";
import { runCommand } from "../src/commands";
import type { Ask } from "../src/ask";
import { parseToml } from "../src/toml";

const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
const SKILL = (n: string) => `---\nname: ${n}\ndescription: Skill ${n} for tests\n---\nbody ${n}\n`;

// Проект Org/p1 (git) и слой workspace: skill sk, сервер tool
function world(agents = ["claude"]) {
  const f = cliFixture({ agents });
  const app = `${f.ws}/Org/p1`;
  put(`${app}/README.md`, "app\n");
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "c");
  put(`${f.config}/layers/tree/skills/sk/SKILL.md`, SKILL("sk"));
  put(`${f.config}/layers/tree/mcp/tool.yaml`, "name: tool\ncommand: tool-x\nargs: [run]\n");
  return { ...f, app };
}
const machineYaml = (config: string) => readFileSync(`${config}/local/machine.yaml`, "utf8");
const layerYaml = (config: string) => `${config}/layers/tree/Org/p1/layer.yaml`;
const claudeServers = (home: string, app: string) => {
  const doc = JSON.parse(readFileSync(`${home}/.claude.json`, "utf8"));
  const k = Object.keys(doc.projects ?? {}).find((x) => x.toLowerCase().replaceAll("\\", "/") === app.toLowerCase());
  return k ? doc.projects[k].mcpServers ?? {} : {};
};

describe("12u: skill off/on — машина и проект", () => {
  test("без пути — на этой машине: skill_off, не доставляется ни в проект, ни глобально; повтор, список, on", () => {
    const w = world();
    put(`${w.config}/layers/global/skills/gsk/SKILL.md`, SKILL("gsk"));
    expectCode(w.run(["sync", "--all"]), 0);
    expectCode(w.run(["sync", "--global"]), 0);
    expect(existsSync(`${w.app}/.claude/skills/sk/SKILL.md`)).toBe(true);
    expect(existsSync(`${w.home}/.claude/skills/gsk/SKILL.md`)).toBe(true);
    const off = w.run(["skill", "off", "sk"]);
    expectCode(off, 0);
    expect(off.out).toContain("Skill sk будет выключен на этой машине (local/machine.yaml, skill_off)");
    expect(off.out).toContain("Дальше: miksy sync --global и miksy sync --all");
    expect(machineYaml(w.config)).toMatch(/skill_off:[\s\S]*- sk/);
    expectCode(w.run(["skill", "off", "gsk"]), 0);
    expect(w.run(["skill", "off", "sk"]).out).toContain("Skill sk уже выключен на этой машине — ничего не изменилось.");
    expectCode(w.run(["sync", "--all"]), 0);
    expectCode(w.run(["sync", "--global"]), 0);
    expect(existsSync(`${w.app}/.claude/skills/sk/SKILL.md`)).toBe(false);
    expect(existsSync(`${w.home}/.claude/skills/gsk/SKILL.md`)).toBe(false);
    const list = w.run(["skill", "off"]);
    expect(list.out).toContain("Выключены на этой машине (2; local/machine.yaml, skill_off): sk, gsk");
    expectCode(w.run(["skill", "on", "sk"]), 0);
    expectCode(w.run(["sync", "--all"]), 0);
    expect(existsSync(`${w.app}/.claude/skills/sk/SKILL.md`)).toBe(true);
    const d = w.run(["doctor"]);
    expect(d.out, said(d)).toContain("Skills, выключенные на этой машине (local/machine.yaml, skill_off; 1): gsk");
  }, 120000);

  test("с путём — в проекте; on не в той области — понятный отказ с командой; список показывает слой", () => {
    const w = world();
    const off = w.run(["skill", "off", "sk", w.app]);
    expectCode(off, 0);
    expect(off.out).toContain("skill sk — отключить в проекте Org/p1: layers/tree/Org/p1/layer.yaml: создать с exclude: [skill.sk]");
    expect(readFileSync(layerYaml(w.config), "utf8")).toContain("skill.sk");
    // Включить на машине то, что выключено в проекте, — отказ с командой
    const wrong = w.run(["skill", "on", "sk"]);
    expect(wrong.code).not.toBe(0);
    expect(wrong.out + wrong.err).toMatch(/skill sk выключен не на этой машине, а в слое layers\/tree\/Org\/p1 \(exclude\) — miksy skill on sk "?Org\/p1"?/);
    const list = w.run(["skill", "off"]);
    expect(list.out).toContain("Выключены в слоях (exclude в layer.yaml; 2):");
    expect(list.out).toMatch(/\n  sk  — layers\/tree\/Org\/p1; включить: miksy skill on sk "?Org\/p1"?/);
    expect(list.out).toContain("  miksy  — layers/global (включить — убрать строку из exclude этого слоя)");
    // Выключенный на машине — включать в проекте: отказ с командой
    expectCode(w.run(["skill", "on", "sk", w.app]), 0);
    expectCode(w.run(["skill", "off", "sk"]), 0);
    const wrong2 = w.run(["skill", "on", "sk", w.app]);
    expect(wrong2.code).not.toBe(0);
    expect(wrong2.out + wrong2.err).toContain("skill sk выключен не в проекте, а на этой машине (local/machine.yaml, skill_off) — включить: miksy skill on sk");
  }, 120000);

  test("skill команды (импорт): выключен на машине — не импортируется; встроенный miksy — предупреждение", () => {
    const w = world(["codex"]);
    put(`${w.config}/layers/tree/layer.yaml`, "import_skills: all\n");
    put(`${w.app}/.claude/skills/team-sk/SKILL.md`, SKILL("team-sk"));
    git(w.app, "add", ".");
    git(w.app, "commit", "-q", "-m", "team");
    expectCode(w.run(["sync", w.app]), 0);
    expect(existsSync(`${w.app}/.agents/skills/team-sk/SKILL.md`)).toBe(true);
    expectCode(w.run(["skill", "off", "team-sk"]), 0);
    expectCode(w.run(["sync", w.app]), 0);
    expect(existsSync(`${w.app}/.agents/skills/team-sk/SKILL.md`)).toBe(false);
    const b = w.run(["skill", "off", "miksy", "--dry-run"]);
    expect(b.out).toContain("предупреждение: miksy — встроенный skill: без него агенты перестанут знать, как работать с miksy");
    expect(b.out).toContain("Вернуть — miksy skill on miksy");
  }, 120000);
});

describe("12u: mcp off/on с путём — сервер слоя и сервер команды", () => {
  test("сервер слоя: off в проекте — убран у агента; on — вернулся; повтор; без пути — как раньше (mcp_off)", () => {
    const w = world();
    expectCode(w.run(["sync", w.app]), 0);
    expect(claudeServers(w.home, w.app).tool).toBeDefined();
    const off = w.run(["mcp", "off", "tool", w.app]);
    expectCode(off, 0);
    expect(off.out).toContain("сервер tool — выключить в проекте Org/p1: layers/tree/Org/p1/layer.yaml: создать с exclude: [mcp.tool]");
    expect(w.run(["mcp", "off", "tool", w.app]).out).toContain("сервер tool уже выключен в проекте Org/p1");
    expectCode(w.run(["sync", w.app]), 0);
    expect(claudeServers(w.home, w.app).tool).toBeUndefined();
    const none = w.run(["mcp", "off", "nope", w.app]);
    expect(none.code).not.toBe(0);
    expect(none.out + none.err).toContain("сервер nope проекту Org/p1 не приходит. Из слоёв: —");
    expectCode(w.run(["mcp", "on", "tool", w.app]), 0);
    expect(existsSync(layerYaml(w.config))).toBe(false);
    expectCode(w.run(["sync", w.app]), 0);
    expect(claudeServers(w.home, w.app).tool).toBeDefined();
    expectCode(w.run(["mcp", "off", "tool"]), 0);
    expect(machineYaml(w.config)).toMatch(/mcp_off:[\s\S]*- tool/);
    const wrong = w.run(["mcp", "on", "tool", w.app]);
    expect(wrong.out + wrong.err).toContain("сервер tool выключен не в проекте, а на этой машине (local/machine.yaml, mcp_off) — включить: miksy mcp on tool");
  }, 120000);

  test("сервер команды (12s): off в проекте — не передаётся, справка: кто читает файл сам", () => {
    const w = world(["claude", "codex"]);
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { web: { type: "http", url: "https://example.com/mcp" } } }));
    put(`${w.config}/layers/tree/layer.yaml`, "import_mcp: all\n");
    git(w.app, "add", ".");
    git(w.app, "commit", "-q", "-m", "team");
    expectCode(w.run(["sync", w.app]), 0);
    expect(parseToml(readFileSync(`${w.app}/.codex/config.toml`, "utf8")).mcp_servers.web).toBeDefined();
    const off = w.run(["mcp", "off", "web", w.app]);
    expectCode(off, 0);
    expect(off.out).toContain("справка: Claude читает .mcp.json сам — у него сервер останется; miksy перестанет передавать его остальным агентам");
    expectCode(w.run(["sync", w.app]), 0);
    expect(parseToml(readFileSync(`${w.app}/.codex/config.toml`, "utf8")).mcp_servers?.web).toBeUndefined();
  }, 120000);
});

// Команда в этом процессе с ответами на вопросы
function inproc(f: { config: string; home: string; dir: string }, args: string[], answers: string[]) {
  const saved = { ...process.env }, cwd = process.cwd(), log = console.log, out: string[] = [];
  Object.assign(process.env, { MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home });
  process.chdir(f.dir);
  console.log = (...a: unknown[]) => { out.push(a.map(String).join(" ")); };
  const asked: string[] = [];
  const ask: Ask = { yes: (q, d) => { asked.push(q); return d ?? false; }, choose: () => null, line: (q) => { asked.push(q); return answers.shift() ?? null; } };
  try { return { code: runCommand(args[0]!, args.slice(1), { ask }), out: out.join("\n"), asked }; }
  catch (e) { return { code: 1, out: `${out.join("\n")}\nОшибка: ${(e as Error).message}`, asked }; }
  finally {
    console.log = log;
    process.chdir(cwd);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

describe("12u: вопрос «заменить?» для своей записи, которая запускает то же", () => {
  const USER = `[mcp_servers.tool]\ncommand = "tool-x"\nargs = ["run"]\nenv = { X = "1" }\n\n[mcp_servers.other]\ncommand = "theirs"\n`;
  const fixture = () => {
    const w = world(["codex"]);
    put(`${w.config}/layers/tree/mcp/other.yaml`, "name: other\ncommand: ours\n");
    put(`${w.app}/.codex/config.toml`, USER);
    return w;
  };
  test("«да» — заменена в том же запуске; запись, которая запускает другое, — без вопроса", () => {
    const w = fixture();
    const r = inproc(w, ["sync", w.app], ["y"]);
    expect(r.asked.filter((q) => q.startsWith("Заменить")), r.out).toEqual([expect.stringContaining("Заменить вашу запись tool в")]);
    const doc = parseToml(readFileSync(`${w.app}/.codex/config.toml`, "utf8"));
    expect(doc.mcp_servers.tool).toEqual({ command: "tool-x", args: ["run"] });
    expect(doc.mcp_servers.other).toEqual({ command: "theirs" });
  }, 120000);

  test("«нет» — запоминается: повторный sync не спрашивает; без терминала — строка с командой", () => {
    const w = fixture();
    const r = inproc(w, ["sync", w.app], ["n"]);
    expect(r.asked.some((q) => q.startsWith("Заменить вашу запись tool"))).toBe(true);
    expect(parseToml(readFileSync(`${w.app}/.codex/config.toml`, "utf8")).mcp_servers.tool.env).toEqual({ X: "1" });
    const r2 = inproc(w, ["sync", w.app], []);
    expect(r2.asked.some((q) => q.startsWith("Заменить"))).toBe(false);
    const w2 = fixture();
    const s = w2.run(["sync", w2.app]);
    expect(s.out, said(s)).toMatch(/Codex: у вас свой tool в .* — запускает то же, что сервер слоя workspace, но записан по-своему; оставляю ваш, заменить на вариант miksy: miksy sync .* --agent codex --take tool/);
  }, 120000);
});
