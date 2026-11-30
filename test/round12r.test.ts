// Круг 12r: какие skills агент видит на самом деле — без лишних копий. Кто что видит — по адаптерам (папки, глубина,
// важен ли name); копия skill от miksy, которую агент уже видит в чужой папке (другой агент, другая машина), ему не
// кладётся, прежняя убирается со справкой; miksy skill off/on. Только временные каталоги и настоящий git
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cliFixture, expectCode, gitInit, put, said } from "./helpers";
import { read, yamlRoots } from "./rootshelp";
import { READERS } from "../src/registry";
import { scanTeamSkills } from "../src/teamskills";
import { READERS0 } from "./teamskills-readers";

const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
const SKILL = "---\nname: sk\ndescription: Deploy the static site to the staging server over rsync\n---\nbody\n";
const md = (name: string, desc = "Team helper") => `---\nname: ${name}\ndescription: ${desc}\n---\nbody ${name}\n`;

// Ссылка rel → to в индексе (режим 120000) и на диске: symlink или stub (файл с путём, core.symlinks=false)
function teamLink(app: string, rel: string, to: string, disk: "symlink" | "stub") {
  const tmp = join(app, ".git", "linkblob");
  writeFileSync(tmp, to);
  const sha = git(app, "hash-object", "-w", tmp).trim();
  git(app, "update-index", "--add", "--cacheinfo", `120000,${sha},${rel}`);
  const abs = join(app, rel);
  mkdirSync(dirname(abs), { recursive: true });
  if (disk === "symlink") symlinkSync(to, abs, "dir");
  else writeFileSync(abs, to);
}

// Проект Acme/app в корне archive (место в дереве Archive/Acme/app), skill слоя sk; team — командная .agents/skills
function world(agents: string[], o: { team?: boolean; imports?: boolean } = {}) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  const archive = `${f.dir}/archive`, app = `${archive}/Acme/app`;
  mkdirSync(app, { recursive: true });
  gitInit(app);
  git(app, "config", "core.symlinks", "true");
  const setAgents = (list: string[]) => put(`${f.config}/local/machine.yaml`, `${yamlRoots([f.ws, { path: archive, tree: "Archive" }])}agents: [${list.join(", ")}]\n`);
  setAgents(agents);
  put(`${f.config}/layers/tree/Archive/skills/sk/SKILL.md`, SKILL);
  put(`${f.config}/layers/tree/Archive/skills/sk/ref.md`, "ref\n");
  if (o.imports) put(`${f.config}/layers/tree/Archive/layer.yaml`, "import_skills: auto\n");
  if (o.team) put(`${app}/.agents/skills/team-one/SKILL.md`, md("team-one"));
  put(`${app}/README.md`, "app\n");
  git(app, "add", ".");
  const commit = () => git(app, "commit", "-q", "-m", "c");
  const sync = (...extra: string[]) => {
    const r = f.run(["sync", app, ...extra]);
    expectCode(r, 0);
    expect(r.out, said(r)).not.toContain("КОНФЛИКТ");
    return r;
  };
  return { ...f, archive, app, commit, sync, setAgents };
}
const has = (app: string, rel: string) => existsSync(`${app}/${rel}/SKILL.md`);
const manifest = (config: string) => JSON.parse(readFileSync(`${config}/local/state/manifest.json`, "utf8"));

describe("12r п. 1: кто видит командный skill — по адаптерам", () => {
  test("имя ≠ папке, недопустимое имя, вложенная папка: Claude, Codex, opencode, Antigravity", () => {
    const f = cliFixture({});
    const app = `${f.ws}/Org/p1`;
    put(`${app}/.claude/skills/bad_dir/SKILL.md`, md("bad_name"));
    put(`${app}/.claude/skills/grp/cdeep/SKILL.md`, md("cdeep"));
    put(`${app}/.agents/skills/mism/SKILL.md`, md("other-name"));
    put(`${app}/.agents/skills/spaces/SKILL.md`, md("Name With Spaces"));
    put(`${app}/.agents/skills/grp/sub/adeep/SKILL.md`, md("adeep"));
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "c");
    const r = scanTeamSkills(app, READERS);
    const seen = (n: string) => [...r.skills.find((s) => s.name === n)!.seenBy].sort();
    // Claude — первый уровень .claude/skills, любое name; opencode — всё и глубже; Codex — .agents вглубь; Antigravity —
    // .agents первый уровень, любое name
    expect(seen("bad_name")).toEqual(["claude", "opencode"]);
    expect(seen("cdeep")).toEqual(["opencode"]);
    expect(seen("other-name")).toEqual(["antigravity", "codex", "opencode"]);
    expect(seen("Name With Spaces")).toEqual(["antigravity", "codex", "opencode"]);
    expect(seen("adeep")).toEqual(["codex", "opencode"]);
    // Недопустимое имя — предупреждение (агенты его видят), не ошибка
    const bad = r.skills.find((s) => s.name === "bad_name")!.copies[0];
    expect(bad.issues).toEqual([]);
    expect(bad.warnings.join("\n")).toContain("недопустимое имя «bad_name»");
    // Читатели-списки (без правил адаптера): как до 12r — первый уровень и только допустимое имя
    const old = scanTeamSkills(app, READERS0);
    expect(old.skills.find((s) => s.name === "bad_name")!.seenBy).toEqual([]);
    expect(old.skills.find((s) => s.name === "adeep")!.seenBy).toEqual([]);
  });

  test("командный skill с подчёркиванием в .agents/skills (heroes: 7-offer_generation): Codex и Antigravity видят сам — копий импорта нет; Claude не видит — импорт", () => {
    const f = world(["claude", "codex", "antigravity"], { imports: true });
    put(`${f.app}/.agents/skills/7-offer_generation/SKILL.md`, md("offer_generation", "Generate offers"));
    git(f.app, "add", ".");
    f.commit();
    const r = f.sync();
    expect(has(f.app, ".codex/skills/offer-generation"), said(r)).toBe(false);
    expect(has(f.app, ".agents/plugins/miksy/skills/offer-generation")).toBe(false);
    expect(has(f.app, ".claude/skills/offer-generation")).toBe(true);
  }, 120000);
});

describe("12r п. 3: уборка прежних копий импорта", () => {
  test("командный skill переехал туда, где агент его видит сам, — копия импорта уходит со справкой", () => {
    const f = world(["codex"], { imports: true });
    put(`${f.app}/.claude/skills/foo/SKILL.md`, md("foo"));
    git(f.app, "add", ".");
    f.commit();
    f.sync();
    expect(has(f.app, ".agents/skills/foo")).toBe(true);
    mkdirSync(`${f.app}/.agents/skills/grp`, { recursive: true });
    git(f.app, "mv", ".claude/skills/foo", ".agents/skills/grp/foo");
    f.commit();
    const r = f.sync();
    expect(r.out, said(r)).toContain("справка: skill foo: Codex находит командный skill foo в .agents/skills/grp/foo сам — копию из .agents/skills/foo убираю");
    expect(has(f.app, ".agents/skills/foo")).toBe(false);
    expect(has(f.app, ".agents/skills/grp/foo")).toBe(true);
    const again = f.sync();
    expect(again.out, said(again)).not.toContain("убираю");
  }, 120000);
});

describe("12r п. 2: копия, которую агент уже видит, ему не кладётся", () => {
  test("ссылка команды .claude/skills → .agents/skills: Codex и Antigravity без своей копии; порядок агентов не важен; повтор — без изменений", () => {
    for (const order of [["claude", "codex", "antigravity", "opencode"], ["opencode", "antigravity", "codex", "claude"]]) {
      const f = world(order, { team: true });
      teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
      f.commit();
      const r = f.sync();
      expect(has(f.app, ".agents/skills/sk"), said(r)).toBe(true);
      expect(has(f.app, ".codex/skills/sk")).toBe(false);
      expect(has(f.app, ".agents/plugins/miksy/skills/sk")).toBe(false);
      expect(has(f.app, ".opencode/skills/sk")).toBe(false);
      // Своих копий не было — убирать нечего, справки нет
      expect(r.out).not.toContain("свою копию из");
      const again = f.sync();
      expect(again.out, said(again)).not.toMatch(/записать|удалить/);
    }
  }, 240000);

  test("без ссылки: Claude — .claude/skills, Codex — .agents/skills; opencode и Antigravity видят их — без своих копий", () => {
    const f = world(["opencode", "antigravity", "claude", "codex"]);
    f.commit();
    const r = f.sync();
    expect(has(f.app, ".claude/skills/sk"), said(r)).toBe(true);
    expect(has(f.app, ".agents/skills/sk")).toBe(true);
    expect(has(f.app, ".opencode/skills/sk")).toBe(false);
    expect(has(f.app, ".agents/plugins/miksy/skills/sk")).toBe(false);
  }, 120000);

  test("общая папка занята командой: Codex — в .codex/skills, Antigravity его там не видит — своя копия в плагине", () => {
    const f = world(["claude", "codex", "antigravity"], { team: true });
    f.commit();
    const r = f.sync();
    expect(has(f.app, ".codex/skills/sk"), said(r)).toBe(true);
    expect(has(f.app, ".agents/plugins/miksy/skills/sk")).toBe(true);
    expect(has(f.app, ".claude/skills/sk")).toBe(true);
  }, 120000);

  test("уборка: прежняя копия Codex уходит со справкой, когда Claude кладёт skill в общую папку; добавили и убрали агента — без лишних записей и удалений", () => {
    const f = world(["codex"], { team: true });
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    f.commit();
    f.sync();
    expect(has(f.app, ".codex/skills/sk")).toBe(true);
    f.setAgents(["codex", "claude"]);
    const dry = f.run(["sync", f.app, "--dry-run"]);
    expect(dry.out, said(dry)).toContain("справка: skill sk: Codex видит копию в .agents/skills/sk (её кладёт Claude) — свою копию из .codex/skills/sk убираю");
    const r = f.sync();
    expect(r.out, said(r)).toContain("свою копию из .codex/skills/sk убираю");
    expect(has(f.app, ".codex/skills/sk")).toBe(false);
    expect(existsSync(`${f.app}/.codex/skills/sk/ref.md`)).toBe(false);
    expect(has(f.app, ".agents/skills/sk")).toBe(true);
    const again = f.sync();
    expect(again.out, said(again)).not.toMatch(/записать|удалить|убираю/);
    // Добавили opencode и Antigravity — они видят копию Claude; копии Claude и Codex не двигаются
    f.setAgents(["codex", "claude", "opencode", "antigravity"]);
    const more = f.sync();
    expect(more.out, said(more)).not.toContain("удалить");
    expect(has(f.app, ".opencode/skills/sk")).toBe(false);
    // Убрали opencode — ничего не меняется
    f.setAgents(["codex", "claude", "antigravity"]);
    const less = f.sync();
    expect(less.out, said(less)).not.toMatch(/записать|удалить/);
  }, 240000);

  test("отключение агента: Claude не в agents, его копия на месте — Codex её видит; clean --agent claude — Codex снова получает свою со справкой", () => {
    const f = world(["claude", "codex"], { team: true });
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    f.commit();
    f.sync();
    expect(has(f.app, ".codex/skills/sk")).toBe(false);
    expect(manifest(f.config).targets[Object.keys(manifest(f.config).targets).find((k: string) => k.startsWith("codex|") && k.includes("Acme"))!].skillsSeen).toEqual({ sk: ".agents/skills/sk" });
    const c = f.run(["clean", f.app, "--agent", "claude"]);
    expectCode(c, 0);
    expect(has(f.app, ".agents/skills/sk")).toBe(false);
    f.setAgents(["codex"]);
    const r = f.sync();
    expect(r.out, said(r)).toContain("справка: skill sk: копии в .agents/skills/sk, которую Codex видел вместо своей, больше нет или она изменилась — кладу свою в .codex/skills/sk");
    expect(has(f.app, ".codex/skills/sk")).toBe(true);
    const again = f.sync();
    expect(again.out, said(again)).not.toContain("кладу свою");
  }, 240000);

  test("--agent codex: копия Claude по учёту на месте — Codex своей не кладёт; skill убран из слоя — уходит у всех, справок нет", () => {
    const f = world(["claude", "codex"], { team: true });
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    f.commit();
    f.sync();
    const one = f.sync("--agent", "codex");
    expect(one.out, said(one)).not.toMatch(/записать|удалить/);
    rmSync(`${f.config}/layers/tree/Archive/skills/sk`, { recursive: true });
    const r = f.sync();
    expect(has(f.app, ".agents/skills/sk"), said(r)).toBe(false);
    expect(has(f.app, ".codex/skills/sk")).toBe(false);
    expect(r.out).not.toContain("кладу свою");
    expect(JSON.stringify(manifest(f.config))).not.toContain("skillsSeen");
  }, 240000);

  test("такая же копия вне учёта (другая машина): opencode своей не кладёт; изменили или удалили её — кладёт свою со справкой", () => {
    const f = world(["opencode"]);
    f.commit();
    put(`${f.app}/.claude/skills/sk/SKILL.md`, SKILL.replace(/\n/g, "\r\n"));
    put(`${f.app}/.claude/skills/sk/ref.md`, "ref\n");
    const r = f.sync();
    expect(has(f.app, ".opencode/skills/sk"), said(r)).toBe(false);
    put(`${f.app}/.claude/skills/sk/ref.md`, "changed\n");
    const changed = f.sync();
    expect(changed.out, said(changed)).toContain("справка: skill sk: копии в .claude/skills/sk, которую opencode видел вместо своей, больше нет или она изменилась — кладу свою в .opencode/skills/sk");
    expect(has(f.app, ".opencode/skills/sk")).toBe(true);
    // Копия снова та же — своя теперь записана (новая уступает уже записанной не сразу: она в учёте), без метаний
    put(`${f.app}/.claude/skills/sk/ref.md`, "ref\n");
    const back = f.sync();
    expect(back.out, said(back)).toContain("свою копию из .opencode/skills/sk убираю");
    rmSync(`${f.app}/.claude/skills/sk`, { recursive: true });
    const gone = f.sync();
    expect(gone.out, said(gone)).toContain("больше нет или она изменилась — кладу свою в .opencode/skills/sk");
    expect(has(f.app, ".opencode/skills/sk")).toBe(true);
  }, 240000);

  test("ссылка-заглушка (core.symlinks=false): Claude через неё ничего не видит — справка 12q, а не тихий пропуск; Codex кладёт свою", () => {
    const f = world(["claude", "codex"], { team: true });
    teamLink(f.app, ".claude/skills", "../.agents/skills", "stub");
    f.commit();
    git(f.app, "config", "core.symlinks", "false");
    const r = f.sync();
    expect(r.out, said(r)).toContain("ссылка .claude/skills из git выгружена файлом с путём (../.agents/skills)");
    expect(r.out).toContain("Skills слоя туда не кладу");
    expect(has(f.app, ".codex/skills/sk")).toBe(true);
    expect(has(f.app, ".agents/skills/sk")).toBe(false);
  }, 120000);

  test("clean: убирает копию Claude в общей папке и отметки учёта; командные файлы на месте", () => {
    const f = world(["claude", "codex"], { team: true });
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    f.commit();
    f.sync();
    const c = f.run(["clean", f.app]);
    expectCode(c, 0);
    expect(has(f.app, ".agents/skills/sk"), said(c)).toBe(false);
    expect(has(f.app, ".agents/skills/team-one")).toBe(true);
    expect(JSON.stringify(manifest(f.config))).not.toContain("skillsSeen");
  }, 120000);
});

describe("12r п. 4: miksy skill off / on", () => {
  test("skill слоя: off создаёт слой проекта с exclude, sync убирает; on — файл слоя удаляется, skill возвращается", () => {
    const f = world(["claude"]);
    f.commit();
    f.sync();
    expect(has(f.app, ".claude/skills/sk")).toBe(true);
    const layer = `${f.config}/layers/tree/Archive/Acme/app/layer.yaml`;
    const dry = f.run(["skill", "off", "sk", f.app, "--dry-run"]);
    expectCode(dry, 0);
    expect(dry.out, said(dry)).toContain("создать с exclude: [skill.sk]");
    expect(existsSync(layer)).toBe(false);
    const off = f.run(["skill", "off", "sk", f.app]);
    expectCode(off, 0);
    expect(off.out, said(off)).toContain("✓ записано");
    expect(off.out).toContain(`Дальше: miksy sync`);
    expect(read(layer)).toBe("exclude:\n  - skill.sk\n");
    expect(f.run(["skill", "off", "sk", f.app]).out).toContain("уже отключён");
    f.sync();
    expect(has(f.app, ".claude/skills/sk")).toBe(false);
    const on = f.run(["skill", "on", "sk", f.app]);
    expectCode(on, 0);
    expect(on.out, said(on)).toContain("удалить (в нём ничего не останется)");
    expect(existsSync(layer)).toBe(false);
    expect(existsSync(`${f.config}/layers/tree/Archive/Acme`)).toBe(false);
    f.sync();
    expect(has(f.app, ".claude/skills/sk")).toBe(true);
  }, 180000);

  test("есть слой проекта: строка дописывается, остальное как было; ошибки — skill в самом слое, нет такого, отключён выше", () => {
    const f = world(["claude"]);
    f.commit();
    const layer = `${f.config}/layers/tree/Archive/Acme/app/layer.yaml`;
    put(layer, "# мой слой\nimport_skills: auto\n");
    put(`${f.config}/layers/tree/Archive/Acme/app/skills/local-one/SKILL.md`, md("local-one"));
    expectCode(f.run(["skill", "off", "sk", f.app]), 0);
    expect(read(layer)).toBe("# мой слой\nimport_skills: auto\nexclude:\n  - skill.sk\n");
    const own = f.run(["skill", "off", "local-one", f.app]);
    expectCode(own, 1);
    expect(own.err + own.out).toContain("лежит в слое самого проекта");
    const none = f.run(["skill", "off", "nope", f.app]);
    expectCode(none, 1);
    expect(none.err + none.out).toContain("skill nope проекту Archive/Acme/app не приходит");
    expectCode(f.run(["skill", "on", "sk", f.app]), 0);
    expect(read(layer)).toBe("# мой слой\nimport_skills: auto\n");
    put(`${f.config}/layers/tree/Archive/layer.yaml`, "exclude: [skill.sk]\n");
    const above = f.run(["skill", "on", "sk", f.app]);
    expectCode(above, 1);
    expect(above.err + above.out).toContain("отключён не в проекте, а слоем Archive");
  }, 120000);

  test("командный skill (импорт): off отключает импорт копии — и по имени копии, и по имени в репо", () => {
    const f = world(["claude"], { imports: true });
    put(`${f.app}/.agents/skills/team_two/SKILL.md`, md("team_two"));
    git(f.app, "add", ".");
    f.commit();
    f.sync();
    expect(has(f.app, ".claude/skills/team-two")).toBe(true);
    const off = f.run(["skill", "off", "team-two", f.app]);
    expectCode(off, 0);
    expect(read(`${f.config}/layers/tree/Archive/Acme/app/layer.yaml`)).toBe("exclude:\n  - skill.team_two\n");
    f.sync();
    expect(has(f.app, ".claude/skills/team-two"), said(off)).toBe(false);
    expectCode(f.run(["skill", "on", "team_two", f.app]), 0);
    f.sync();
    expect(has(f.app, ".claude/skills/team-two")).toBe(true);
  }, 180000);
});
