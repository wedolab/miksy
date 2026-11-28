// Замок записи (круг 12l): одна пишущая команда miksy за раз на машину. Два sync одновременно (два окна, агент и человек)
// держали бы учёт в памяти каждый и сохраняли целиком — последний затирал записи первого. Замок — файл
// local/state/miksy.lock, создаётся атомарно (open с «только если нет», O_EXCL — и на SMB); внутри — кто держит: номер
// процесса, компьютер, команда, время и метка (token). Берёт его runCommand верхнего уровня у пишущих команд; вложенные
// вызовы того же процесса — без замка, дочерние процессы (update → update --finish, downgrade → шаги) — по метке в
// MIKSY_LOCK. Снимается в finally и при process.exit — только свой (по метке). Ctrl+C и kill оставляют файл: следующий запуск
// видит, что процесса нет, и забирает замок молча. Обработчика SIGINT нет: в Bun он ждёт конца синхронной работы
// (spawnSync, вопрос в терминале), и Ctrl+C срабатывал бы только в конце (круг 12l, проверено на macOS)
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import { configRoot } from "./load";

export type Holder = { pid: number; host: string; command: string; started: string; token: string };

export const lockPath = (config = configRoot()) => join(config, "local", "state", "miksy.lock");

// Системные программы — по полному пути (как в src/machineid.ts)
export const runlockSys = {
  // Имя программы процесса или null — процесса нет или не узнать
  processName(pid: number): string | null {
    if (process.platform === "win32") {
      const exe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tasklist.exe");
      const r = Bun.spawnSync([exe, "/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { stdout: "pipe", stderr: "pipe" });
      const m = r.stdout.toString().match(/^"([^"]+)","(\d+)"/m);
      return m && Number(m[2]) === pid ? m[1] : null;
    }
    const r = Bun.spawnSync(["/bin/ps", "-p", String(pid), "-o", "comm="], { stdout: "pipe", stderr: "pipe" });
    return r.exitCode === 0 ? r.stdout.toString().trim() || null : null;
  },
  sleep: (ms: number) => Bun.sleepSync(ms),
  // Создание файла замка «только если нет» (подмена — для тестов)
  create: (path: string) => openSync(path, "wx", 0o600),
};

let held: { path: string; token: string } | null = null;
// Метка замка этого процесса — для дочерних процессов miksy (env MIKSY_LOCK)
export const lockToken = () => held?.token ?? null;
// Окружение дочернего процесса miksy того же запуска (update → update --finish, downgrade → шаги): с меткой замка
export const lockEnv = (): Record<string, string | undefined> => ({ ...process.env, ...(held && { MIKSY_LOCK: held.token }) });

export function readHolder(path = lockPath()): Holder | null | "broken" {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  try {
    const h = JSON.parse(text) as Holder;
    return typeof h?.pid === "number" && typeof h.token === "string" ? h : "broken";
  } catch { return "broken"; }
}

// Держит ли замок живой miksy: тот же компьютер и процесс с этим номером есть и это Bun (miksy работает на Bun). Номер
// занят другой программой (после перезагрузки) — замок брошен. Чужая программа на Bun с тем же номером — считается живой:
// лучше лишний честный отказ, чем два писателя. Другой компьютер (local/ на общем диске) — не проверить: живой
export function holderAlive(h: Holder): boolean {
  if (h.host !== hostname()) return true;
  try { process.kill(h.pid, 0); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") return false; }
  const name = runlockSys.processName(h.pid);
  return name === null ? true : /bun/i.test(name);
}

const since = (h: Holder) => {
  const t = new Date(h.started);
  if (Number.isNaN(t.getTime())) return "";
  const min = Math.floor((Date.now() - t.getTime()) / 60000);
  return `, с ${t.toTimeString().slice(0, 5)}${min >= 1 ? `, ${min} мин` : ""}`;
};
export const holderText = (h: Holder) => `${h.command} (процесс ${h.pid}${h.host !== hostname() ? ` на компьютере ${h.host}` : ""}${since(h)})`;
const stopHint = (h: Holder) => process.platform === "win32"
  ? `завершите процесс ${h.pid} (Диспетчер задач или в PowerShell: Stop-Process -Id ${h.pid})`
  : `завершите процесс ${h.pid} (kill ${h.pid})`;

export class LockBusy extends Error {}

// Взять замок перед записью. Занят живым miksy — одна строка и ожидание до waitMs, затем отказ (LockBusy) с тем, что
// делать. local/ ещё нет (первый setup до конфигурации) — без замка: писать до него некому
export function acquireLock(command: string, o: { waitMs?: number; log?: (s: string) => void; config?: string } = {}): void {
  const config = o.config ?? configRoot();
  if (held || !existsSync(join(config, "local"))) return;
  const path = lockPath(config);
  mkdirSync(join(config, "local", "state"), { recursive: true });
  const waitMs = o.waitMs ?? (Number(process.env.MIKSY_LOCK_WAIT_MS) || 30000);
  const log = o.log ?? ((s: string) => console.log(s));
  const token = randomBytes(8).toString("hex");
  const deadline = Date.now() + waitMs;
  let announced = false;
  let checked = 0;
  let alive = true;
  for (;;) {
    try {
      const fd = runlockSys.create(path);
      try { writeSync(fd, JSON.stringify({ pid: process.pid, host: hostname(), command, started: new Date().toISOString(), token } satisfies Holder)); }
      finally { closeSync(fd); }
      held = { path, token };
      process.once("exit", releaseLock);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      // Windows: держатель только что удалил замок, а файл ещё открыт (чтение другим miksy, антивирус) — «удаление
      // ожидается», и создание даёт EPERM/EACCES/EBUSY, а не EEXIST: освобождается — пауза и повтор до срока (круг 12l, CI)
      if (process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY") && Date.now() < deadline) {
        runlockSys.sleep(50);
        continue;
      }
      if (code !== "EEXIST") throw e;
    }
    const h = readHolder(path);
    // Отпустили между попыткой и чтением (или файл ещё удаляется) — короткая пауза, без кручения впустую
    if (h === null) { runlockSys.sleep(50); continue; }
    // Часть того же запуска (update → update --finish): метка совпала — замок уже наш
    if (h !== "broken" && process.env.MIKSY_LOCK && h.token === process.env.MIKSY_LOCK) return;
    // Жив ли держатель — при первой встрече и дальше раз в 2 с (tasklist/ps — только когда замок есть)
    if (Date.now() - checked >= 2000) {
      checked = Date.now();
      // Файл без разбора (процесс оборвался между созданием и записью) — брошенный, если ему больше 5 с
      alive = h === "broken" ? Date.now() - mtime(path) < 5000 : holderAlive(h);
    }
    if (!alive) {
      // Забрать брошенный: перечитать и удалить, только если это всё тот же файл
      const again = readHolder(path);
      if (JSON.stringify(again) === JSON.stringify(h)) try { unlinkSync(path); } catch { /* уже убрали */ }
      checked = 0;
      continue;
    }
    if (h === "broken") { runlockSys.sleep(250); if (Date.now() > deadline) throw new LockBusy(`miksy уже работает (файл ${path.replaceAll("\\", "/")} занят) — дождитесь, пока он закончит, и повторите команду`); continue; }
    if (!announced) { log(`miksy уже работает: ${holderText(h)} — жду, пока он закончит…`); announced = true; }
    if (Date.now() > deadline) {
      throw new LockBusy(`miksy уже работает: ${holderText(h)} — дождитесь, пока он закончит, и повторите команду. ` +
        (h.host !== hostname()
          ? `Замок записан другим компьютером (local/ на общем диске?); если там miksy не работает — удалите ${path.replaceAll("\\", "/")}`
          : `Если того окна уже нет или запуск завис — ${stopHint(h)}; брошенную отметку miksy уберёт сам`));
    }
    runlockSys.sleep(250);
  }
}

const mtime = (p: string) => { try { return statSync(p).mtimeMs; } catch { return Date.now(); } };

// Отпустить свой замок (по метке); чужой — никогда
export function releaseLock(): void {
  if (!held) return;
  const { path, token } = held;
  held = null;
  process.removeListener("exit", releaseLock);
  const h = readHolder(path);
  if (h && h !== "broken" && h.token === token) try { unlinkSync(path); } catch { /* уже нет */ }
}

// Чужая запись идёт сейчас (doctor, --dry-run): кто, или null
export function otherWriter(config = configRoot()): Holder | null {
  const h = readHolder(lockPath(config));
  if (!h || h === "broken" || (held && h.token === held.token) || h.token === process.env.MIKSY_LOCK) return null;
  return holderAlive(h) ? h : null;
}
