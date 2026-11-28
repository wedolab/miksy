// Круг 12j: miksy agent (подключить и отключить агента одной командой), miksy skills — версия из коммита и пометка
// незакоммиченной правки. Код мастера setup — в wizard.test.ts и update.test.ts. Только временные каталоги
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cliFixture, expectCode, put, said } from "./helpers";
import { formatTeamSkills } from "../src/teamskills";
import { scan0 } from "./teamskills-readers";

const machine = (f: { config: string }) => `${f.config}/local/machine.yaml`;
const setMachine = (f: { config: string; ws: string }, agents: string) => put(machine(f), `workspace: ${f.ws}\n${agents}`);
const codexRules = (f: { home: string }) => `${f.home}/.codex/AGENTS.md`;

describe("12j п. 1: miksy agent add", () => {
  test("однострочный список с комментарием: --dry-run ничего не пишет; --yes дописывает и записывает настройки только этому агенту", () => {
    const f = cliFixture();
    setMachine(f, "agents: [claude] # мои агенты\n");
    const before = readFileSync(machine(f), "utf8");
    const dry = f.run(["agent", "add", "codex", "--dry-run"]);
    expectCode(dry, 0);
    expect(dry.out).toContain("local/machine.yaml: agents [claude] → [claude, codex]");
    expect(dry.out).toContain("--dry-run: ничего не записано");
    expect(readFileSync(machine(f), "utf8")).toBe(before);
    expect(existsSync(codexRules(f))).toBe(false);
    const r = f.run(["agent", "add", "codex", "--yes"]);
    expectCode(r, 0);
    expect(readFileSync(machine(f), "utf8")).toBe(before.replace("agents: [claude] # мои агенты", "agents: [claude, codex] # мои агенты"));
    expect(readFileSync(codexRules(f), "utf8"), said(r)).toContain("# global");
    // Claude не трогали
    expect(existsSync(`${f.home}/.claude/CLAUDE.md`)).toBe(false);
    // Повтор — «уже подключён», без изменений
    const again = f.run(["agent", "add", "codex"]);
    expectCode(again, 0);
    expect(again.out).toContain("codex уже подключён. Ничего не меняю.");
  }, 90000);

  test("блочный список с комментариями — вид сохранён; без терминала и без --yes — только строка в файле и «Дальше»", () => {
    const f = cliFixture();
    setMachine(f, "# агенты этой машины\nagents:\n  - claude # основной\nvars: {}\n");
    const r = f.run(["agent", "add", "opencode"]);
    expectCode(r, 0);
    expect(readFileSync(machine(f), "utf8")).toBe(`workspace: ${f.ws}\n# агенты этой машины\nagents:\n  - claude # основной\n  - opencode\nvars: {}\n`);
    expect(r.out).toContain("Дальше: miksy sync --global --agent opencode и miksy sync --all --agent opencode");
    expect(existsSync(`${f.home}/.config/opencode/AGENTS.md`)).toBe(false);
  }, 60000);

  test("прежнее имя (gemini) — тот же агент; agents не задан — подключены все; неизвестное имя — код 2", () => {
    const f = cliFixture();
    setMachine(f, "agents: [claude, gemini]\n");
    const before = readFileSync(machine(f), "utf8");
    const alias = f.run(["agent", "add", "antigravity"]);
    expectCode(alias, 0);
    expect(alias.out).toContain("antigravity уже подключён (записан в agents как gemini — miksy понимает оба имени)");
    expect(readFileSync(machine(f), "utf8")).toBe(before);
    setMachine(f, "");
    const all = f.run(["agent", "add", "codex"]);
    expect(all.out).toContain("agents в local/machine.yaml не задан — подключены все");
    const bad = f.run(["agent", "add", "nope"]);
    expectCode(bad, 2);
    expect(bad.err).toContain("неизвестный агент «nope»; есть: claude, codex, opencode, antigravity");
    const list = f.run(["agent"]);
    expectCode(list, 0);
    expect(list.out).toContain("agents в local/machine.yaml не задан — подключены все");
  }, 60000);
});

describe("12j п. 1: miksy agent remove", () => {
  test("убирает записанное агенту, затем строку из agents; без --yes без терминала — отказ, ничего не тронуто", () => {
    const f = cliFixture({ agents: ["claude", "codex"] });
    expectCode(f.run(["sync", "--global"]), 0);
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    expect(existsSync(codexRules(f))).toBe(true);
    const before = readFileSync(machine(f), "utf8");
    const refused = f.run(["agent", "remove", "codex"]);
    expectCode(refused, 2);
    expect(readFileSync(machine(f), "utf8")).toBe(before);
    expect(existsSync(codexRules(f))).toBe(true);
    const r = f.run(["agent", "remove", "codex", "--yes"]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("✓ codex отключён");
    expect(readFileSync(machine(f), "utf8")).toBe(before.replace("agents: [claude, codex]", "agents: [claude]"));
    expect(existsSync(codexRules(f)) && readFileSync(codexRules(f), "utf8").includes("# global")).toBe(false);
    expect(readFileSync(`${f.home}/.claude/CLAUDE.md`, "utf8")).toContain("# global");
    // Учёт codex пуст
    const ledger = JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8"));
    expect(Object.keys(ledger.targets).filter((id) => id.startsWith("codex|"))).toEqual([]);
  }, 120000);

  test("конфликт (правка вручную) — агент остаётся подключённым и строка говорит, что делать; повтор после исправления доводит дело", () => {
    const f = cliFixture({ agents: ["claude", "codex"] });
    expectCode(f.run(["sync", "--global"]), 0);
    const rules = readFileSync(codexRules(f), "utf8");
    writeFileSync(codexRules(f), rules.replace("# global", "# global, правлено вручную"));
    const before = readFileSync(machine(f), "utf8");
    const r = f.run(["agent", "remove", "codex", "--yes"]);
    expectCode(r, 3);
    expect(r.out, said(r)).toContain("codex остаётся подключённым (в agents) — следующий sync снова запишет ему настройки");
    expect(r.out).toContain("miksy agent remove codex --force");
    expect(readFileSync(machine(f), "utf8")).toBe(before);
    // Исправили (вернули как было) — повтор доводит дело
    writeFileSync(codexRules(f), rules);
    const again = f.run(["agent", "remove", "codex", "--yes"]);
    expectCode(again, 0);
    expect(readFileSync(machine(f), "utf8")).toBe(before.replace("agents: [claude, codex]", "agents: [claude]"));
  }, 120000);

  test("--force убирает и правленное вручную; agents не задан — пишется список остальных; последний агент — отказ", () => {
    const f = cliFixture({ agents: ["claude", "codex"] });
    expectCode(f.run(["sync", "--global"]), 0);
    writeFileSync(codexRules(f), readFileSync(codexRules(f), "utf8").replace("# global", "# global, правлено"));
    setMachine(f, "");
    const r = f.run(["agent", "remove", "codex", "--yes", "--force"]);
    expectCode(r, 0);
    const agents = (Bun.YAML.parse(readFileSync(machine(f), "utf8")) as { agents: string[] }).agents;
    expect(agents).toEqual(["claude", "opencode", "antigravity"]);
    setMachine(f, "agents: [claude]\n");
    const last = f.run(["agent", "remove", "claude", "--yes"]);
    expectCode(last, 2);
    expect(last.err).toContain("claude — единственный агент в agents");
    expect(readFileSync(machine(f), "utf8")).toContain("agents: [claude]");
  }, 120000);
});

describe("12j п. 2: miksy skills — версия из коммита и пометка", () => {
  const skill = (name: string, desc: string) => `---\nname: ${name}\ndescription: ${desc}\n---\nBody\n`;
  const git = (d: string, ...a: string[]) => Bun.spawnSync(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdout: "pipe", stderr: "pipe" });
  const put2 = (p: string, s: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };

  test("правка без коммита, новый в индексе, удалённый в рабочей копии, другой файл — пометки; описание — из коммита; коммит снимает", () => {
    const dir = mkdtempSync(join(tmpdir(), "skills12j-")).replaceAll("\\", "/");
    git(dir, "init", "-q");
    put2(`${dir}/.claude/skills/a/SKILL.md`, skill("a", "старое описание"));
    put2(`${dir}/.claude/skills/c/SKILL.md`, skill("c", "c"));
    put2(`${dir}/.claude/skills/d/SKILL.md`, skill("d", "d"));
    put2(`${dir}/.claude/skills/d/ref.md`, "x\n");
    put2(`${dir}/.claude/skills/e/SKILL.md`, skill("e", "e"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "team");
    put2(`${dir}/.claude/skills/a/SKILL.md`, skill("a", "новое описание"));
    put2(`${dir}/.claude/skills/b/SKILL.md`, skill("b", "b"));
    git(dir, "add", ".claude/skills/b/SKILL.md");
    put2(`${dir}/.claude/skills/c/SKILL.md`, "");
    put2(`${dir}/.claude/skills/d/ref.md`, "y\n");
    const r = scan0(dir);
    const copy = (n: string) => r.skills.find((s) => s.name === n)!.copies[0];
    expect(copy("a").description).toBe("старое описание");
    expect(copy("a").uncommitted).toContain("SKILL.md изменён и не закоммичен — агентам, которым skill доставляет miksy, уходит версия из коммита; закоммитьте, чтобы доставить");
    expect(copy("b").uncommitted).toContain("skill не закоммичен — miksy не доставит его агентам, пока не закоммитите");
    expect(copy("c").description).toBe("c");
    expect(copy("c").issues).toEqual([]);
    expect(copy("c").uncommitted).toContain("SKILL.md изменён");
    expect(copy("d").uncommitted).toContain("файлы skill изменены и не закоммичены");
    expect(copy("e").uncommitted).toBeUndefined();
    expect(formatTeamSkills("p", r, ["claude"])).toContain("~ SKILL.md изменён и не закоммичен");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "all");
    const after = scan0(dir);
    expect(after.skills.flatMap((s) => s.copies.map((c) => c.uncommitted)).filter(Boolean)).toEqual([]);
    expect(after.skills.find((s) => s.name === "a")!.copies[0].description).toBe("новое описание");
  });

  test("не git-репо — как раньше, без пометок", () => {
    const dir = mkdtempSync(join(tmpdir(), "skills12j-nogit-")).replaceAll("\\", "/");
    put2(`${dir}/.claude/skills/a/SKILL.md`, skill("a", "a"));
    expect(formatTeamSkills("p", scan0(dir), ["claude"])).toContain("не git-репо — командных skills нет");
  });
});
