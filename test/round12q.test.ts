// Круг 12q: папка skills агента — ссылка команды (симлинк из git на общую папку репо). Цель внутри репо — skills слоя
// пишутся в неё (exclude — по настоящему пути); у команды то же имя или то же содержимое — не кладём; копии командных
// skills через ссылку не кладём; ссылка наружу, в другое репо, битая, заглушка-файл — справка, не конфликт. Подсказка
// о похожих skills команды. Только временные каталоги и настоящий git; ссылки в индексе — через update-index (на любой ОС)
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cliFixture, expectCode, gitInit, put, said } from "./helpers";
import { read, yamlRoots } from "./rootshelp";
import { linkSys, stubAdvice } from "../src/teamlink";
import { candidates, hintText, hintWords, newHints } from "../src/skillhints";

const win = process.platform === "win32";
const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
const status = (dir: string) => git(dir, "status", "--porcelain", "--untracked-files=all");
// Junction git видит каталогом (не ссылкой): строки о самой ссылке .claude/skills — от git, не от miksy
const agentsStatus = (dir: string) => status(dir).split("\n").filter((l) => l.includes(".agents/")).join("\n");
const exclude = (dir: string) => (existsSync(`${dir}/.git/info/exclude`) ? read(`${dir}/.git/info/exclude`) : "");
const SKILL = "---\nname: sk\ndescription: Deploy the static site to the staging server over rsync\n---\nbody\n";

// Ссылка rel → to в индексе репо (режим 120000) и на диске: symlink, junction (Windows), stub (файл с путём), none
function teamLink(app: string, rel: string, to: string, disk: "symlink" | "junction" | "stub" | "none") {
  const tmp = join(app, ".git", "linkblob");
  writeFileSync(tmp, to);
  const sha = git(app, "hash-object", "-w", tmp).trim();
  git(app, "update-index", "--add", "--cacheinfo", `120000,${sha},${rel}`);
  const abs = join(app, rel);
  mkdirSync(dirname(abs), { recursive: true });
  if (disk === "symlink") symlinkSync(to, abs, "dir");
  else if (disk === "junction") symlinkSync(resolve(dirname(abs), to), abs, "junction");
  else if (disk === "stub") writeFileSync(abs, to);
}

// Проект Acme/app в корне archive, агент claude; командная папка .agents/skills с командным skill team-one
function world(o: { agents?: string[]; layer?: string; imports?: boolean } = {}) {
  const agents = o.agents ?? ["claude"];
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  const archive = `${f.dir}/archive`, app = `${archive}/Acme/app`;
  mkdirSync(app, { recursive: true });
  gitInit(app);
  git(app, "config", "core.symlinks", "true");
  put(`${f.config}/local/machine.yaml`, `${yamlRoots([f.ws, { path: archive, tree: "Archive" }])}agents: [${agents.join(", ")}]\n`);
  put(`${f.config}/layers/tree/Archive/skills/sk/SKILL.md`, o.layer ?? SKILL);
  put(`${f.config}/layers/tree/Archive/skills/sk/ref.md`, "ref\n");
  if (o.imports) put(`${f.config}/layers/tree/Archive/layer.yaml`, "import_skills: auto\n");
  put(`${app}/.agents/skills/team-one/SKILL.md`, "---\nname: team-one\ndescription: Team helper for reviews\n---\nteam\n");
  put(`${app}/README.md`, "app\n");
  git(app, "add", ".");
  const commit = () => git(app, "commit", "-q", "-m", "c");
  return { ...f, archive, app, commit };
}

describe("12q п. 1: доставка через ссылку команды", () => {
  const kinds: ("symlink" | "junction")[] = win ? ["symlink", "junction"] : ["symlink"];
  for (const kind of kinds)
    test(`${kind}: skill слоя — в папку цели; exclude по настоящему пути; повтор — без изменений; убран из слоя и clean — свои файлы уходят, командные остаются`, () => {
      const f = world();
      teamLink(f.app, ".claude/skills", "../.agents/skills", kind);
      f.commit();
      const r = f.run(["sync", f.app]);
      expectCode(r, 0);
      expect(r.out, said(r)).not.toContain("КОНФЛИКТ");
      expect(r.out).toContain("справка: Claude читает skills из папки команды .agents/skills (ссылка .claude/skills в git) — skill sk кладу туда");
      expect(read(`${f.app}/.agents/skills/sk/SKILL.md`)).toBe(SKILL);
      expect(read(`${f.app}/.agents/skills/sk/ref.md`)).toBe("ref\n");
      const ex = exclude(f.app);
      expect(ex).toContain("/.agents/skills/sk/SKILL.md\n");
      expect(ex).toContain("/.agents/skills/sk/ref.md\n");
      expect(ex).not.toContain("/.agents/skills/\n");
      // Командное git видит как раньше; свои файлы скрыты
      expect(agentsStatus(f.app)).toBe("");
      put(`${f.app}/.agents/skills/team-two/SKILL.md`, "x\n");
      expect(status(f.app)).toContain(".agents/skills/team-two/SKILL.md");
      // Повтор — ничего нового, без справки о записи
      const again = f.run(["sync", f.app]);
      expectCode(again, 0);
      expect(again.out, said(again)).toContain("изменений нет");
      expect(again.out).not.toContain("кладу туда");
      // Убран из слоя — свои файлы удалены, командные на месте
      rmSync(`${f.config}/layers/tree/Archive/skills/sk`, { recursive: true });
      const gone = f.run(["sync", f.app]);
      expectCode(gone, 0);
      expect(existsSync(`${f.app}/.agents/skills/sk/SKILL.md`), said(gone)).toBe(false);
      expect(read(`${f.app}/.agents/skills/team-one/SKILL.md`)).toContain("team");
      expect(exclude(f.app)).not.toContain("/.agents/skills/sk/");
      // Вернули — clean снимает так же
      put(`${f.config}/layers/tree/Archive/skills/sk/SKILL.md`, SKILL);
      put(`${f.config}/layers/tree/Archive/skills/sk/ref.md`, "ref\n");
      expectCode(f.run(["sync", f.app]), 0);
      expect(existsSync(`${f.app}/.agents/skills/sk/SKILL.md`)).toBe(true);
      const c = f.run(["clean", f.app]);
      expectCode(c, 0);
      expect(existsSync(`${f.app}/.agents/skills/sk/SKILL.md`), said(c)).toBe(false);
      expect(read(`${f.app}/.agents/skills/team-one/SKILL.md`)).toContain("team");
      expect(status(f.app)).toContain("team-two");
      expect(agentsStatus(f.app)).not.toContain("team-one");
    }, 180000);

  test("Codex: .codex/skills → ../.agents (командная .agents/skills не задета)", () => {
    const f = world({ agents: ["codex"] });
    teamLink(f.app, ".codex/skills", "../.agents", "symlink");
    f.commit();
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).not.toContain("КОНФЛИКТ");
    expect(read(`${f.app}/.agents/sk/SKILL.md`)).toBe(SKILL);
    expect(existsSync(`${f.app}/.agents/skills/sk`)).toBe(false);
    expect(exclude(f.app)).toContain("/.agents/sk/SKILL.md\n");
    expect(status(f.app)).toBe("");
  }, 120000);
});

describe("12q пп. 2–3: у команды то же имя или то же содержимое", () => {
  test("то же имя (в git) — не кладём, файлы команды не трогаем; справка, код 0", () => {
    const f = world();
    put(`${f.app}/.agents/skills/sk/SKILL.md`, "---\nname: sk\ndescription: team version\n---\nteam sk\n");
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    git(f.app, "add", ".");
    f.commit();
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("справка: у команды уже есть skill sk в .agents/skills (ссылка .claude/skills в git) — ваш sk из слоя туда не кладу");
    expect(read(`${f.app}/.agents/skills/sk/SKILL.md`)).toContain("team sk");
    expect(existsSync(`${f.app}/.agents/skills/sk/ref.md`)).toBe(false);
    expect(status(f.app)).toBe("");
    const d = f.run(["doctor"]);
    expect(d.out, said(d)).toContain("Skills и папки команды");
  }, 120000);

  test("то же имя, не в git (чужой каталог) — не кладём; пустой каталог-остаток — свободен и остаётся после удаления", () => {
    const f = world();
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    f.commit();
    put(`${f.app}/.agents/skills/sk/mine.md`, "user\n");
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("у команды уже есть skill sk");
    expect(existsSync(`${f.app}/.agents/skills/sk/SKILL.md`)).toBe(false);

    const g = world();
    teamLink(g.app, ".claude/skills", "../.agents/skills", "symlink");
    g.commit();
    mkdirSync(`${g.app}/.agents/skills/sk`, { recursive: true });
    const s = g.run(["sync", g.app]);
    expectCode(s, 0);
    expect(read(`${g.app}/.agents/skills/sk/SKILL.md`), said(s)).toBe(SKILL);
  }, 120000);

  test("то же содержимое под другим именем (name, переводы строк) — не кладём", () => {
    const f = world();
    put(`${f.app}/.agents/skills/deploy_site/SKILL.md`, SKILL.replace("name: sk", "name: deploy-site").replaceAll("\n", "\r\n"));
    put(`${f.app}/.agents/skills/deploy_site/ref.md`, "ref\n");
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    git(f.app, "add", ".");
    f.commit();
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("справка: skill sk из слоя совпадает со skill команды deploy_site в .agents/skills (ссылка .claude/skills в git)");
    expect(existsSync(`${f.app}/.agents/skills/sk`)).toBe(false);
  }, 120000);

  test("копии командных skills через ссылку не кладём (Claude видит папку команды сам)", () => {
    const f = world({ imports: true });
    // В нестандартном месте — без ссылки Claude получил бы копию
    put(`${f.app}/.agents/skills/old/deep/SKILL.md`, "---\nname: deep\ndescription: Old helper\n---\nold\n");
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    git(f.app, "add", ".");
    f.commit();
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("копии командных skills туда не кладу");
    expect(existsSync(`${f.app}/.agents/skills/deep`)).toBe(false);
    expect(read(`${f.app}/.agents/skills/sk/SKILL.md`)).toBe(SKILL);
  }, 120000);
});

describe("12q п. 4: ссылку не используем — справка, не конфликт", () => {
  test("наружу из проекта, в другое репо, битая — ничего не пишем, код 0", () => {
    const out = world();
    mkdirSync(`${out.archive}/outside`, { recursive: true });
    teamLink(out.app, ".claude/skills", "../../../outside", "symlink");
    out.commit();
    const a = out.run(["sync", out.app]);
    expectCode(a, 0);
    expect(a.out, said(a)).toContain("справка: Claude: ссылка .claude/skills из git ведёт за пределы проекта");
    expect(a.out).not.toContain("КОНФЛИКТ");
    expect(existsSync(`${out.archive}/outside/sk`)).toBe(false);

    const nested = world();
    mkdirSync(`${nested.app}/sub/skills`, { recursive: true });
    gitInit(`${nested.app}/sub`);
    teamLink(nested.app, ".claude/skills", "../sub/skills", "symlink");
    nested.commit();
    const b = nested.run(["sync", nested.app]);
    expectCode(b, 0);
    expect(b.out, said(b)).toContain("ведёт в другое git-репо");
    expect(existsSync(`${nested.app}/sub/skills/sk`)).toBe(false);

    const broken = world();
    teamLink(broken.app, ".claude/skills", "../.agents/nope", "symlink");
    broken.commit();
    const c = broken.run(["sync", broken.app]);
    expectCode(c, 0);
    expect(c.out, said(c)).toContain("ведёт в несуществующую папку ../.agents/nope");
    expect(existsSync(`${broken.app}/.agents/nope`)).toBe(false);
  }, 180000);

  test("заглушка-файл (core.symlinks=false в репо) — совет убрать локальную отметку и пересоздать ссылку", () => {
    const f = world();
    teamLink(f.app, ".claude/skills", "../.agents/skills", "stub");
    f.commit();
    git(f.app, "config", "core.symlinks", "false");
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("ссылка .claude/skills из git выгружена файлом с путём (../.agents/skills)");
    expect(r.out).toContain("git config --local --unset core.symlinks");
    expect(r.out).toContain("удалите файл .claude/skills и выполните в проекте git checkout -- .claude/skills");
    expect(r.out).not.toContain("КОНФЛИКТ");
    expect(read(`${f.app}/.claude/skills`)).toBe("../.agents/skills");
  }, 120000);

  test("совет к заглушке: называет ту причину, которую видно", () => {
    const was = { ...linkSys };
    try {
      linkSys.symlinksSetting = () => ({ scope: "local", value: "false" });
      linkSys.canSymlink = () => true;
      const a = stubAdvice("/x", ".claude/skills");
      expect(a).toContain("git config --local --unset core.symlinks");
      expect(a).not.toContain("режим разработчика");
      linkSys.symlinksSetting = () => null;
      linkSys.canSymlink = () => false;
      const b = stubAdvice("/x", ".claude/skills");
      expect(b).toContain("включите режим разработчика");
      expect(b).not.toContain("--unset");
      linkSys.symlinksSetting = () => ({ scope: "global", value: "false" });
      expect(stubAdvice("/x", "s")).toContain("git config --global core.symlinks true");
      linkSys.canSymlink = () => true;
      linkSys.symlinksSetting = () => ({ scope: "local", value: "true" });
      expect(stubAdvice("/x", "s")).toContain("проверьте, что git создаёт ссылки");
    } finally { Object.assign(linkSys, was); }
  });
});

describe("12q п. 5: похожие skills у команды", () => {
  test("сравнение слов: похожее — кандидат, непохожее и то же имя — нет", () => {
    const mine = { name: "vm-server-ssh-access", description: "Connect to a virtual machine over SSH: keys, fail2ban, security groups" };
    const team = [
      { name: "ssh-to-vm", description: "How to connect to the virtual machine via SSH, set up keys and fail2ban" },
      { name: "offer-generation", description: "Use when creating a new offer for a client" },
      { name: "vm-server-ssh-access", description: "Connect to a virtual machine over SSH" },
    ];
    expect(candidates(mine, team)).toEqual(["ssh-to-vm"]);
    expect(hintWords("Подключение к серверу по SSH")).toEqual(new Set(["подкл", "серве", "ssh"]));
  });

  test("строка — один раз на пару; новый кандидат — снова; dry-run не запоминает", () => {
    const f = cliFixture();
    mkdirSync(`${f.config}/local`, { recursive: true });
    const p = { project: "Acme/app", skill: "sk", team: ["a"] };
    expect(newHints(f.config, [p], false)).toHaveLength(1);
    expect(newHints(f.config, [p], true)).toHaveLength(1);
    expect(newHints(f.config, [p], true)).toHaveLength(0);
    expect(newHints(f.config, [{ ...p, team: ["a", "b"] }], true)).toHaveLength(1);
    expect(hintText([p])).toContain("miksy skill off <имя> <путь проекта>");
  });

  test("sync: skill слоя похож на командный, который видит агент — строка в конце; повтор — без неё", () => {
    const f = world();
    put(`${f.app}/.agents/skills/site-deploy/SKILL.md`, "---\nname: site-deploy\ndescription: Deploy the static site to staging server with rsync and check it\n---\nteam\n");
    teamLink(f.app, ".claude/skills", "../.agents/skills", "symlink");
    git(f.app, "add", ".");
    f.commit();
    const dry = f.run(["sync", f.app, "--dry-run"]);
    expect(dry.out, said(dry)).toContain("Похоже, у команды проекта уже есть skills, похожие на ваши");
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("ваш sk ≈ site-deploy");
    expect(JSON.parse(readFileSync(`${f.config}/local/state/skill-hints.json`, "utf8"))).toBeTruthy();
    const again = f.run(["sync", f.app]);
    expect(again.out, said(again)).not.toContain("Похоже");
  }, 120000);

  test("и для другого агента (Codex: командный skill в .agents/skills, который он читает сам)", () => {
    const f = world({ agents: ["codex"] });
    put(`${f.app}/.agents/skills/site-deploy/SKILL.md`, "---\nname: site-deploy\ndescription: Deploy the static site to staging server with rsync and check it\n---\nteam\n");
    git(f.app, "add", ".");
    f.commit();
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("ваш sk ≈ site-deploy");
  }, 120000);
});
