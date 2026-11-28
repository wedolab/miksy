// Круг 12l: замок записи — одна пишущая команда miksy за раз на машину (src/runlock.ts). Два sync одновременно, живой
// чужой замок (ожидание и отказ), брошенный (процесса нет, номер занят не Bun), вложенные вызовы и метка дочернего
// процесса, читающие команды и мост без замка, снятие при ошибке и после Ctrl+C. Только временные каталоги
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { CLI, cliFixture, expectCode, put, said } from "./helpers";
import { acquireLock, releaseLock, runlockSys } from "../src/runlock";

const win = process.platform === "win32";
const lockOf = (f: { config: string }) => `${f.config}/local/state/miksy.lock`;
// Замок «другого miksy»: процесс pid, метка token
const fakeLock = (f: { config: string }, pid: number, token = "feedfacecafebeef") =>
  put(lockOf(f), JSON.stringify({ pid, host: hostname(), command: "sync --all", started: new Date().toISOString(), token }));
// Живой процесс Bun (держатель) и живой процесс не Bun — свои, остановить в конце
const bunSleeper = () => Bun.spawn([process.execPath, "-e", "Bun.sleepSync(60000)"], { stdout: "ignore", stderr: "ignore" });
const otherSleeper = () => Bun.spawn(win ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32", "PING.EXE"), "-n", "60", "127.0.0.1"] : ["/bin/sleep", "60"], { stdout: "ignore", stderr: "ignore" });
const run = (f: ReturnType<typeof cliFixture>, args: string[], env: Record<string, string> = {}) => {
  const r = Bun.spawnSync([process.execPath, CLI, ...args], { cwd: f.dir, env: { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const world = () => {
  const f = cliFixture({ agents: ["claude", "codex"], projects: ["Org/p0", "Org/p1", "Org/p2", "Org/p3"] });
  put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\n");
  return f;
};

describe("12l: два запуска одновременно", () => {
  test("sync --global и sync --all вместе — второй ждёт, учёт полный, замок снят; повторный sync без конфликтов", async () => {
    const f = world();
    const env = { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home };
    const spawn = (...a: string[]) => Bun.spawn([process.execPath, CLI, ...a], { cwd: f.dir, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const a = spawn("sync", "--global"), b = spawn("sync", "--all", "--yes");
    const codes = await Promise.all([a.exited, b.exited]);
    expect(codes).toEqual([0, 0]);
    const targets = Object.keys(JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8")).targets);
    expect(targets.length).toBe(2 + 4 * 2);
    expect(existsSync(lockOf(f))).toBe(false);
    const again = run(f, ["sync", "--global"]);
    expectCode(again, 0);
    expect(again.out).not.toContain("КОНФЛИКТ");
  }, 120000);
});

describe("12l: чужой замок", () => {
  test("живой miksy держит — строка «жду», не отпустил — отказ с текстом и кодом 1; отпустил во время ожидания — выполнено", async () => {
    const f = world();
    const holder = bunSleeper();
    try {
      fakeLock(f, holder.pid);
      const r = run(f, ["sync", "--global"], { MIKSY_LOCK_WAIT_MS: "1200" });
      expectCode(r, 1);
      expect(r.out).toContain(`miksy уже работает: sync --all (процесс ${holder.pid}`);
      expect(r.err, said(r)).toContain("дождитесь, пока он закончит, и повторите команду");
      expect(r.err).toContain(win ? `Stop-Process -Id ${holder.pid}` : `kill ${holder.pid}`);
      expect(existsSync(`${f.home}/.claude/CLAUDE.md`)).toBe(false);
      // Чужой замок не тронут
      expect(JSON.parse(readFileSync(lockOf(f), "utf8")).pid).toBe(holder.pid);
      // Отпустили через секунду — второй дождался и выполнил
      const waiting = Bun.spawn([process.execPath, CLI, "sync", "--global"], { cwd: f.dir, env: { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home, MIKSY_LOCK_WAIT_MS: "20000" }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      await Bun.sleep(1500);
      Bun.spawnSync([process.execPath, "-e", `require("fs").unlinkSync(${JSON.stringify(lockOf(f))})`]);
      const code = await waiting.exited;
      const out = await new Response(waiting.stdout).text(), err = await new Response(waiting.stderr).text();
      expect(code, `код ${code}\n--- stdout\n${out}\n--- stderr\n${err}`).toBe(0);
      expect(out).toContain("жду, пока он закончит");
      expect(existsSync(`${f.home}/.claude/CLAUDE.md`)).toBe(true);
    } finally { holder.kill(); }
  }, 120000);

  test("брошенный замок: процесса нет — забран молча; номер занят не Bun — забран молча", () => {
    const f = world();
    const gone = Bun.spawnSync([process.execPath, "-e", "1"]).pid;
    fakeLock(f, gone);
    const r = run(f, ["sync", "--global"], { MIKSY_LOCK_WAIT_MS: "60000" });
    expectCode(r, 0);
    expect(r.out).not.toContain("miksy уже работает");
    expect(existsSync(lockOf(f))).toBe(false);
    const other = otherSleeper();
    try {
      fakeLock(f, other.pid);
      const r2 = run(f, ["sync", "--global"], { MIKSY_LOCK_WAIT_MS: "60000" });
      expectCode(r2, 0);
      expect(r2.out, said(r2)).not.toContain("miksy уже работает");
    } finally { other.kill(); }
  }, 120000);

  test("метка того же запуска (update → update --finish) — без ожидания; ошибка внутри команды — замок снят", () => {
    const f = world();
    const holder = bunSleeper();
    try {
      fakeLock(f, holder.pid, "0123456789abcdef");
      const r = run(f, ["sync", "--global"], { MIKSY_LOCK: "0123456789abcdef", MIKSY_LOCK_WAIT_MS: "60000" });
      expectCode(r, 0);
      expect(r.out).not.toContain("miksy уже работает");
      // Замок держателя не снят дочерним
      expect(JSON.parse(readFileSync(lockOf(f), "utf8")).pid).toBe(holder.pid);
    } finally { holder.kill(); }
    Bun.spawnSync([process.execPath, "-e", `require("fs").unlinkSync(${JSON.stringify(lockOf(f))})`]);
    const bad = run(f, ["clean", `${f.ws}/Org/нет-такой`]);
    expect(bad.code).not.toBe(0);
    expect(existsSync(lockOf(f))).toBe(false);
  }, 120000);
});

describe("12l: вложенные и читающие", () => {
  test("agent add --yes (два sync внутри) — без ожидания себя; doctor и --dry-run при живой чужой записи — сразу, со строкой; при брошенном — молча", () => {
    const f = world();
    put(`${f.config}/local/machine.yaml`, `workspace: ${f.ws}\nagents: [claude]\n`);
    const nested = run(f, ["agent", "add", "codex", "--yes"], { MIKSY_LOCK_WAIT_MS: "60000" });
    expectCode(nested, 0);
    expect(nested.out).not.toContain("miksy уже работает");
    expect(existsSync(lockOf(f))).toBe(false);
    const holder = bunSleeper();
    try {
      fakeLock(f, holder.pid);
      const d = run(f, ["doctor"], { MIKSY_LOCK_WAIT_MS: "60000" });
      expect(d.out, said(d)).toContain(`Идёт запись другим miksy: sync --all (процесс ${holder.pid}`);
      expect(d.out).toContain("проверка может показать промежуточное состояние");
      const dry = run(f, ["sync", "--all", "--dry-run"], { MIKSY_LOCK_WAIT_MS: "60000" });
      expect(dry.out).toContain("план может показать промежуточное состояние");
      // Мост (так агент запускает сервер проекта) — без замка и без ожидания, что бы он ни ответил
      const t0 = Date.now();
      run(f, ["mcp", "claude", "нет-места", "нет-сервера"], { MIKSY_LOCK_WAIT_MS: "60000" });
      expect(Date.now() - t0).toBeLessThan(20000);
      expect(JSON.parse(readFileSync(lockOf(f), "utf8")).pid).toBe(holder.pid);
    } finally { holder.kill(); }
    // Брошенный (процесса нет): doctor молчит и замок не трогает
    const gone = Bun.spawnSync([process.execPath, "-e", "1"]).pid;
    fakeLock(f, gone);
    const quiet = run(f, ["doctor"]);
    expect(quiet.out).not.toContain("Идёт запись другим miksy");
    expect(existsSync(lockOf(f))).toBe(true);
  }, 120000);

  test.skipIf(win)("Ctrl+C (SIGINT) у держателя — следующий запуск забирает брошенный замок молча", async () => {
    const f = world();
    const script = `${f.dir}/holder.ts`;
    writeFileSync(script, `import { acquireLock } from ${JSON.stringify(join(import.meta.dir, "..", "src", "runlock.ts"))};\nacquireLock("sync --all", { config: ${JSON.stringify(f.config)} });\nconsole.log("held");\nBun.sleepSync(60000);\n`);
    const p = Bun.spawn([process.execPath, script], { stdout: "pipe", stderr: "pipe" });
    const reader = p.stdout.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain("held");
    expect(existsSync(lockOf(f))).toBe(true);
    p.kill("SIGINT");
    await p.exited;
    expect(existsSync(lockOf(f))).toBe(true);
    const r = run(f, ["sync", "--global"], { MIKSY_LOCK_WAIT_MS: "60000" });
    expectCode(r, 0);
    expect(r.out).not.toContain("miksy уже работает");
    expect(existsSync(lockOf(f))).toBe(false);
  }, 120000);
});

describe("12l: замок освобождается в момент попытки (Windows, CI)", () => {
  // На Windows удаляемый файл, который ещё открыт (чтение другим miksy, антивирус), «ожидает удаления»: создание даёт
  // EPERM/EACCES/EBUSY, а не EEXIST. Это «освобождается» — пауза и повтор; на macOS и Linux такая ошибка — настоящая
  test("создание замка дало EPERM несколько раз: Windows — повтор и замок взят; macOS/Linux — ошибка сразу", () => {
    const f = cliFixture();
    const real = runlockSys.create;
    let failures = 3;
    runlockSys.create = (p: string) => {
      if (failures-- > 0) throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
      return real(p);
    };
    try {
      if (win) {
        acquireLock("sync --global", { config: f.config, waitMs: 5000, log: () => {} });
        expect(JSON.parse(readFileSync(lockOf(f), "utf8")).pid).toBe(process.pid);
        releaseLock();
        expect(existsSync(lockOf(f))).toBe(false);
      } else expect(() => acquireLock("sync --global", { config: f.config, waitMs: 5000, log: () => {} })).toThrow("operation not permitted");
    } finally { runlockSys.create = real; releaseLock(); }
  });

  test("два процесса берут и отпускают замок наперегонки (2 с): ни одной ошибки", async () => {
    const f = cliFixture();
    const runlock = JSON.stringify(join(import.meta.dir, "..", "src", "runlock.ts"));
    const body = (who: string) => `import { acquireLock, releaseLock } from ${runlock};
const end = Date.now() + 2000; let n = 0, err = 0, last = "";
while (Date.now() < end) { try { acquireLock("${who}", { config: ${JSON.stringify(f.config)}, waitMs: 20000, log: () => {} }); releaseLock(); n++; } catch (e) { err++; last = String(e); } }
console.log(JSON.stringify({ n, err, last }));`;
    const ps = ["a", "b"].map((who) => { writeFileSync(`${f.dir}/${who}.ts`, body(who)); return Bun.spawn([process.execPath, `${f.dir}/${who}.ts`], { stdout: "pipe", stderr: "pipe" }); });
    const res = await Promise.all(ps.map(async (p) => { await p.exited; return JSON.parse((await new Response(p.stdout).text()).trim() || "{\"err\":-1}"); }));
    expect(res.map((r) => r.err), JSON.stringify(res)).toEqual([0, 0]);
    expect(res.every((r) => r.n > 0)).toBe(true);
    expect(existsSync(lockOf(f))).toBe(false);
  }, 60000);
});
