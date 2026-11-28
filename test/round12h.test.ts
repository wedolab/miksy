// Круг 12h: мелкие ошибки, видные пользователю. Коды выхода (ошибка — 1, конфликт — 3), строки secrets.env не по
// форме, «сбой git» без повтора пути, регистр на macOS (adopt, С21), совпадение имён командных skills, указатели git LFS
// в skills, restore со ссылкой через другое написание пути, writeAtomic не меняет права за ссылкой local/secrets.
// Только временные каталоги и выдуманные значения
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cliFixture, expectCode, restoreEnv, said } from "./helpers";
import { worstCode } from "../src/args";
import { failureSummary } from "../src/commands";
import { parseEnvLines } from "../src/load";
import { caseless, samePath } from "../src/paths";
import { lfsPointer } from "../src/lfs";
import { withTeam0 as withTeamSkills } from "./teamskills-readers";
import { fromNative } from "../src/adopt";
import { planRestore } from "../src/restore";
import { emptyState, writeAtomic } from "../src/manifest";
import { describe as describeAction, plan } from "../src/apply";
import type { Resolved } from "../src/types";

const win = process.platform === "win32";
const tmp = (p: string) => realpathSync.native(mkdtempSync(join(tmpdir(), p))).replaceAll("\\", "/");
const put = (p: string, s: string | Buffer) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const git = (d: string, ...a: string[]) => Bun.spawnSync(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdout: "pipe", stderr: "pipe" });
const brokenIndex = (d: string) => { put(`${d}/a.txt`, "a"); git(d, "add", "a.txt"); writeFileSync(`${d}/.git/index`, "garbage, not an index"); };

describe("12h п. 1: коды выхода — ошибка 1, конфликт 3", () => {
  test("worstCode: ошибка важнее конфликта, конфликт — успеха", () => {
    expect([worstCode(0, 3), worstCode(3, 1), worstCode(1, 3), worstCode(3, 0), worstCode(0, 0), worstCode(2, 3), worstCode(3, 3)]).toEqual([3, 1, 1, 3, 0, 2, 3]);
  });

  test("план: сбой git у файла — «ОШИБКА», путь проекта не повторяется", () => {
    const d = tmp("gw12h-");
    git(d, "init", "-q");
    brokenIndex(d);
    const acts = plan({ warnings: [], files: [{ base: "project", path: "CLAUDE.local.md", mode: "own", content: "x\n" }] } as never, { scope: "project", dir: d, rel: "p" }, { workspace: "/ws", os: win ? "windows" : "linux", home: d, vars: {} } as never, emptyState(), false);
    const c = acts.find((a) => a.kind === "conflict");
    expect(c && c.kind === "conflict" && c.failure).toBe(true);
    const line = describeAction(c!);
    expect(line.trim()).toStartWith("ОШИБКА");
    expect(line).toContain("сбой git (ls-files):");
    expect(line.toLowerCase().split(d.toLowerCase()).length - 1).toBe(1);
  });

  test("итог: места, не изменённые из-за ошибки, — своей строкой", () => {
    expect(failureSummary("sync", false, { skipped: 0, partial: 0, files: 2 })).toEqual(["Мест не изменено из-за ошибки: 2 (строки «ОШИБКА» выше) — после исправления повторите miksy sync."]);
    expect(failureSummary("clean", true, { skipped: 0, partial: 0, files: 1 })[0]).toStartWith("Мест не будет изменено из-за ошибки: 1");
  });

  test("только конфликт — код 3; сбой git — код 1, строка «ОШИБКА» без повтора пути проекта; оба в одном запуске — 1", () => {
    const f = cliFixture({ projects: ["Org/p1", "Org/p2"] });
    // p2: на месте файла правил — папка (конфликт: там чужое)
    mkdirSync(`${f.ws}/Org/p2/CLAUDE.local.md`, { recursive: true });
    const conflict = f.run(["sync", `${f.ws}/Org/p2`]);
    expectCode(conflict, 3);
    expect(conflict.out).toContain("КОНФЛИКТ");
    expect(conflict.out).toContain("Конфликтов: ");
    // p1: битый индекс git — сбой среды, а не конфликт: цель пропущена со строкой «ОШИБКА», код 1
    brokenIndex(`${f.ws}/Org/p1`);
    const failed = f.run(["sync", `${f.ws}/Org/p1`]);
    expectCode(failed, 1);
    expect(failed.out, said(failed)).toContain("ОШИБКА (цель пропущена): git ls-files в");
    expect(failed.out).not.toContain("КОНФЛИКТ");
    expect(failed.out).not.toContain("Конфликтов: ");
    const both = f.run(["sync", "--all", "--yes"]);
    expectCode(both, 1);
    expect(both.out).toContain("Конфликтов: ");
    expect(both.out).toContain("Целей пропущено из-за ошибки: 1");
    // --dry-run — тот же код
    expectCode(f.run(["sync", "--all", "--yes", "--dry-run"]), 1);
  }, 60000);
});

describe("12h п. 2: строки local/secrets.env не по форме", () => {
  // Выдуманные значения; имена и значения из плохих строк в выводе быть не должны
  const env = [
    "# комментарий",
    "",
    "GOOD_ONE=fakevalue111",
    "MY-KEY=zzsecretzz222",
    "LONELYTOKENzz333",
    "QUOTED=\"zzopenzz444",
    "1BAD=zzdigitzz555",
    "export OK2='fine' # ok",
    "",
  ].join("\n");
  const leaks = ["MY-KEY", "zzsecretzz222", "LONELYTOKENzz333", "QUOTED", "zzopenzz444", "1BAD", "zzdigitzz555"];

  test("разбор: номер строки и причина; комментарии и пустые строки — молча; значения хороших строк — как раньше", () => {
    const r = parseEnvLines(env);
    expect(r.values).toEqual({ GOOD_ONE: "fakevalue111", QUOTED: "\"zzopenzz444", OK2: "fine" });
    expect(r.bad.map((b) => [b.line, b.skipped])).toEqual([[4, true], [5, true], [6, false], [7, true]]);
    expect(r.bad[1].why).toContain("нет знака «=»");
    expect(r.bad[0].why).toContain("имя не по форме");
    expect(r.bad[2].why).toContain("кавычка");
    for (const b of r.bad) for (const l of leaks) expect(b.why).not.toContain(l);
    expect(parseEnvLines("﻿# только комментарий\r\nA=1\r\n").bad).toEqual([]);
  });

  test("sync — предупреждения, doctor — проблема (код 1); ни имени, ни значения в выводе", () => {
    const f = cliFixture();
    put(`${f.config}/local/secrets.env`, env);
    const s = f.run(["sync", "--global"]);
    const out = s.out + s.err;
    expect(out).toContain("local/secrets.env, строка 4 не разобрана: имя не по форме");
    expect(out).toContain("local/secrets.env, строка 5 не разобрана: нет знака «=»");
    expect(out).toContain("local/secrets.env, строка 6: кавычка в начале значения не закрыта");
    expect(out).toContain("local/secrets.env, строка 7 не разобрана");
    const d = f.run(["doctor"]);
    expectCode(d, 1);
    expect(d.out).toContain("Строки local/secrets.env не по форме (4)");
    for (const l of leaks) { expect(out).not.toContain(l); expect(d.out + d.err).not.toContain(l); }
    // Исправленный файл — сообщений нет
    put(`${f.config}/local/secrets.env`, "# ок\nGOOD_ONE=fakevalue111\n");
    expect(f.run(["sync", "--global"]).out).not.toContain("local/secrets.env, строка");
    expect(f.run(["doctor"]).out).not.toContain("Строки local/secrets.env");
  }, 60000);
});

describe("12h п. 3: регистр на macOS, совпадение имён командных skills", () => {
  test("caseless: папка без букв — проба выше; Windows — всегда false (там fold)", () => {
    const d = tmp("c12h-");
    mkdirSync(`${d}/123/456`, { recursive: true });
    const up = caseless(d);
    expect(caseless(`${d}/123/456/нет/такого`)).toBe(up);
    if (win) expect(up).toBe(false);
  });

  test("С21: хвост пути, которого нет, в другом регистре — тот же путь на томе без учёта регистра", () => {
    const d = tmp("c21-");
    mkdirSync(`${d}/Foo`);
    const same = samePath(`${d}/Foo/new/x`, `${d}/foo/new/X`);
    // Windows — без регистра всегда; macOS и Linux — по пробе тома
    expect(same).toBe(win || caseless(d));
    expect(samePath(`${d}/Foo/new`, `${d}/Foo/other`)).toBe(false);
  });

  test.skipIf(win)("adopt: путь машины в другом регистре сворачивается в ${WORKSPACE} только на томе без учёта регистра", () => {
    const d = tmp("adopt12h-");
    mkdirSync(`${d}/Work/tools`, { recursive: true });
    const machine = { workspace: `${d}/Work`, os: process.platform === "darwin" ? "macos" : "linux", home: `${d}/home`, vars: {} } as never;
    const r = fromNative("srv", { command: `${d}/work/tools/run`, args: [] }, "claude", machine, "workspace");
    expect(r.server.command).toBe(caseless(d) ? "${WORKSPACE}/tools/run" : `${d}/work/tools/run`);
    expect(fromNative("srv", { command: `${d}/Work/tools/run`, args: [] }, "claude", machine, "workspace").server.command).toBe("${WORKSPACE}/tools/run");
  });

  test.skipIf(win)("С21: clean пропавшей папки, набранной в другом регистре, находит её цель на томе без учёта регистра", () => {
    const f = cliFixture({ projects: ["Org/Proj"] });
    expectCode(f.run(["sync", `${f.ws}/Org/Proj`]), 0);
    rmSync(`${f.ws}/Org/Proj`, { recursive: true, force: true });
    const r = f.run(["clean", `${f.ws}/Org/proj`, "--forget"]);
    // Папка удалена в доступном корне: clean её цели убирает записанное по учёту (как с путём в регистре учёта)
    if (caseless(f.ws)) {
      expectCode(r, 0);
      expect(r.out, said(r)).toContain("Org/Proj  [");
      expect(r.out).toContain("(убрать только блок)");
      expect(JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8")).targets).toEqual({});
    } else expect(r.out, said(r)).not.toContain("Org/Proj  [");
  }, 60000);

  test("командные skills A_B и a-b: доставлен один (первый по пути в репо), предупреждение с обоими именами", () => {
    const dir = tmp("team12h-");
    Bun.spawnSync(["git", "init", "--quiet", dir]);
    const sk = (n: string) => `---\nname: ${n}\ndescription: Does things\n---\nBody\n`;
    put(`${dir}/.agents/skills/a-b/SKILL.md`, sk("a-b"));
    put(`${dir}/.agents/skills/A_B/SKILL.md`, sk("A_B"));
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "team");
    const cfg: Resolved = { layers: ["l"], instructions: [], skills: [], mcp: [], notes: [], importSkills: { item: "all", layer: "l" } } as Resolved;
    const r = withTeamSkills(cfg, dir, "claude");
    expect(r.cfg.skills.map((s) => [s.item.name, s.layer])).toEqual([["a-b", "репо:.agents/skills/A_B"]]);
    const w = r.warnings.find((x) => x.includes("совпадают"));
    expect(w).toContain("«a-b» (.agents/skills/a-b)");
    expect(w).toContain("«A_B» (.agents/skills/A_B)");
    expect(w).toContain("доставлен «A_B»");
  });
});

describe("12h п. 4: указатели git LFS в skills", () => {
  const body = Buffer.from("настоящее содержимое из LFS\n");
  const oid = createHash("sha256").update(body).digest("hex");
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${body.length}\n`;
  const store = (gitDir: string) => put(`${gitDir}/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`, body);

  test("распознавание: строгий oid (64 hex), размер; иначе — обычный файл", () => {
    expect(lfsPointer(Buffer.from(pointer))).toEqual({ oid, size: body.length });
    expect(lfsPointer(Buffer.from(pointer.replace(oid, "../../../etc/passwd")))).toBeNull();
    expect(lfsPointer(Buffer.from(pointer.replace(oid, oid.slice(1))))).toBeNull();
    expect(lfsPointer(Buffer.from("version 1\n" + pointer))).toBeNull();
    expect(lfsPointer(Buffer.from(pointer + "x".repeat(2000)))).toBeNull();
  });

  test("командный skill: объект в хранилище LFS — доставлено содержимое; нет объекта — файл не доставлен, предупреждение", () => {
    const dir = tmp("lfs12h-");
    Bun.spawnSync(["git", "init", "--quiet", dir]);
    put(`${dir}/.agents/skills/big/SKILL.md`, "---\nname: big\ndescription: Does things\n---\nBody\n");
    put(`${dir}/.agents/skills/big/data.txt`, pointer);
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "team");
    const cfg = { layers: ["l"], instructions: [], skills: [], mcp: [], notes: [], importSkills: { item: "all", layer: "l" } } as Resolved;
    const without = withTeamSkills(cfg, dir, "claude");
    expect(without.cfg.skills[0].item.files!.map((f) => f.rel)).toEqual(["SKILL.md"]);
    expect(without.warnings.join("\n")).toContain("skill big: файл data.txt лежит в git LFS, а его содержимого на этой машине нет");
    expect(without.warnings.join("\n")).toContain("git lfs pull в");
    store(`${dir}/.git`);
    const withObj = withTeamSkills(cfg, dir, "claude");
    expect(withObj.cfg.skills[0].item.files!.find((f) => f.rel === "data.txt")?.content).toBe(body.toString("utf8"));
    expect(withObj.warnings.join("\n")).not.toContain("LFS");
    // Объект не совпадает с указателем (испорчен) — как нет
    store(`${dir}/.git`);
    writeFileSync(`${dir}/.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`, "испорчено");
    expect(withTeamSkills(cfg, dir, "claude").warnings.join("\n")).toContain("лежит в git LFS");
  });

  test("skill слоя: на диске указатель — без объекта не доставлен (предупреждение sync), с объектом в .git конфигурации — содержимое", () => {
    const f = cliFixture();
    put(`${f.config}/layers/global/skills/big/SKILL.md`, "---\nname: big\ndescription: Does things\n---\nBody\n");
    put(`${f.config}/layers/global/skills/big/data.txt`, pointer);
    const s1 = f.run(["sync", "--global"]);
    expect(s1.out).toContain("skill big: файл data.txt лежит в git LFS");
    expect(() => statSync(`${f.home}/.claude/skills/big/data.txt`)).toThrow();
    Bun.spawnSync(["git", "init", "--quiet", f.config]);
    store(`${f.config}/.git`);
    const s2 = f.run(["sync", "--global"]);
    expect(s2.out).not.toContain("лежит в git LFS");
    expect(readFileSync(`${f.home}/.claude/skills/big/data.txt`, "utf8")).toBe(body.toString("utf8"));
  }, 60000);
});

describe("12h п. 5: restore и writeAtomic", () => {
  test("restore: ссылка на месте ведёт в ту же папку через другое написание пути — «на месте», а не «затрёт»", () => {
    const f = cliFixture();
    const copy = `${f.config}/local/backups/before-miksy-2026-11-28T09-00-00`;
    mkdirSync(`${f.dir}/real/skills-x`, { recursive: true });
    symlinkSync(`${f.dir}/real`, `${f.dir}/alias`, win ? "junction" : "dir");
    mkdirSync(`${copy}/.claude`, { recursive: true });
    mkdirSync(`${f.home}/.claude`, { recursive: true });
    symlinkSync(`${f.dir}/alias/skills-x`, `${copy}/.claude/skills`, win ? "junction" : "dir");
    symlinkSync(`${f.dir}/real/skills-x`, `${f.home}/.claude/skills`, win ? "junction" : "dir");
    const plan = planRestore(copy, f.home);
    expect(plan.overwrite.map((i) => i.rel)).toEqual([]);
    expect(plan.same.map((i) => i.rel)).toContain(".claude/skills");
    // Битая цель на месте — сравнение строкой, как раньше: «затрёт»
    rmSync(`${f.home}/.claude/skills`, { force: true, recursive: false });
    symlinkSync(`${f.dir}/nowhere`, `${f.home}/.claude/skills`, win ? "junction" : "dir");
    expect(planRestore(copy, f.home).overwrite.map((i) => i.rel)).toEqual([".claude/skills"]);
  });

  test.skipIf(win)("writeAtomic: права папки за ссылкой local/secrets не меняются, local/ закрывается", () => {
    const d = tmp("wa12h-");
    const config = `${d}/config`, vault = `${d}/vault`;
    mkdirSync(`${config}/local`, { recursive: true });
    mkdirSync(vault);
    chmodSync(vault, 0o750);
    chmodSync(`${config}/local`, 0o755);
    symlinkSync(vault, `${config}/local/secrets`, "dir");
    const saved = { ...process.env };
    try {
      process.env.MIKSY_CONFIG = config;
      writeAtomic(`${config}/local/secrets/FAKE_NAME`, "fake\n");
    } finally { restoreEnv(saved); }
    expect(statSync(vault).mode & 0o777).toBe(0o750);
    expect(statSync(`${config}/local`).mode & 0o777).toBe(0o700);
    expect(statSync(`${vault}/FAKE_NAME`).mode & 0o777).toBe(0o600);
  });
});
