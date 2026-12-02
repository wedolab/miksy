// Круг 12m: папка настроек агента не в стандартном месте (CODEX_HOME, CLAUDE_CONFIG_DIR, XDG_CONFIG_HOME) — miksy пишет
// туда, откуда агент читает. Поддельная система: постоянная переменная Windows — MIKSY_TEST_REGISTRY (src/agentdirs.ts),
// на macOS и Linux — окружение процесса. Только временные каталоги и выдуманные значения
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliFixture, expectCode, put, said } from "./helpers";
import { homePath, resolveAgentDirs, agentDirSys, resetAgentDirsCache, noteAgentDir, pruneWas } from "../src/agentdirs";

const win = process.platform === "win32";
// Абсолютные пути этой ОС (isAbsolute — по ОС процесса)
const W = win ? "C:/w" : "/w", P = win ? "C:/p" : "/p";
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const ledgerOf = (f: { config: string }) => json(`${f.config}/local/state/manifest.json`);
// Постоянная переменная: Windows — реестр (поддельный), иначе — окружение процесса
const persistent = (vars: Record<string, string>): Record<string, string> => (win ? { MIKSY_TEST_REGISTRY: JSON.stringify(vars) } : vars);

function world(agents: string[]) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\n");
  return f;
}

describe("12m: без переменных — как раньше", () => {
  test("учёт без agentDirs, файлы в стандартных местах, doctor без строки о папке", () => {
    const f = world(["claude", "codex", "opencode"]);
    const r = f.run(["sync", "--global"]);
    expectCode(r, 0);
    expect(existsSync(`${f.home}/.codex/AGENTS.md`)).toBe(true);
    expect(existsSync(`${f.home}/.claude.json`)).toBe(true);
    expect(existsSync(`${f.home}/.config/opencode/AGENTS.md`)).toBe(true);
    const m = ledgerOf(f);
    expect(m.agentDirs).toBeUndefined();
    expect(m.agentDirsWas).toBeUndefined();
    const d = f.run(["doctor"]);
    expect(d.out).not.toContain("читает настройки из");
  }, 90000);
});

describe("12m: Codex и CODEX_HOME", () => {
  test("постоянная переменная: настройки в папке Codex, ~/.codex не создаётся; doctor — справка", () => {
    const f = world(["codex"]);
    const alt = `${f.dir}/codexhome`;
    mkdirSync(alt);
    const env = persistent({ CODEX_HOME: alt });
    const r = f.run(["sync", "--global"], { env });
    expectCode(r, 0);
    expect(readFileSync(`${alt}/AGENTS.md`, "utf8")).toContain("# global");
    expect(readFileSync(`${alt}/config.toml`, "utf8")).toContain("g1-server");
    expect(existsSync(`${f.home}/.codex`)).toBe(false);
    expect(ledgerOf(f).agentDirs).toEqual({ codex: alt });
    const d = f.run(["doctor"], { env });
    expect(d.out, said(d)).toContain(`Codex читает настройки из ${alt} (${win ? "CODEX_HOME, постоянная переменная" : "CODEX_HOME"}) — miksy пишет туда`);
    expectCode(f.run(["sync", "--global"], { env }), 0);
  }, 90000);

  test("значение = стандарт (~/.codex) — как без переменной", () => {
    const f = world(["codex"]);
    mkdirSync(`${f.home}/.codex`);
    const env = persistent({ CODEX_HOME: `${f.home}/.codex` });
    expectCode(f.run(["sync", "--global"], { env }), 0);
    expect(existsSync(`${f.home}/.codex/AGENTS.md`)).toBe(true);
    expect(ledgerOf(f).agentDirs).toBeUndefined();
    expect(f.run(["doctor"], { env }).out).not.toContain("читает настройки из");
  }, 90000);

  test("переезд: записанное в ~/.codex снимается (своё), ручная правка — конфликт и остаётся; чужой сервер не тронут", () => {
    const f = world(["codex"]);
    expectCode(f.run(["sync", "--global"]), 0);
    const toml = `${f.home}/.codex/config.toml`;
    // Свой сервер пользователя и ручная правка сервера miksy (g1) в прежней папке; своя строка в AGENTS.md вне блока miksy
    writeFileSync(toml, readFileSync(toml, "utf8").replace("g1-server", "g1-edited") + "\n[mcp_servers.mine]\ncommand = \"my-own\"\n");
    writeFileSync(`${f.home}/.codex/AGENTS.md`, readFileSync(`${f.home}/.codex/AGENTS.md`, "utf8") + "моя строка\n");
    const alt = `${f.dir}/codexhome`;
    mkdirSync(alt);
    const env = persistent({ CODEX_HOME: alt });
    const r = f.run(["sync", "--global"], { env });
    expect(r.out, said(r)).toContain(`Codex читает настройки из ${alt}`);
    expect(r.out).toContain("переношу записанное miksy из ~/.codex");
    expectCode(r, 3);
    expect(r.out).toContain("mcp_servers.g1: TOML: таблица изменена или удалена вручную");
    // Новая папка записана
    expect(readFileSync(`${alt}/config.toml`, "utf8")).toContain("g1-server");
    expect(readFileSync(`${alt}/AGENTS.md`, "utf8")).toContain("# global");
    // В прежней папке: блок miksy из AGENTS.md снят, своя строка осталась; правленный сервер и свой — на месте
    const rules = readFileSync(`${f.home}/.codex/AGENTS.md`, "utf8");
    expect(rules).toContain("моя строка");
    expect(rules).not.toContain("# global");
    expect(readFileSync(toml, "utf8")).toContain("g1-edited");
    expect(readFileSync(toml, "utf8")).toContain("my-own");
    // Прежняя — стандартная: ~ корень всегда, отдельной записи о ней не нужно
    expect(ledgerOf(f).agentDirs).toEqual({ codex: alt });
    expect(ledgerOf(f).agentDirsWas).toBeUndefined();
    // Повтор — снова конфликт (а не «вне домашнего каталога»), --force снимает
    const again = f.run(["sync", "--global"], { env });
    expectCode(again, 3);
    expect(again.out).not.toContain("переношу");
    expect(again.out).not.toContain("путь вне");
    const forced = f.run(["sync", "--global", "--force"], { env });
    expectCode(forced, 0);
    const old = readFileSync(toml, "utf8");
    expect(old).not.toContain("g1-edited");
    expect(old).toContain("my-own");
    expect(ledgerOf(f).agentDirsWas).toBeUndefined();
    // Назад: переменную убрали — записанное в папке снимается, снова ~/.codex
    const back = f.run(["sync", "--global"]);
    expect(back.out, said(back)).toContain("Codex снова читает настройки из стандартной ~/.codex — переношу записанное miksy из " + alt);
    expectCode(back, 0);
    expect(existsSync(`${alt}/AGENTS.md`)).toBe(false);
    expect(readFileSync(`${f.home}/.codex/config.toml`, "utf8")).toContain("g1-server");
    expect(ledgerOf(f).agentDirs).toBeUndefined();
  }, 120000);

  test("папки нет — Codex пропущен с ошибкой (код 1), остальные агенты записаны", () => {
    const f = world(["claude", "codex"]);
    const env = persistent({ CODEX_HOME: `${f.dir}/nope` });
    const r = f.run(["sync", "--global"], { env });
    expectCode(r, 1);
    expect(r.out, said(r)).toContain(`ОШИБКА (агент пропущен): Codex: папки настроек ${f.dir}/nope`);
    expect(r.out).toContain("настройки Codex не записаны. Создайте папку или поправьте CODEX_HOME или укажите папку: miksy agent dir codex <путь>");
    expect(existsSync(`${f.dir}/nope`)).toBe(false);
    expect(existsSync(`${f.home}/.codex`)).toBe(false);
    expect(existsSync(`${f.home}/.claude.json`)).toBe(true);
    const d = f.run(["doctor"], { env });
    expect(d.out).toContain("папки настроек");
  }, 90000);

  test("local/machine.yaml agent_dirs сильнее переменной; расхождение — справка", () => {
    const f = world(["codex"]);
    const alt = `${f.dir}/fromyaml`, other = `${f.dir}/fromvar`;
    mkdirSync(alt); mkdirSync(other);
    put(`${f.config}/local/machine.yaml`, `workspace: ${f.ws}\nagents: [codex]\nagent_dirs: { codex: ${alt} }\n`);
    const env = persistent({ CODEX_HOME: other });
    const r = f.run(["sync", "--global"], { env });
    expectCode(r, 0);
    expect(existsSync(`${alt}/AGENTS.md`)).toBe(true);
    expect(existsSync(`${other}/AGENTS.md`)).toBe(false);
    const d = f.run(["doctor"], { env });
    expect(d.out, said(d)).toContain(`Codex читает настройки из ${alt} (local/machine.yaml: agent_dirs) — miksy пишет туда`);
    expect(d.out).toContain(`CODEX_HOME=${other}, а в local/machine.yaml (agent_dirs) для codex — ${alt}`);
  }, 90000);
});

describe("12m: Claude и CLAUDE_CONFIG_DIR", () => {
  test("CLAUDE.md, skills и .claude.json — в папке; CLAUDE_CONFIG_DIR=~/.claude — переезд .claude.json внутрь", () => {
    const f = world(["claude"]);
    const alt = `${f.dir}/claudehome`;
    mkdirSync(alt);
    expectCode(f.run(["sync", "--global"], { env: persistent({ CLAUDE_CONFIG_DIR: alt }) }), 0);
    expect(readFileSync(`${alt}/CLAUDE.md`, "utf8")).toContain("# global");
    expect(json(`${alt}/.claude.json`).mcpServers.g1.command).toBe("g1-server");
    expect(existsSync(`${f.home}/.claude.json`)).toBe(false);
    // ~/.claude — не «стандарт»: .claude.json Claude тогда читает из ~/.claude/.claude.json
    const g = world(["claude"]);
    mkdirSync(`${g.home}/.claude`);
    expectCode(g.run(["sync", "--global"]), 0);
    expect(json(`${g.home}/.claude.json`).mcpServers.g1).toBeDefined();
    const r = g.run(["sync", "--global"], { env: persistent({ CLAUDE_CONFIG_DIR: `${g.home}/.claude` }) });
    expectCode(r, 0);
    expect(r.out, said(r)).toContain(`Claude читает настройки из ${g.home}/.claude`);
    expect(json(`${g.home}/.claude/.claude.json`).mcpServers.g1.command).toBe("g1-server");
    // ~/.claude.json создал miksy и в нём больше ничего нет — убран целиком
    expect(existsSync(`${g.home}/.claude.json`)).toBe(false);
    expect(readFileSync(`${g.home}/.claude/CLAUDE.md`, "utf8")).toContain("# global");
  }, 120000);

  test("папки нет — ошибка с советом: Claude создаст её сам", () => {
    const f = world(["claude"]);
    const r = f.run(["sync", "--global"], { env: persistent({ CLAUDE_CONFIG_DIR: `${f.dir}/nope` }) });
    expectCode(r, 1);
    expect(r.out, said(r)).toContain("Создайте папку (Claude создаст её сам при первом запуске — потом повторите sync)");
  }, 60000);
});

describe("12m: opencode и XDG_CONFIG_HOME", () => {
  test("настройки — в <папка>/opencode", () => {
    const f = world(["opencode"]);
    const alt = `${f.dir}/xdg`;
    mkdirSync(alt);
    expectCode(f.run(["sync", "--global"], { env: persistent({ XDG_CONFIG_HOME: alt }) }), 0);
    expect(readFileSync(`${alt}/opencode/AGENTS.md`, "utf8")).toContain("# global");
    expect(json(`${alt}/opencode/opencode.json`).mcp.servers.g1).toBeDefined();
    expect(existsSync(`${f.home}/.config`)).toBe(false);
  }, 90000);
});

describe("12m: miksy agent dir", () => {
  test("показать, задать (--dry-run ничего не пишет), standard, --unset; строки machine.yaml сохранены", () => {
    const f = world(["codex"]);
    const file = `${f.config}/local/machine.yaml`;
    put(file, `workspace: ${f.ws}\n# агенты\nagents: [codex]\nvars: {}\n`);
    const show = f.run(["agent", "dir", "codex"]);
    expectCode(show, 0);
    expect(show.out).toContain("Codex читает настройки из стандартной ~/.codex");
    const missing = f.run(["agent", "dir", "codex", `${f.dir}/nope`]);
    expectCode(missing, 2);
    expect(missing.err).toContain(`папки ${f.dir}/nope нет — создайте её и повторите`);
    const alt = `${f.dir}/codexhome`;
    mkdirSync(alt);
    const before = readFileSync(file, "utf8");
    const dry = f.run(["agent", "dir", "codex", alt, "--dry-run"]);
    expectCode(dry, 0);
    expect(dry.out).toContain(`local/machine.yaml: agent_dirs codex: не задано — по CODEX_HOME → ${alt}`);
    expect(readFileSync(file, "utf8")).toBe(before);
    expectCode(f.run(["sync", "--global"]), 0);
    const r = f.run(["agent", "dir", "codex", alt, "--yes"]);
    expectCode(r, 0);
    expect(readFileSync(file, "utf8")).toBe(`${before}agent_dirs:\n  codex: ${JSON.stringify(alt)}\n`);
    expect(r.out, said(r)).toContain(`Codex читает настройки из ${alt} (local/machine.yaml: agent_dirs) — переношу записанное miksy из ~/.codex`);
    expect(existsSync(`${alt}/AGENTS.md`)).toBe(true);
    expect(existsSync(`${f.home}/.codex/AGENTS.md`)).toBe(false);
    expect(f.run(["agent", "dir", "codex"]).out).toContain(`Codex читает настройки из ${alt} (local/machine.yaml: agent_dirs)`);
    expect(f.run(["agent", "dir", "codex", alt]).out).toContain("уже");
    const std = f.run(["agent", "dir", "codex", "standard", "--yes"]);
    expectCode(std, 0);
    expect(readFileSync(file, "utf8")).toBe(`${before}agent_dirs:\n  codex: "standard"\n`);
    expect(existsSync(`${f.home}/.codex/AGENTS.md`)).toBe(true);
    expectCode(f.run(["agent", "dir", "codex", "--unset"]), 0);
    expect(readFileSync(file, "utf8")).toBe(before);
    const ag = f.run(["agent", "dir", "antigravity"]);
    expectCode(ag, 2);
    expect(ag.err).toContain("у Antigravity папку настроек не сменить");
  }, 120000);
});

describe("12m: источники значения (поддельная система)", () => {
  const base = { agents: ["codex"], setting: {}, home: "/h", };
  test("Windows: только окно — не используется, справка; окно ≠ постоянной — постоянная, справка", () => {
    resetAgentDirsCache();
    const was = agentDirSys.registry;
    try {
      agentDirSys.registry = () => null;
      const a = resolveAgentDirs({ ...base, env: { CODEX_HOME: W }, os: "windows" });
      expect(a.dirs).toEqual({});
      expect(a.notes.join("\n")).toContain(`CODEX_HOME=${W} задана только в этом окне (не постоянная)`);
      resetAgentDirsCache();
      agentDirSys.registry = () => P;
      const b = resolveAgentDirs({ ...base, env: { CODEX_HOME: W }, os: "windows" });
      expect(b.dirs.codex?.dir).toEndWith("/p");
      expect(b.dirs.codex?.from).toBe("registry");
      expect(b.notes.join("\n")).toContain(`в этом окне CODEX_HOME=${W}, а постоянная — ${P}`);
    } finally { agentDirSys.registry = was; resetAgentDirsCache(); }
  });

  test("относительный путь — не используется, проблема; homePath — по частям адаптера", () => {
    resetAgentDirsCache();
    const r = resolveAgentDirs({ ...base, env: { CODEX_HOME: "codex" }, os: "linux" });
    expect(r.dirs).toEqual({});
    expect(r.problems.join("\n")).toContain("относительный путь");
    const m = { home: "/h", agentDirs: { claude: { dir: "/c", env: "CLAUDE_CONFIG_DIR", from: "env" as const, parts: { ".claude": "", ".claude.json": ".claude.json" } } } };
    expect(homePath(m, "claude", ".claude.json")).toBe(join("/c", ".claude.json").replaceAll("\\", "/"));
    expect(homePath(m, "claude", ".claude/skills/x/SKILL.md")).toBe(join("/c", "skills/x/SKILL.md").replaceAll("\\", "/"));
    expect(homePath(m, "codex", ".codex/config.toml")).toBe(join("/h", ".codex/config.toml").replaceAll("\\", "/"));
    expect(homePath(m, "claude", ".agents/skills/x")).toBe(join("/h", ".agents/skills/x").replaceAll("\\", "/"));
  });

  test("учёт: прежняя папка — корень, пока под ней есть записи", () => {
    const m: any = { targets: { "codex|global": { files: { "/old/AGENTS.md": "h" }, merges: {}, exclude: {} } }, agentDirs: { codex: "/old" } };
    noteAgentDir(m, { agentDirs: { codex: { dir: "/new", env: "CODEX_HOME", from: "env", parts: { ".codex": "" } } } }, "codex");
    expect(m.agentDirs).toEqual({ codex: "/new" });
    expect(m.agentDirsWas).toEqual({ codex: ["/old"] });
    m.targets["codex|global"].files = { "/new/AGENTS.md": "h" };
    pruneWas(m);
    expect(m.agentDirsWas).toBeUndefined();
  });
});
