// Круг 12o: напоминание о новой версии miksy (src/updatecheck.ts). Поддельный ответ ls-remote (updateCheckSys, в
// подпроцессах — MIKSY_TEST_LSREMOTE), поддельный движок: копия src/ и прочего во временном каталоге с .git/HEAD на
// нужной ветке. Только временные каталоги, без сети
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../src/paths";
import { DAY, releasesFrom, updateCheckSys, updateNotice } from "../src/updatecheck";
import { cliFixture, expectCode, put, said } from "./helpers";

const ENGINE = join(import.meta.dir, "..");
const SHA = (n: number) => String(n).repeat(40).slice(0, 40);
// ls-remote: stable на выпуске release, теги versions
const ls = (release: string, versions: string[]) => [
  `${SHA(1)}\trefs/heads/main`,
  `${SHA(9)}\trefs/heads/stable`,
  ...versions.map((v, i) => `${v === release ? SHA(9) : SHA(i + 2)}\trefs/tags/v${v}`),
].join("\n") + "\n";

function fakeEngine(version: string, branch: string | null = "stable") {
  const dir = canonical(mkdtempSync(join(tmpdir(), "engine12o-")));
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".git", "HEAD"), branch ? `ref: refs/heads/${branch}\n` : `${SHA(5)}\n`);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "miksy", version }) + "\n");
  return dir;
}
const config = () => { const c = canonical(mkdtempSync(join(tmpdir(), "cfg12o-"))); mkdirSync(join(c, "local"), { recursive: true }); return c; };

const saved = { ls: updateCheckSys.lsRemote, now: updateCheckSys.now, env: { ...process.env } };
let calls = 0;
function fake(answer: string | null, now = Date.parse("2026-12-01T10:00:00Z")) {
  calls = 0;
  process.env.MIKSY_TEST_LSREMOTE = "";
  delete process.env.GITHUB_ACTIONS; delete process.env.CI;
  updateCheckSys.lsRemote = () => { calls++; return answer; };
  updateCheckSys.now = () => now;
}
afterEach(() => {
  updateCheckSys.lsRemote = saved.ls; updateCheckSys.now = saved.now;
  for (const k of ["MIKSY_TEST_LSREMOTE", "GITHUB_ACTIONS", "CI"]) if (k in saved.env) process.env[k] = saved.env[k]; else delete process.env[k];
});

describe("12o: строка о новой версии", () => {
  test("есть новая — строка с номерами и числом пропущенных; кэш на сутки, затем снова проверка", () => {
    const e = fakeEngine("0.8.0"), c = config();
    fake(ls("0.11.0", ["0.8.0", "0.9.0", "0.10.0", "0.11.0"]));
    const n = updateNotice({ engine: e, config: c });
    expect(n).toBe("Новая версия miksy: 0.11.0 (у вас 0.8.0, пропущено версий: 3). Обновить: miksy update — покажет, что изменилось, и спросит. Агенту: предложите это пользователю, сами не запускайте.");
    expect(calls).toBe(1);
    expect(JSON.parse(readFileSync(join(c, "local", "state", "update-check.json"), "utf8"))).toEqual({ checked: "2026-12-01T10:00:00.000Z", release: "0.11.0", versions: ["0.9.0", "0.10.0", "0.11.0"] });
    // В пределах суток — из кэша, без сети
    updateCheckSys.now = () => Date.parse("2026-12-01T10:00:00Z") + DAY - 1000;
    expect(updateNotice({ engine: e, config: c })).toBe(n);
    expect(calls).toBe(1);
    // Сутки прошли — снова проверка
    updateCheckSys.now = () => Date.parse("2026-12-01T10:00:00Z") + DAY + 1000;
    updateNotice({ engine: e, config: c });
    expect(calls).toBe(2);
  });

  test("одна версия — без «пропущено»; у вас последняя — строки нет, кэш пишется", () => {
    const c = config();
    fake(ls("0.11.0", ["0.10.0", "0.11.0"]));
    expect(updateNotice({ engine: fakeEngine("0.10.0"), config: c })).toBe("Новая версия miksy: 0.11.0 (у вас 0.10.0). Обновить: miksy update — покажет, что изменилось, и спросит. Агенту: предложите это пользователю, сами не запускайте.");
    const c2 = config();
    expect(updateNotice({ engine: fakeEngine("0.11.0"), config: c2 })).toBeNull();
    expect(existsSync(join(c2, "local", "state", "update-check.json"))).toBe(true);
  });

  test("без сети, сбой или таймаут — молча; прежние сведения кэша остаются, следующая попытка — через сутки", () => {
    const e = fakeEngine("0.8.0"), c = config();
    fake(null);
    expect(updateNotice({ engine: e, config: c })).toBeNull();
    expect(calls).toBe(1);
    expect(updateNotice({ engine: e, config: c })).toBeNull();
    expect(calls).toBe(1);
    // Был найден выпуск, затем сбой — строка по прежним сведениям
    const c2 = config();
    fake(ls("0.9.0", ["0.9.0"]));
    updateNotice({ engine: e, config: c2 });
    fake(null, Date.parse("2026-12-01T10:00:00Z") + 2 * DAY);
    expect(updateNotice({ engine: e, config: c2 })).toContain("Новая версия miksy: 0.9.0 (у вас 0.8.0)");
  });

  test("не проверяют: ветка main и своя, отдельный коммит, не git-клон, CI, update_check: false; битый кэш — заново", () => {
    const answer = ls("0.11.0", ["0.11.0"]);
    for (const b of ["main", "feature", null]) {
      fake(answer);
      expect(updateNotice({ engine: fakeEngine("0.8.0", b), config: config() })).toBeNull();
      expect(calls).toBe(0);
    }
    const noGit = canonical(mkdtempSync(join(tmpdir(), "engine12o-")));
    writeFileSync(join(noGit, "package.json"), JSON.stringify({ version: "0.8.0" }));
    fake(answer);
    expect(updateNotice({ engine: noGit, config: config() })).toBeNull();
    for (const k of ["GITHUB_ACTIONS", "CI"]) {
      fake(answer);
      process.env[k] = "true";
      expect(updateNotice({ engine: fakeEngine("0.8.0"), config: config() })).toBeNull();
      expect(calls).toBe(0);
      delete process.env[k];
    }
    const c = config();
    put(join(c, "local", "machine.yaml"), "workspace: /ws\nupdate_check: false\n");
    fake(answer);
    expect(updateNotice({ engine: fakeEngine("0.8.0"), config: c })).toBeNull();
    expect(calls).toBe(0);
    const c2 = config();
    put(join(c2, "local", "state", "update-check.json"), "{не json");
    fake(answer);
    expect(updateNotice({ engine: fakeEngine("0.8.0"), config: c2 })).toContain("0.11.0");
  });

  test("выпуск — тег на stable; теги новее stable (ещё не выпущены в stable) не считаются", () => {
    expect(releasesFrom(ls("0.10.0", ["0.9.0", "0.10.0", "0.11.0"]), "0.9.0")).toEqual({ release: "0.10.0", versions: ["0.10.0"] });
    expect(releasesFrom("", "0.9.0")).toEqual({ release: null, versions: [] });
  });
});

describe("12o: строка — последней в выводе sync и doctor; план и песочница — без неё", () => {
  // Копия движка этого рабочего дерева на ветке stable (без git: ветку miksy читает из .git/HEAD)
  function stableEngine(version: string) {
    const dir = fakeEngine(version);
    for (const d of ["src", "adapters", "builtin", "examples"]) if (existsSync(join(ENGINE, d))) cpSync(join(ENGINE, d), join(dir, d), { recursive: true });
    for (const f of ["CHANGELOG.md", "bunfig.toml"]) if (existsSync(join(ENGINE, f))) cpSync(join(ENGINE, f), join(dir, f));
    return dir;
  }
  test("sync и doctor — последняя строка; sync --dry-run — нет; код возврата тот же", () => {
    const e = stableEngine("0.8.0");
    const f = cliFixture();
    const run = (args: string[], answer: string) => {
      const r = Bun.spawnSync([process.execPath, join(e, "src", "cli.ts"), ...args], { cwd: f.dir, stdin: "ignore", stdout: "pipe", stderr: "pipe",
        env: { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home, MIKSY_TEST_LSREMOTE: answer, GITHUB_ACTIONS: "", CI: "" } });
      return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
    };
    const answer = ls("0.11.0", ["0.9.0", "0.11.0"]);
    const s = run(["sync", "--global"], answer);
    expectCode(s, 0);
    const last = (out: string) => out.trimEnd().split("\n").at(-1);
    expect(last(s.out), said(s)).toBe("Новая версия miksy: 0.11.0 (у вас 0.8.0, пропущено версий: 2). Обновить: miksy update — покажет, что изменилось, и спросит. Агенту: предложите это пользователю, сами не запускайте.");
    const d = run(["doctor"], answer);
    expect(last(d.out), said(d)).toStartWith("Новая версия miksy: 0.11.0");
    const dry = run(["sync", "--global", "--dry-run"], answer);
    expect(dry.out).not.toContain("Новая версия miksy");
    // Нет новой — ничего, а вывод тот же, что без проверки
    const e2 = stableEngine("0.11.0");
    const plain = Bun.spawnSync([process.execPath, join(e2, "src", "cli.ts"), "sync", "--global"], { cwd: f.dir, stdin: "ignore", stdout: "pipe", stderr: "pipe",
      env: { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home, MIKSY_TEST_LSREMOTE: answer, GITHUB_ACTIONS: "", CI: "" } });
    expect(plain.stdout.toString()).not.toContain("Новая версия");
    expect(plain.exitCode).toBe(0);
  }, 120000);
});
