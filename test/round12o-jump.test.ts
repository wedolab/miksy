// Круг 12o (вопрос владельца): обновление через несколько версий сразу — настоящий прежний движок (клон этого репо по
// тегу) пишет настройки и учёт своими форматами, затем его же `miksy update` прыгает на нынешний код (HEAD этого репо):
// fast-forward, CHANGELOG всех пропущенных версий, update --finish новым кодом, затем sync и doctor новым кодом — без
// ошибок и конфликтов. Тегов нет (клон без тегов на стендах) — пропуск, как в downgrade10q
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../src/paths";
import { cliFixture, put } from "./helpers";
import { hasTag } from "./fixes021b-helpers";

const ENGINE = join(import.meta.dir, "..");
const ID = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const gitOk = (args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...ID } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};
const OLD = ["v0.3.5", "v0.5.1", "v0.8.0"];
const head = gitOk(["-C", ENGINE, "rev-parse", "HEAD"]);
const nowVersion = JSON.parse(readFileSync(join(ENGINE, "package.json"), "utf8")).version as string;
const trouble = (s: string) => s.split("\n").filter((l) => /Ошибка|КОНФЛИКТ|повреждён|не разбирается|не выполнен|ОШИБКА/.test(l));

describe.skipIf(!OLD.every((t) => hasTag(t)))("обновление сразу через несколько версий (настоящие прежние движки)", () => {
  for (const tag of OLD) test(`${tag} → нынешний код: update прежней версией, затем sync и doctor без ошибок и конфликтов`, () => {
    const dir = canonical(mkdtempSync(join(tmpdir(), "jump-")));
    const bare = `${dir}/miksy.git`, user = `${dir}/user`;
    gitOk(["clone", "-q", "--bare", "--no-local", ENGINE, bare]);
    gitOk(["-C", bare, "update-ref", "refs/heads/stable", `${tag}^{commit}`]);
    gitOk(["clone", "-q", "-b", "stable", bare, user]);
    // Конфигурация: два проекта, MCP, skill; настройки и учёт пишет прежняя версия
    const f = cliFixture({ agents: ["claude", "codex"], projects: ["Org/p1", "Org/p2"] });
    put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\n");
    put(`${f.config}/layers/tree/skills/sk/SKILL.md`, "---\nname: sk\ndescription: d\n---\nbody\n");
    const env = { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home, BUN_INSTALL: `${f.home}/.bun` };
    const run = (args: string[]) => {
      const r = Bun.spawnSync([process.execPath, `${user}/src/cli.ts`, ...args], { cwd: f.dir, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    };
    for (const a of [["sync", "--global"], ["sync", "--all", "--yes"]]) {
      const r = run(a);
      expect(r.code, `${tag} ${a.join(" ")}\n${r.out}`).toBe(0);
    }
    // Выходит «новая версия» — нынешний код
    gitOk(["-C", bare, "update-ref", "refs/heads/stable", head]);
    const up = run(["update", "--yes"]);
    expect(up.code, up.out).toBe(0);
    expect(gitOk(["-C", user, "rev-parse", "HEAD"])).toBe(head);
    expect(up.out).toContain(`Новая версия: ${nowVersion}`);
    // CHANGELOG всех пропущенных версий (from, to]: следующая за прежней и последняя выпущенная
    const from = tag.slice(1);
    const versions = gitOk(["-C", ENGINE, "tag", "--list", "v*"]).split("\n").map((t) => t.slice(1))
      .filter((v) => Bun.semver.order(v, from) > 0 && Bun.semver.order(v, nowVersion) <= 0);
    for (const v of versions) expect(up.out, `CHANGELOG ${v}`).toContain(`## ${v}`);
    expect(up.out).toContain("── После обновления");
    // Сбои — в шагах после обновления (текст CHANGELOG выше упоминает «ОШИБКА» и т. п. словами)
    expect(trouble(up.out.slice(up.out.indexOf("── После обновления"))), up.out).toEqual([]);
    // Новым кодом: запись и проверка
    for (const a of [["sync", "--global"], ["sync", "--all", "--yes"]]) {
      const r = run(a);
      expect({ code: r.code, trouble: trouble(r.out) }, `${a.join(" ")}\n${r.out}`).toEqual({ code: 0, trouble: [] });
    }
    const d = run(["doctor"]);
    expect(trouble(d.out), d.out).toEqual([]);
    expect(d.out).not.toContain("Устарело");
  }, 300000);
});
