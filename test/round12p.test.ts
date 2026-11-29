// Круг 12p: мелочи после 12m (папка настроек агента). opencode проверяет дубль skill Claude по буквальному
// ~/.claude/skills (он не знает CLAUDE_CONFIG_DIR — проверено по исполняемому файлу 2.1.4); тексты restore называют
// настоящий .claude.json; агент только с папкой из переменной и без команды в PATH находится. Только временные каталоги
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { opencode } from "../adapters/opencode";
import { claudePlan, claudeRestoreHome } from "../adapters/claude/restore";
import { detectAgents } from "../src/agentid";
import { agentDirSys, foundDirs, resetAgentDirsCache } from "../src/agentdirs";
import { canonical, homeDir } from "../src/paths";
import type { Machine, Resolved } from "../src/types";
import { put } from "./helpers";

const win = process.platform === "win32";
const os = win ? "windows" as const : process.platform === "darwin" ? "macos" as const : "linux" as const;
const box = () => canonical(mkdtempSync(join(tmpdir(), "r12p-")));

describe("12p п. 1: opencode и skills Claude при CLAUDE_CONFIG_DIR", () => {
  const skill = (dir: string) => { put(`${dir}/sk/SKILL.md`, "---\nname: sk\ndescription: d\n---\nx\n"); return { item: { name: "sk", dir: `${dir}/sk` }, layer: "g" }; };
  test("дубль — только если skill есть в буквальном ~/.claude/skills (его opencode и читает); в папке Claude — не дубль", () => {
    const d = box(), home = `${d}/home`, alt = `${d}/claude`;
    mkdirSync(home, { recursive: true });
    const cfg: Resolved = { layers: ["g"], instructions: [], skills: [skill(`${d}/layer`)], mcp: [], notes: [] };
    const machine: Machine = { home, workspace: d, os, vars: {}, agentDirs: { claude: { dir: alt, env: "CLAUDE_CONFIG_DIR", from: "env", parts: { ".claude": "", ".claude.json": ".claude.json" } } } };
    put(`${alt}/skills/sk/SKILL.md`, "x\n");
    expect(opencode.render(cfg, { scope: "global" }, machine).warnings.join("\n")).not.toContain("duplicate skill name");
    put(`${home}/.claude/skills/sk/SKILL.md`, "x\n");
    expect(opencode.render(cfg, { scope: "global" }, machine).warnings.join("\n")).toContain("уже есть в ~/.claude/skills");
  });
});

describe("12p п. 2: restore называет настоящий .claude.json", () => {
  test("в доме — «~/.claude.json» (как раньше); в папке Claude — её путь", () => {
    const d = box();
    const copy = `${d}/copy.json`;
    writeFileSync(copy, JSON.stringify({ mcpServers: { a: { command: "a" } } }));
    const std = `${homeDir()}/.claude.json`;
    const p1 = claudePlan(copy, std);
    expect(p1.problem).toBe("~/.claude.json нет: запустите Claude один раз, закройте его и повторите miksy restore");
    expect(claudeRestoreHome.describe(p1, [])[0]).toBe("\n~/.claude.json целиком не возвращается: в нём Claude хранит вход и список проектов.");
    const alt = `${d}/claude/.claude.json`;
    put(alt, "{}");
    const p2 = claudePlan(copy, alt);
    expect(claudeRestoreHome.describe(p2, [])[0]).toBe(`\n${alt} целиком не возвращается: в нём Claude хранит вход и список проектов.`);
    expect(claudeRestoreHome.added([{ name: "a" }], p2)).toBe(`✓ MCP-серверы Claude дописаны в ${alt}: a`);
    expect(claudeRestoreHome.added([{ name: "a" }])).toBe("✓ MCP-серверы Claude дописаны в ~/.claude.json: a");
  });
});

describe("12p п. 3: агент только с папкой из переменной находится", () => {
  test("detectAgents: папка агента (own) — найден, хотя команды нет и стандартной папки нет", () => {
    const d = box(), home = `${d}/home`, alt = `${d}/codex`;
    mkdirSync(home, { recursive: true }); mkdirSync(alt);
    const none = () => null;
    expect(detectAgents(home, none).dirOnly.map((x) => x.id)).not.toContain("codex");
    expect(detectAgents(home, none, { codex: alt }).dirOnly).toContainEqual({ id: "codex", dir: alt });
  });

  test("foundDirs: постоянная переменная (Windows) или окружение — папка агента; opencode — <папка>/opencode; нет папки — нет", () => {
    const d = box(), home = `${d}/home`, cx = `${d}/codex`, xdg = `${d}/xdg`;
    mkdirSync(home, { recursive: true }); mkdirSync(cx); mkdirSync(`${xdg}/opencode`, { recursive: true });
    const vars: Record<string, string> = { CODEX_HOME: cx, XDG_CONFIG_HOME: xdg, CLAUDE_CONFIG_DIR: `${d}/nope` };
    const was = agentDirSys.registry;
    agentDirSys.registry = (n) => vars[n] ?? null;
    resetAgentDirsCache();
    try {
      const f = foundDirs({ home, os, env: vars });
      expect(f.codex).toBe(cx);
      expect(f.opencode).toBe(`${xdg}/opencode`);
      expect(f.claude).toBeUndefined();
    } finally { agentDirSys.registry = was; resetAgentDirsCache(); }
  });
});
