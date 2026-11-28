// Границы файловой системы: куда miksy вправе писать и что вправе удалять.
// Путь сравнивается в каноническом виде: симлинки и junction в существующей части пути раскрыты,
// `..` свёрнуты. Цель должна оставаться внутри своего корня (проект или домашний каталог).
import { lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Путь — с «/». На Windows «\» — разделитель; на macOS и Linux — обычный символ имени (папка «a\b» — одна папка; круг
// 12g). Путь в виде Windows (диск «X:\…» или «\\сервер\…») — «\» разделитель на любой ОС: это данные машины Windows
// (adopt и проверки для другой ОС, тесты), путём macOS или Linux такая строка не бывает
const winLike = (p: string) => /^[A-Za-z]:[\\/]|^\\\\/.test(p);
export const slash = (p: string) => (process.platform === "win32" || winLike(p) ? p.replaceAll("\\", "/") : p);
// Строка конфигурации, общая для машин (раздел дерева tree:, --tree): «\» — разделитель на всех ОС, как и раньше —
// иначе tree: Clients\Sub, записанный на Windows, на macOS стал бы другим разделом
export const treeSlash = (p: string) => p.replaceAll("\\", "/");
// «~», «~/…», «~\…» — домашний каталог (PowerShell 5.1 передаёт «~» программе как есть; выпуск 0.2.1, A4). «~\» — запись
// PowerShell: «\» после неё — разделители на любой ОС; после «~/» — как в slash
export const TILDE = /^~(?=$|[\\/])/;
export const expandHome = (s: string, home: string) =>
  !TILDE.test(s) ? s : home + (s[1] === "\\" ? treeSlash(s.slice(1)) : s.slice(1));

// Путь или имя в готовой команде подсказки — в кавычках, которые его не меняют: обычный — в двойных, как раньше; с `$`,
// «`», `!` или `"` — в одинарных (PowerShell и sh подставили бы переменную, интерактивный bash и zsh — историю «!»);
// одинарная кавычка внутри — по правилам оболочки этой машины: PowerShell — удвоение (и для ‘ ’ ‚ ‛), sh — '\''
// (выпуск 0.2.3, A2)
export function quoteArg(s: string, bare = false): string {
  if (bare && /^[\w./-]+$/.test(s)) return s;
  // PowerShell считает двойной кавычкой и типографские “ ” „ ‟ — на Windows и они ведут к одинарным
  if (!(process.platform === "win32" ? /[$`!"“”„‟]/ : /[$`!"]/).test(s)) return `"${s}"`;
  return process.platform === "win32" ? `'${s.replace(/['‘’‚‛]/g, "$&$&")}'` : `'${s.replaceAll("'", "'\\''")}'`;
}

// Косая в конце пути — прочь, кроме корня (/, X:/): «X:» без косой на Windows — текущий каталог диска X,
// а не его корень
export const trimSlash = (p: string) => p.replace(/(?<=[^/:])\/+$/, "");
// «X:» (буква диска без косой) — корень диска X:/, а не текущий каталог диска
export const driveRoot = (p: string) => p.replace(/^([A-Za-z]:)$/, "$1/");

// Путь каталога внутри dir по имени: корень диска (D:/, /) — без двойной косой (D://x не совпал бы с
// D:/x при сравнении путей)
export const child = (dir: string, name: string) => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);

// macOS бывает регистрозависимой: существующее написание определяет realpath.
export const fold = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
export function pathKey(p: string): string {
  try { return canonical(p); }
  // Битая ссылка не имеет физической идентичности. Сохраняем исходный ключ
  // для диагностики; escapes/guard откажут в записи или удалении.
  catch { return slash(resolve(p)); }
}
// Том без учёта регистра на macOS и Linux (круг 12h, С21): «Foo» и «foo» — один каталог. Проба — ближайшая существующая
// папка пути, в имени которой есть буквы с другим регистром: тот же объект под именем в другом регистре — регистр не
// различается. Такой папки нет (или она на другом устройстве) — «различает», как раньше. Кеш — по устройству (dev).
// Windows — не здесь: там fold() сворачивает регистр всегда
const caseCache = new Map<number, boolean>();
export function caseless(path: string): boolean {
  if (process.platform === "win32") return false;
  let p = resolve(path);
  let dev: number | null = null;
  for (;;) {
    let st: ReturnType<typeof statSync> | null = null;
    try { st = statSync(p); } catch { /* нет — выше */ }
    if (st) {
      dev ??= st.dev;
      if (st.dev !== dev) return false;
      const hit = caseCache.get(dev);
      if (hit !== undefined) return hit;
      const b = basename(p);
      const flipped = [...b].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
      if (flipped !== b) {
        let other: ReturnType<typeof statSync> | null = null;
        try { other = statSync(join(dirname(p), flipped)); } catch { /* нет — регистр различается */ }
        const answer = !!other && other.ino === st.ino && other.dev === st.dev;
        caseCache.set(dev, answer);
        return answer;
      }
    }
    const up = dirname(p);
    if (up === p) return false;
    p = up;
  }
}
// Пути равны с учётом регистра ОС: Windows — без регистра всегда; macOS и Linux — без регистра на томе, который его
// не различает (несуществующий хвост пути, набранный в другом регистре; С21)
export const sameFolded = (a: string, b: string) => fold(a) === fold(b) || (process.platform !== "win32" && a.toLowerCase() === b.toLowerCase() && caseless(a));
export const samePath = (a: string, b: string) => sameFolded(canonical(a), canonical(b));
// То же без отказа: путь, который не раскрывается (недоступный корень workspace — нет диска, ссылка в
// никуда), сравнивается как записан. Для корней и каталогов обхода, не для границ записи
export const sameKey = (a: string, b: string) => sameFolded(pathKey(a), pathKey(b));

// Own-файл MCP нужен ради keep (пропущенный сервер, записанный раньше), только если он уже записан
// miksy: на первом sync сохранять нечего, пустой файл лишь конфликтовал бы с файлом пользователя
export const keepOwn = (ctx: { keep?: string[]; ownedFiles: string[] } | undefined, abs: string) =>
  !!ctx?.keep?.length && ctx.ownedFiles.some((f) => fold(pathKey(f)) === fold(pathKey(abs)));

// Bun может кешировать os.homedir() до preload. Окружение имеет приоритет.
export function homeDir(): string {
  const home = (process.platform === "win32" ? process.env.USERPROFILE ?? process.env.HOME : process.env.HOME ?? process.env.USERPROFILE) || homedir();
  try { return canonical(home); }
  catch (e) { throw new Error(`домашний каталог ${slash(home)} не раскрывается: ${(e as Error).message}`); }
}

// Нет пути — false. Нет доступа к каталогу на пути (macOS, Linux) — ошибка, а не «нет пути»: иначе на Linux
// путь под закрытым каталогом молча считался несуществующим (realpath самого каталога проходит). На Windows
// «нет доступа» бывает у системных каталогов — там по-прежнему «нет пути»
const exists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (process.platform !== "win32" && (code === "EACCES" || code === "EPERM")) throw e;
    return false;
  }
};

// Кеш canonical на время одной команды, которая ничего не пишет (doctor, --dry-run; включает runCommand — круг 10k):
// одни и те же пути раскрываются тысячи раз. Только для таких команд: сама команда ни одной папки или ссылки не
// создаёт, не удаляет и не переносит — ответ (и «пути нет», и ошибка) до её конца не устаревает. Ключ — путь после
// resolve (рабочий каталог miksy не меняет). Пишущие команды кеша не получают: запись меняла бы ответы
let canonCache: Map<string, string | Error> | null = null;
export function cachePaths(on: boolean): Map<string, string | Error> | null {
  const was = canonCache;
  canonCache = on ? new Map() : null;
  return was;
}
export const restorePaths = (was: Map<string, string | Error> | null) => { canonCache = was; };

// Настоящий путь (realpath). Bun 1.4.3 на macOS и Linux не находит путь, в имени которого «\» (ENOENT; в 1.4.4
// исправлено, а 1.4.3 — минимальная версия miksy): тогда свой обход — realpath части до первого имени с «\», дальше по
// одному имени, ссылки — через readlink (он в 1.4.3 работает)
export function realPath(p: string): string {
  try { return realpathSync.native(p); }
  catch (e) {
    if (process.platform === "win32" || !p.includes("\\") || (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return realWalk(resolve(p), 0);
  }
}
export function realWalk(p: string, depth = 0): string {
  const segs = p.split("/").filter(Boolean);
  const i = segs.findIndex((s) => s.includes("\\"));
  if (i < 0) return realpathSync.native(p);
  let cur = realpathSync.native(`/${segs.slice(0, i).join("/")}`);
  for (const s of segs.slice(i)) {
    const next = cur === "/" ? `/${s}` : `${cur}/${s}`;
    if (!lstatSync(next).isSymbolicLink()) { cur = next; continue; }
    if (depth >= 40) throw Object.assign(new Error(`${next}: цикл симлинков`), { code: "ELOOP" });
    cur = realWalk(resolve(dirname(next), readlinkSync(next)), depth + 1);
  }
  return cur;
}

// Канонический путь: realpath ближайшего существующего предка + несуществующий остаток.
// Битый симлинк в пути — ошибка: куда он поведёт после создания цели, неизвестно
export function canonical(path: string): string {
  if (!canonCache) return canonicalNow(path);
  const key = resolve(path);
  let hit = canonCache.get(key);
  if (hit === undefined) {
    try { hit = canonicalNow(key); } catch (e) { hit = e as Error; }
    canonCache.set(key, hit);
  }
  if (hit instanceof Error) throw new Error(hit.message);
  return hit;
}

function canonicalNow(path: string): string {
  let p = resolve(path);
  const rest: string[] = [];
  let real: string;
  try {
    while (!exists(p)) {
      const up = dirname(p);
      if (up === p) break;
      rest.unshift(basename(p));
      p = up;
    }
    real = realPath(p);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(`${slash(p)}: ${code === "EACCES" || code === "EPERM" ? "нет доступа (права каталога)"
      : code === "ELOOP" ? "цикл симлинков"
      : code === "ENOENT" || code === "ENOTDIR" ? "симлинк указывает на несуществующий путь"
      : `путь не раскрывается (${code ?? "ошибка"})`}`);
  }
  return slash(rest.length ? join(real, ...rest) : real);
}

// Лежит ли path внутри root (или совпадает с ним). Без обращения к диску.
// На Windows relative() для другого диска возвращает абсолютный путь — это «снаружи»
export function inside(path: string, root: string): boolean {
  const rel = relative(fold(resolve(root)), fold(resolve(path)));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}

// null — путь (после раскрытия симлинков) внутри одного из корней; иначе причина отказа
export function escapes(path: string, ...roots: string[]): string | null {
  try {
    const real = canonical(path);
    // Корень, который не раскрыть (каталог проекта на диске, буквы которого больше нет), пропускается — проверка по
    // остальным: ~/.claude.json в домашнем каталоге при пропавшем диске проекта (выпуск 0.2.3, A1). Не раскрылся ни
    // один — причина, как раньше
    let resolved = 0, lastError: Error | null = null;
    if (roots.some((r) => { try { const c = canonical(r); resolved++; return inside(real, c); } catch (e) { lastError = e as Error; return false; } })) return null;
    if (!resolved && lastError) return (lastError as Error).message;
    const plain = slash(resolve(path));
    const where = roots.map(slash).join(" или ");
    return fold(real) === fold(plain) ? `путь вне ${where}` : `путь ведёт через симлинк в ${real} — вне ${where}`;
  } catch (e) {
    return (e as Error).message;
  }
}

// Для записи и удаления: ошибка, если путь вышел за корни
export function guard(path: string, ...roots: string[]) {
  const why = escapes(path, ...roots);
  if (why) throw new Error(`${path}: ${why} — не трогаю`);
}

// Относительный путь из адаптера или учёта: без .., без абсолютного начала и диска
export function safeRelative(p: string): boolean {
  const s = slash(p);
  return !!s && !isAbsolute(s) && !/^[A-Za-z]:/.test(s) && !s.split("/").some((x) => x === ".." || x === ".");
}
