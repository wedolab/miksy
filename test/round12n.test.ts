// Круг 12n: строки блока miksy в .git/info/exclude — по файлам, а не по каталогам skills и плагина. Файл пользователя в
// каталоге skill git видит; после «забыть» точная строка своего блока — улика «файл miksy» (как шапка); блок прежней
// версии (строки каталогов) переписывается тихо; экранирование имён. Только временные каталоги и настоящий git
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliFixture, expectCode, gitInit, put, said } from "./helpers";
import { read, yamlRoots } from "./rootshelp";
import { coveredBy, exactLine, excludeLine, lineRel } from "../src/excludeblocks";

const win = process.platform === "win32";
const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const status = (dir: string) => Bun.spawnSync(["git", "-C", dir, "status", "--porcelain", "--untracked-files=all"], { env: genv() }).stdout.toString();
const gitc = (dir: string, ...args: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { env: genv() });
const exclude = (dir: string) => read(`${dir}/.git/info/exclude`);
const SKILL = "---\nname: sk\ndescription: d\n---\nbody\n";

// Проект в корне archive (его можно «отключить» и «забыть»), агент claude, skill sk проекта
function world(agents = ["claude"]) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  const archive = `${f.dir}/archive`, app = `${archive}/Acme/app`;
  mkdirSync(app, { recursive: true });
  gitInit(app);
  put(`${f.config}/local/machine.yaml`, `${yamlRoots([f.ws, { path: archive, tree: "Archive" }])}agents: [${agents.join(", ")}]\n`);
  put(`${f.config}/layers/tree/Archive/skills/sk/SKILL.md`, SKILL);
  put(`${f.config}/layers/tree/Archive/skills/sk/ref.md`, "ref\n");
  put(`${f.config}/layers/tree/Archive/instructions/00.md`, "# archive\n");
  const forget = () => {
    renameSync(archive, `${archive}-disk`); mkdirSync(archive);
    expectCode(f.run(["clean", app, "--forget"]), 0);
    rmSync(archive, { recursive: true }); renameSync(`${archive}-disk`, archive);
  };
  return { ...f, archive, app, forget, sk: `${app}/.claude/skills/sk` };
}

describe("12n: строки по файлам", () => {
  test("блок — строка на файл skill; свой файл пользователя в каталоге skill git видит, файлы miksy — нет", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    const ex = exclude(f.app);
    expect(ex).toContain("/.claude/skills/sk/SKILL.md\n");
    expect(ex).toContain("/.claude/skills/sk/ref.md\n");
    expect(ex).not.toContain("/.claude/skills/sk/\n");
    put(`${f.sk}/notes.md`, "мои заметки\n");
    const st = status(f.app);
    expect(st).toContain(".claude/skills/sk/notes.md");
    expect(st).not.toContain("SKILL.md");
    expect(st).not.toContain("ref.md");
    // sync файл пользователя не трогает и строки ему не даёт
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(read(`${f.sk}/notes.md`)).toBe("мои заметки\n");
    expect(exclude(f.app)).not.toContain("notes.md");
  }, 120000);

  test("переход: блок прежней версии (строка каталога) переписывается тихо; doctor — без «Устарело»", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    // Как записала бы 0.10.0: строка каталога вместо строк файлов — в exclude и в учёте
    const path = `${f.app}/.git/info/exclude`;
    writeFileSync(path, read(path).replace("/.claude/skills/sk/SKILL.md\n/.claude/skills/sk/ref.md\n", "/.claude/skills/sk/\n"));
    const ledgerPath = `${f.config}/local/state/manifest.json`;
    const led = JSON.parse(read(ledgerPath));
    for (const st of Object.values<any>(led.targets)) for (const k of Object.keys(st.exclude ?? {}))
      st.exclude[k] = [...new Set(st.exclude[k].map((l: string) => (l.startsWith("/.claude/skills/sk/") ? "/.claude/skills/sk/" : l)))].sort();
    writeFileSync(ledgerPath, JSON.stringify(led));
    expect(exclude(f.app)).toContain("/.claude/skills/sk/\n");
    const d = f.run(["doctor"]);
    expect(d.out, said(d)).not.toContain("Устарело");
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).not.toContain(".git/info/exclude");
    expect(exclude(f.app)).toContain("/.claude/skills/sk/SKILL.md\n");
    expect(exclude(f.app)).not.toContain("/.claude/skills/sk/\n");
    expect(status(f.app)).toBe("");
  }, 120000);
});

describe("12n: после «забыть» — точная строка своего блока", () => {
  test("skill изменён — конфликт «файл miksy … отличается», --force перезаписывает (без оригинала)", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    f.forget();
    put(`${f.config}/layers/tree/Archive/skills/sk/SKILL.md`, SKILL.replace("body", "body v2"));
    const r = f.run(["sync", f.app]);
    expectCode(r, 3);
    expect(r.out, said(r)).toContain("SKILL.md: файл miksy, которого нет в учёте, отличается от того, что miksy записал бы сейчас");
    expect(r.out).not.toContain("создан не miksy");
    const forced = f.run(["sync", f.app, "--force"]);
    expectCode(forced, 0);
    expect(read(`${f.sk}/SKILL.md`)).toContain("body v2");
    // Оригинала нет: clean убирает файл, а не возвращает прежний
    const c = f.run(["clean", f.app]);
    expectCode(c, 0);
    expect(existsSync(`${f.sk}/SKILL.md`), said(forced, c)).toBe(false);
    expect(status(f.app)).toBe("");
  }, 120000);

  test("skill убран из слоёв — sync убирает его файлы с бэкапом (и изменённые вручную), каталог тоже; git пуст", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    f.forget();
    writeFileSync(`${f.sk}/ref.md`, "правил вручную\n");
    rmSync(`${f.config}/layers/tree/Archive/skills`, { recursive: true });
    const r = f.run(["sync", f.app]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("ref.md (файл miksy, которого не было в учёте, — больше не нужен)");
    expect(r.out).toMatch(/Бэкапы этого запуска: \S+/);
    expect(existsSync(f.sk)).toBe(false);
    expect(exclude(f.app)).not.toContain("/.claude/skills/sk/");
    expect(status(f.app)).toBe("");
  }, 120000);

  test("файл под строкой, но отслеживается git / ссылка / во вложенном репо — не трогается", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    f.forget();
    // отслеживается git
    gitc(f.app, "add", "-f", ".claude/skills/sk/ref.md");
    gitc(f.app, "commit", "-qm", "t");
    // ссылка
    rmSync(`${f.sk}/SKILL.md`);
    put(`${f.dir}/target.md`, "target\n");
    let linked = true;
    try { symlinkSync(`${f.dir}/target.md`, `${f.sk}/SKILL.md`); } catch { linked = false; }
    rmSync(`${f.config}/layers/tree/Archive/skills`, { recursive: true });
    const r = f.run(["sync", f.app]);
    expect(r.out, said(r)).not.toContain("больше не нужен");
    expect(read(`${f.sk}/ref.md`)).toBe("ref\n");
    if (linked) expect(read(`${f.sk}/SKILL.md`)).toBe("target\n");
  }, 120000);

  test("вложенный репо: файл под строкой внутри вложенного git — не трогается", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    f.forget();
    gitInit(f.sk);
    rmSync(`${f.config}/layers/tree/Archive/skills`, { recursive: true });
    const r = f.run(["sync", f.app]);
    expect(r.out, said(r)).not.toContain("больше не нужен");
    expect(read(`${f.sk}/SKILL.md`)).toBe(SKILL);
  }, 120000);

  test("без «забыть» (учёта нет, отметки нет — файл другой машины в общей папке) — не трогается", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    // Учёт цели стёрт без «забыть»: отметки «проект забыт» нет
    const ledgerPath = `${f.config}/local/state/manifest.json`;
    const led = JSON.parse(read(ledgerPath));
    for (const k of Object.keys(led.targets)) if (k.endsWith("/Acme/app")) delete led.targets[k];
    writeFileSync(ledgerPath, JSON.stringify(led));
    rmSync(`${f.config}/layers/tree/Archive/skills`, { recursive: true });
    const r = f.run(["sync", f.app]);
    expect(r.out, said(r)).not.toContain("больше не нужен");
    expect(read(`${f.sk}/SKILL.md`)).toBe(SKILL);
  }, 120000);
});

// Настоящий движок 0.10.0 — клон этого репо по тегу во временный каталог (тега нет — пропуск, как в downgrade10q)
const ENGINE = join(import.meta.dir, "..");
const hasTag = Bun.spawnSync(["git", "-C", ENGINE, "rev-parse", "-q", "--verify", "refs/tags/v0.10.0"], { env: genv() }).exitCode === 0;
describe("12n: откат на 0.10.0", () => {
  test.skipIf(!hasTag)("0.10.0 на блоке со строками файлов — без конфликтов, пишет строку каталога; новая версия — тихо обратно", () => {
    const f = world();
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    expect(exclude(f.app)).toContain("/.claude/skills/sk/SKILL.md\n");
    const old = `${f.dir}/engine-0.10.0`;
    expect(Bun.spawnSync(["git", "clone", "-q", "--branch", "v0.10.0", ENGINE, old], { env: genv() }).exitCode).toBe(0);
    const r = Bun.spawnSync([process.execPath, `${old}/src/cli.ts`, "sync", f.app], { cwd: f.dir, stdout: "pipe", stderr: "pipe",
      env: { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home } });
    const out = r.stdout.toString() + r.stderr.toString();
    expect(r.exitCode, out).toBe(0);
    expect(out).not.toContain("КОНФЛИКТ");
    expect(exclude(f.app)).toContain("/.claude/skills/sk/\n");
    expect(status(f.app)).toBe("");
    const back = f.run(["sync", f.app]);
    expectCode(back, 0);
    expect(back.out, said(back)).not.toContain(".git/info/exclude");
    expect(exclude(f.app)).toContain("/.claude/skills/sk/SKILL.md\n");
  }, 180000);
});

describe("12n: экранирование имён", () => {
  test("строка и обратно; покрытие точной строкой и строкой каталога прежней версии", () => {
    for (const rel of [".claude/skills/sk/a b.md", ".claude/skills/sk/#h.md", ".claude/skills/sk/!b.md", ".claude/skills/sk/[x].md", ".claude/skills/sk/s*t.md", ".claude/skills/sk/q?.md", ".claude/skills/sk/tr ", ".claude/skills/sk/b\\s.md"]) {
      const l = excludeLine(rel);
      expect(lineRel(l)).toBe(rel);
      expect(exactLine([l], rel)).toBe(true);
    }
    expect(excludeLine(".claude/skills/sk/#h.md")).toBe("/.claude/skills/sk/#h.md");
    expect(excludeLine("#h.md")).toBe("/\\#h.md");
    expect(excludeLine("a/[x]*.md")).toBe("/a/\\[x\\]*.md".replace("\\]", "]").replace("*", "\\*"));
    expect(excludeLine("a/tr  ")).toBe("/a/tr\\ \\ ");
    expect(coveredBy(["/.claude/skills/sk/"], ".claude/skills/sk/SKILL.md")).toBe(true);
    expect(coveredBy(["/.claude/skills/sk/SKILL.md"], ".claude/skills/sk/ref.md")).toBe(false);
  });

  test("настоящий git: файлы skill с особыми именами скрыты, свой файл рядом виден", () => {
    const f = world();
    const names = ["a b.md", "!b.md", "[x].md", ...(win ? [] : ["s*t.md", "q?.md", "tr ", "b\\s.md", "#h.md"])];
    for (const n of names) put(`${f.config}/layers/tree/Archive/skills/sk/${n}`, `${n}\n`);
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    for (const n of names) expect(read(`${f.sk}/${n}`)).toBe(`${n}\n`);
    put(`${f.sk}/mine.md`, "моё\n");
    expect(status(f.app).trim()).toBe("?? .claude/skills/sk/mine.md");
  }, 120000);

  test.skipIf(process.platform !== "darwin")("macOS: имя в NFD — строка в NFC, git его скрывает", () => {
    const f = world();
    const nfd = "ü.md";
    put(`${f.config}/layers/tree/Archive/skills/sk/${nfd}`, "x\n");
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    expect(exclude(f.app)).toContain(`/.claude/skills/sk/${nfd.normalize("NFC")}\n`);
    expect(status(f.app)).toBe("");
  }, 120000);
});
