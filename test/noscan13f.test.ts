// Круг 13f: папки, куда поиск проектов не заходит (local/machine.yaml no_scan, miksy root skip). Только обход: проект
// из реестра агента и проект в учёте (miksy туда уже писал) внутри такой папки остаются проектами; бюджет глубоких папок
// на неё не тратится; путь — от основного корня, абсолютный или с ~; несуществующий — справка doctor
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { listProjects, noScanDirs, noScanIds, parseYaml, type WalkCut } from "../src/load";
import { cliFixture, expectCode, gitInit, put } from "./helpers";

const win = process.platform === "win32";
const chain = (n: number) => Array.from({ length: n }, (_, i) => `l${i + 1}`).join("/");
const scan = (noScan: string[], ws: string, home: string) => {
  const hide = noScanIds(noScanDirs({ noScan, workspace: ws, home }));
  return { hide, kept: [] as string[] };
};

describe("13f: no_scan — обход", () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env.MIKSY_CONFIG; });
  afterEach(() => { if (saved === undefined) delete process.env.MIKSY_CONFIG; else process.env.MIKSY_CONFIG = saved; });

  test("пропущенная папка не просматривается и бюджет на неё не тратится", () => {
    const f = cliFixture({ projects: ["Org/p1"] });
    process.env.MIKSY_CONFIG = f.config;
    for (let i = 0; i < 30; i++) mkdirSync(`${f.ws}/Data/${chain(7)}/x${i}`, { recursive: true });
    mkdirSync(`${f.ws}/Data/inner`, { recursive: true });
    gitInit(`${f.ws}/Data/inner`);
    const cuts: WalkCut[] = [];
    expect(listProjects(f.ws, [], undefined, (c) => cuts.push(c), 10).map((p) => p.rel)).toEqual(["Data/inner", "Org/p1"]);
    expect(cuts.length).toBe(1);
    const after: WalkCut[] = [];
    expect(listProjects(f.ws, [], undefined, (c) => after.push(c), 10, scan(["Data"], f.ws, f.home)).map((p) => p.rel)).toEqual(["Org/p1"]);
    expect(after).toEqual([]);
  });

  test("формы пути: от основного корня, абсолютный, с ~, через ссылку; регистр — как у файловой системы", () => {
    const f = cliFixture({ projects: ["Org/p1", "A/Data/x", "B/Data/y", "C/z", "D/Big/w"] });
    process.env.MIKSY_CONFIG = f.config;
    const rel = (s: string[], home = f.home) => listProjects(f.ws, [], undefined, undefined, undefined, scan(s, f.ws, home)).map((p) => p.rel);
    // Имя Data только на верхнем уровне: A/Data и B/Data — разные папки
    expect(rel(["A/Data"])).toEqual(["B/Data/y", "C/z", "D/Big/w", "Org/p1"]);
    expect(rel([`${f.ws}/B/Data`])).toEqual(["A/Data/x", "C/z", "D/Big/w", "Org/p1"]);
    // ~ — дом: workspace внутри «дома» песочницы
    expect(rel(["~/ws/C"], f.dir)).toEqual(["A/Data/x", "B/Data/y", "D/Big/w", "Org/p1"]);
    expect(noScanDirs({ noScan: ["~/ws/C"], workspace: f.ws, home: f.dir })[0].abs).toBe(`${f.ws}/C`);
    // Путь через ссылку — папка, на которую она ведёт
    symlinkSync(`${f.ws}/D/Big`, `${f.dir}/big-link`, win ? "junction" : "dir");
    expect(rel([`${f.dir}/big-link`])).toEqual(["A/Data/x", "B/Data/y", "C/z", "Org/p1"]);
    // Другой регистр: Windows и macOS — та же папка; Linux — другой путь (его нет)
    const cased = rel(["a/data"]);
    if (process.platform === "linux") expect(cased).toContain("A/Data/x");
    else expect(cased).toEqual(["B/Data/y", "C/z", "D/Big/w", "Org/p1"]);
    // Несуществующий — не ошибка, обход как без него
    expect(rel(["Нет/Такой"])).toEqual(["A/Data/x", "B/Data/y", "C/z", "D/Big/w", "Org/p1"]);
  });
});

describe("13f: no_scan — учёт, реестр, doctor, команда", () => {
  const yaml = (f: { config: string }) => readFileSync(`${f.config}/local/machine.yaml`, "utf8");

  test("проект из реестра агента и проект в учёте внутри папки остаются; новые там не находятся; clean --all и doctor не теряют", () => {
    const f = cliFixture({ projects: ["Org/p1", "Data/known", "Data/fresh"] });
    mkdirSync(`${f.ws}/Data/reg`, { recursive: true });
    put(`${f.home}/.claude.json`, JSON.stringify({ projects: { [`${f.ws}/Data/reg`]: {} } }));
    expectCode(f.run(["sync", `${f.ws}/Data/known`]), 0);
    put(`${f.config}/local/machine.yaml`, `${yaml(f)}no_scan: [Data]\n`);
    const p = f.run(["projects"]);
    expectCode(p, 0);
    expect(p.out).toContain("Data/known");
    expect(p.out).toContain("Data/reg");
    expect(p.out).not.toContain("Data/fresh");
    const s = f.run(["sync", "--all", "--dry-run"]);
    expectCode(s, 0);
    expect(s.out).toContain("Data/known");
    const c = f.run(["clean", "--all", "--dry-run"]);
    expect(c.out).not.toMatch(/не нашёл/);
    const d = f.run(["doctor"]);
    expect(d.out).not.toMatch(/Учёт ссылается на несуществующие каталоги/);
    expect(d.out).not.toMatch(/no_scan.*не найдены/);
  }, 120000);

  test("doctor: несуществующая папка no_scan — справка с командой", () => {
    const f = cliFixture();
    put(`${f.config}/local/machine.yaml`, `${yaml(f)}no_scan: [Archive, ~/gone]\n`);
    const d = f.run(["doctor"]);
    expect(d.out).toMatch(/Справочно:[\s\S]*Папки из no_scan \(local\/machine\.yaml\) не найдены \(2\)[^\n]*miksy root skip <путь> --remove/);
    expect(d.out).toContain(`  Archive (${f.ws}/Archive)`);
    expect(d.out).toContain(`  ~/gone (${f.home}/gone)`);
  }, 60000);

  test("miksy root skip: запись от основного корня, повтор, --dry-run, список, --remove", () => {
    const f = cliFixture({ projects: ["Org/p1", "Data/inner"] });
    mkdirSync(`${f.ws}/Data/more`, { recursive: true });
    const dry = f.run(["root", "skip", "Data", "--dry-run"], { cwd: f.ws });
    expectCode(dry, 0);
    expect(dry.out).toContain("--dry-run: ничего не записано");
    expect(yaml(f)).not.toContain("no_scan");
    const r = f.run(["root", "skip", "Data"], { cwd: f.ws });
    expectCode(r, 0);
    expect(r.out).toContain(`Поиск проектов не будет заходить в ${f.ws}/Data (local/machine.yaml, no_scan: Data)`);
    expect(r.out).toMatch(/Внутри найдено проектов: 1\. sync --all и doctor перестанут их находить: Data\/inner — для такого проекта запустите miksy sync в его папке/);
    expect(yaml(f)).toMatch(/no_scan:\n  - Data\n/);
    expect(f.run(["projects"]).out).not.toContain("Data/inner");
    // Вложенная и та же папка — без изменений
    expect(f.run(["root", "skip", `${f.ws}/Data/more`]).out).toContain("уже не просматривается — она внутри Data");
    expect(f.run(["root", "skip", `${f.ws}/Data`]).out).toContain("уже не просматривается (no_scan) — ничего не изменилось");
    expect(f.run(["root", "skip"]).out).toContain(`  Data  (${f.ws}/Data)`);
    expect(f.run(["root"]).out).toContain("Поиск проектов не заходит в (no_scan): Data");
    const off = f.run(["root", "skip", "Data", "--remove"], { cwd: f.ws });
    expectCode(off, 0);
    expect(off.out).toContain("снова будет просматривать");
    expect(yaml(f)).not.toContain("no_scan");
    expect(f.run(["projects"]).out).toContain("Data/inner");
    expect(f.run(["root", "skip", "Data", "--remove"], { cwd: f.ws }).out).toContain("нет в no_scan — ничего не изменилось");
  }, 120000);

  test("miksy root skip: другой корень — полный путь (в доме — с ~); вне workspace, сам корень, нет папки — отказ", () => {
    const f = cliFixture();
    const other = `${f.dir}/other`;
    mkdirSync(`${other}/Dump`, { recursive: true });
    mkdirSync(`${f.home}/clients/Old`, { recursive: true });
    put(`${f.config}/local/machine.yaml`, yaml(f).replace(/^workspace: .*$/m, `workspace:\n  - ${f.ws}\n  - { path: ${other}, tree: Other }\n  - { path: ${f.home}/clients, tree: Clients }`));
    expectCode(f.run(["root", "skip", `${other}/Dump`]), 0);
    expectCode(f.run(["root", "skip", `${f.home}/clients/Old`]), 0);
    expect((parseYaml(yaml(f)) as { no_scan: string[] }).no_scan).toEqual([`${other}/Dump`, "~/clients/Old"]);
    mkdirSync(`${f.dir}/outside`, { recursive: true });
    const out = f.run(["root", "skip", `${f.dir}/outside`]);
    expect(out.code).not.toBe(0);
    expect(out.out + out.err).toMatch(/вне workspace .* поиск проектов туда и так не заходит/);
    const root = f.run(["root", "skip", other]);
    expect(root.code).not.toBe(0);
    expect(root.out + root.err).toMatch(/корень workspace: поиск проектов не может его пропустить/);
    const none = f.run(["root", "skip", `${f.ws}/nope`]);
    expect(none.code).not.toBe(0);
    expect(none.out + none.err).toContain("каталога нет");
    expect(existsSync(`${f.ws}/nope`)).toBe(false);
  }, 60000);

  test("--remove без root skip — отказ с подсказкой", () => {
    const f = cliFixture();
    const r = f.run(["root", "add", f.ws, "--remove"]);
    expect(r.code).not.toBe(0);
    expect(r.out + r.err).toMatch(/--remove — только для miksy root skip/);
  });
});
