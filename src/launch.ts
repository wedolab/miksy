// Доставка секретов MCP-серверу без значений в конфигах агента (Р1, вариант B′).
// Значения лежат только в local/secrets/<ИМЯ> (одна строка, доступ — только владельцу,
// src/secretfiles.ts). В конфиг агента попадает путь к сгенерированному скрипту:
// - stdio-сервер — обёртка: sh читает файлы секретов, export, exec сервера; .cmd (Windows) —
//   chcp 65001, set /p VAR=<файл, запуск сервера (cmd.exe остаётся родителем);
// - HTTP-сервер — helper заголовков (тот же sh/.cmd печатает JSON и завершается: Claude
//   headersHelper, Codex http_headers_helper), {file:путь} (opencode) или мост (src/bridge.ts):
//   stdio-сервер для агента, пересылающий запросы на HTTP с заголовками из файлов секретов.
// Скрипты — own-файлы base "local" (local/run/<агент>/<цель>/): учёт, clean и doctor — как у
// остальных файлов. Значений секретов скрипты не содержат: только имена и пути.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, win32 } from "node:path";
import type { RenderedFile, Target } from "./adapter";
import { fold, pathKey, slash, realPath } from "./paths";
import type { McpServer, Os } from "./types";
import { BRIDGE_RESET, bridgeEnv, type Part, parts, serverSecrets } from "./vars";
import { hasRef, TEAM_REF, teamVars } from "./teamdef";
import type { TeamDef } from "./adapter";

// Сочетание, которое этот способ доставки передать не может: сервер пропускается с сообщением
export class DeliveryError extends Error {}

// Как агенту запустить сервер: команда и аргументы
export type Run = { command: string; args: string[] };

export interface Launcher {
  os: Os;
  // Переносимая форма (MCP цели лежит в папке проекта, src/adapter.ts projectMcp): в конфиг агента идёт
  // «miksy mcp <агент> <место> <сервер>», путь обёртки этой машины команда находит сама (src/mcprun.ts)
  portable: boolean;
  run(s: McpServer, kind: "stdio" | "bridge"): Run; // запуск обёртки: путь или (portable) команда miksy
  runs(): number; // сколько серверов записано переносимо («miksy mcp …»)
  // Сервер с этим именем можно записать переносимо (цель переносимая, место и имя передаются команде miksy) — тогда
  // сервер, который на этой машине не запустится, всё равно идёт в файл проекта (круг 11b)
  canRun(name: string): boolean;
  notes: string[]; // предупреждения доставки (имя не передать команде miksy — записан путь этой машины)
  secretsDir: string; // абсолютный каталог файлов секретов
  secretPath(name: string): string; // абсолютный путь файла секрета (прямые слэши)
  stdio(s: McpServer): string; // путь обёртки для command
  helper(s: McpServer): string; // строка-команда helper-а заголовков для shell агента (helperCommand)
  bridge(s: McpServer): string; // путь обёртки моста для command
  files(): RenderedFile[]; // сгенерированные скрипты (по одному на сервер и способ)
  kept(name: string): RenderedFile[]; // уже записанные скрипты сервера (keep): как лежат на диске
  // Сервер команды (круг 12s): справка запуска в каталоге места проекта и команда «miksy mcp …» (src/teammcp.ts)
  team(s: McpServer): Run;
}

export interface LaunchOptions {
  os: Os;
  local: string; // каталог local/ конфигурации
  agent: string;
  target: Target;
  bun: string; // исполняемый файл Bun для моста
  engine: string; // каталог движка (src/bridge.ts)
  portable?: string; // место цели в дереве (target.rel): обёртки — по нему, в конфиг — команда miksy
  // Переносимая форма невозможна (место в дереве есть у двух корней — miksy mcp не различил бы их): почему; в
  // конфиг — пути этой машины с этим предупреждением
  portableBlocked?: string;
  // Место проектной цели в дереве — для серверов команды (у любого агента запуск через miksy mcp, круг 12s)
  place?: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

// Имя файла из имени сервера/цели: только безопасные символы; изменённое — с хешем (без коллизий)
function safeName(s: string): string {
  const clean = s.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_").slice(0, 60) || "_";
  return clean === s ? s : `${clean}-${sha(s).slice(0, 6)}`;
}

// Способ доставки — часть имени скрипта: stdio-сервер «x-headers» и helper сервера «x» не совпадут
type Kind = "stdio" | "headers" | "bridge";
// Имя скрипта сервера: читаемая часть и хеш точного имени (с регистром) и способа — «GitHub» и «github»
// различаются и на файловой системе без учёта регистра
export function scriptName(server: string, kind: Kind): string {
  const clean = server.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_").slice(0, 40) || "_";
  return `${clean}-${kind}-${sha(`${kind}\0${server}`).slice(0, 8)}`;
}
// Причина, по которой сервер на этой машине не запускается (круг 11b): рядом с обёрткой, вместо неё
export const reasonName = (server: string, kind: "stdio" | "bridge") => `${scriptName(server, kind)}.json`;
// Справка запуска сервера команды (круг 12s): что запускать — читает miksy mcp
export const teamName = (server: string) => `${scriptName(server, "stdio")}.team.json`;
// Обёртка .cmd сервера команды (Windows, круг 12x): её выполняет шим miksy.cmd, когда проверки miksy mcp-path пройдены
export const teamCmdName = (server: string) => `${scriptName(server, "stdio")}.team.cmd`;

// Аргументы моста сервера команды (круг 12v) после пути Bun: значения адреса и заголовков — переменными окружения моста
// MIKSY_TEAM_URL, MIKSY_TEAM_H<i> (не аргументами: их видно в списке процессов). Общие для runTeam (src/teamrun.ts) и
// обёртки .cmd (teamCmd)
export function teamBridgeArgs(engine: string, server: string, found: TeamDef, rel: string, headerNames: string[]): string[] {
  return ["--no-env-file", `--config=${join(engine, "src", "bridge.bunfig.toml")}`, join(engine, "src", "bridge.ts"), "--name", server,
    "--label", found.url!.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#][\s\S]*$/, "").replace(/^[\s\S]*@/, ""),
    "--auth-hint", `проверьте значения переменных окружения ${teamVars(found).join(", ") || "сервера"} (их берёт сервер команды из ${rel})`,
    "--url", "{env:MIKSY_TEAM_URL}", ...headerNames.flatMap((k, i) => ["--header", `${k}={env:MIKSY_TEAM_H${i}}`])];
}
// Флаг вида в команде miksy mcp; у имени со stdio- и HTTP-вариантами (anyKind) его нет — файл проекта одинаков на всех ОС
const flag = (s: McpServer, kind: "stdio" | "bridge") => (kind === "bridge" && !s.anyKind ? ["--bridge"] : []);
// Имена до фазы 2г-2 (без хеша): обёртки сохранённых keep-ом серверов, записанные раньше
const legacyNames = (server: string) => [safeName(server), `${safeName(server)}-headers`, `${safeName(server)}-bridge`];

// Каталог скриптов цели: global или <имя каталога проекта>-<хеш пути>
export function targetSlug(target: Target): string {
  if (target.scope === "global") return "global";
  return `${safeName(basename(target.dir)).slice(0, 40)}-${sha(fold(pathKey(target.dir))).slice(0, 8)}`;
}

// Каталог обёрток переносимой цели — по месту в дереве (одинаково на машинах с одной tree), а не по
// абсолютному пути: команда miksy mcp находит его по аргументам без корней и machine.yaml
export function placeSlug(rel: string): string {
  return `${safeName(rel.slice(rel.lastIndexOf("/") + 1)).slice(0, 40)}-${sha(`tree\0${fold(rel)}`).slice(0, 8)}`;
}

// Знаки, которые доходят до miksy одинаково через любой запуск агента (Rust/Go/cross-spawn → miksy.cmd через
// cmd.exe на Windows, sh на macOS и Linux) и в строке helper-а в двойных кавычках: буквы, цифры, пробел, . _ - / + , @
export const portableName = (s: string) => /^[\p{L}\p{N}._\- /+,@]+$/u.test(s) && !s.startsWith("-");

export { BRIDGE_RESET };

// Bun для обёрток моста. process.execPath — реальный путь: у Homebrew/scoop в нём версия
// (…/Cellar/bun/1.4.3/bin/bun, …\scoop\apps\bun\1.3.14\bun.exe), после обновления Bun такой путь
// пропадает и мосты падают. Берётся путь без версии, который ведёт на тот же файл: bun из PATH,
// ~/.bun/bin, scoop current, <prefix>/bin Homebrew; иначе — как есть
export function stableBun(exec: string, candidates = bunCandidates(exec)): string {
  const key = (p: string) => { try { return fold(slash(realPath(p))); } catch { return null; } };
  const target = key(exec);
  if (!target) return exec;
  return candidates.find((c) => c && key(c) === target) ?? exec;
}
function bunCandidates(exec: string): string[] {
  const exe = process.platform === "win32" ? "bun.exe" : "bun";
  return [...new Set([Bun.which("bun") ?? "", join(homedir(), ".bun", "bin", exe),
    exec.replace(/([\\/]apps[\\/]bun[\\/])[^\\/]+(?=[\\/])/i, "$1current"),
    exec.replace(/[\\/]Cellar[\\/]bun[\\/][^\\/]+[\\/]bin[\\/]bun$/, "/bin/bun")])].filter((c) => c && c !== exec);
}

// ---- sh ----

const shq = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
const shExpr = (p: Part[], esc: (s: string) => string = (s) => s) =>
  p.map((x) => (typeof x === "string" ? shq(esc(x)) : `"$h_${x.secret}"`)).join("") || "''";
// Текст комментария sh: без управляющих символов (перевод строки в имени каталога начал бы команду)
const shComment = (s: string) => s.replace(/[\x00-\x1f\x7f]/g, "_");

function shPreamble(title: string, dir: string, names: string[], read: string[]): string[] {
  const lines = ["#!/bin/sh", `# Сгенерировано miksy: ${shComment(title)}. Не править — miksy sync перезапишет.`];
  if (!names.length) return lines;
  lines.push(`d=${shq(dir)}`, `for n in ${names.join(" ")}; do`,
    `  [ -r "$d/$n" ] || { echo "miksy: нет файла секрета $n ($d/$n) — выполните miksy sync" >&2; exit 1; }`, "done");
  for (const n of read) lines.push(`IFS= read -r h_${n} < "$d/${n}"`);
  return lines;
}

// ---- cmd ----

// Текст внутри "…" строки .cmd: %VAR% раскрывается до разбора (поэтому %% — литерал), внутри кавычек
// & | < > ^ ( ) — литералы; " внутри переключил бы кавычки и открыл спецсимволы — не допускается
function cmdText(s: string, what: string): string {
  if (s.includes('"')) throw new DeliveryError(`${what} содержит " — в .cmd-обёртке Windows не передаётся`);
  if (/[\r\n\u0000]/.test(s)) throw new DeliveryError(`${what} содержит перевод строки`);
  return s.replaceAll("%", "%%");
}
// Копия секрета в .cmd — h.<ИМЯ>: точки нет ни в имени секрета, ни в имени переменной слоя (ENV_NAME),
// поэтому копии не пересекаются с переменными сервера и служебными (cmd не различает регистр)
const cmdVar = (n: string) => `h.${n}`;
const cmdPart = (p: Part[], what: string) => p.map((x) => (typeof x === "string" ? cmdText(x, what) : `%${cmdVar(x.secret)}%`)).join("");
// Аргумент: в кавычках; обратные слэши в конце удваиваются (иначе \" — литеральная кавычка для CRT)
function cmdArg(p: Part[], what: string): string {
  const body = cmdPart(p, what);
  const last = p[p.length - 1];
  return `"${typeof last === "string" ? body.replace(/(\\+)$/, "$1$1") : body}"`;
}
// Команда: путь — с обратными слэшами; в кавычках, если есть что-то кроме простых символов
function cmdCommand(c: string): string {
  const p = /[\\/]/.test(c) ? c.replaceAll("/", "\\") : c;
  return /^[A-Za-z0-9_.:\\-]+$/.test(p) ? p : `"${cmdText(p, `command ${c}`)}"`;
}
const label = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");

// Строка-команда helper-а заголовков: агент выполняет её shell-ом — Claude `shell: true` (sh -c;
// Windows — cmd /d /s /c "…"), Codex — sh -c / %COMSPEC% /Q /D /C "…". Путь — данные, не код:
// sh — целиком в '…' ('\'' для '); cmd — всегда в "…" (& | < > ^ ( ) — литералы), а % и ! — вне
// кавычек с ^ ("…"^%"…"): %ИМЯ% раскрывается и внутри кавычек
export function helperCommand(path: string, os: Os): string {
  if (os !== "windows") return shq(path);
  if (/["\r\n]/.test(path)) throw new DeliveryError(`путь helper-а содержит " или перевод строки — в строке-команде cmd не передаётся`);
  return `"${path.replace(/[%!]/g, (c) => `"^${c}"`)}"`;
}
// Текст комментария rem: без % (раскрывается и в rem) и спецсимволов
const remText = (s: string) => s.replace(/[%"^&|<>!\r\n]/g, "_");

// setlocal DisableDelayedExpansion: ! в путях и тексте — литерал, даже если отложенное раскрытие
// включено в реестре (DelayedExpansion) или cmd запущен с /V:ON
function cmdPreamble(title: string, dir: string, names: string[], whole: Map<string, string>, read: string[]): string[] {
  const d = cmdText(dir.replaceAll("/", "\\"), "каталог секретов");
  const lines = ["@chcp 65001 >nul", "@echo off", "setlocal DisableDelayedExpansion", `rem Сгенерировано miksy: ${remText(title)}. Не править - miksy sync перезапишет.`];
  for (const n of names) lines.push(`if not exist "${d}\\${n}" goto missing`);
  // Переменная окружения целиком из секрета — прямо set /p: значение не разбирается cmd вовсе
  for (const [env, n] of whole) lines.push(`set "${env}="`, `set /p ${env}=<"${d}\\${n}"`);
  for (const n of read) lines.push(`set "${cmdVar(n)}="`, `set /p ${cmdVar(n)}=<"${d}\\${n}"`);
  return lines;
}
function cmdMissing(server: string, dir: string, names: string[]): string[] {
  if (!names.length) return [];
  return [":missing", `echo miksy: нет файла секрета для MCP-сервера ${label(server)} (${names.join(", ")}) в "${cmdText(dir.replaceAll("/", "\\"), "каталог секретов")}" - выполните miksy sync 1>&2`, "exit /b 1"];
}

// Обёртка .cmd сервера команды (Windows, круг 12x): то же, что делает runTeam (src/teamrun.ts) после проверок, но без
// Bun — её выполняет шим miksy.cmd тем же cmd.exe. Проверки (хеш одобренного, переменные заданы, команда та же, значения
// без " и \ в конце) делает miksy mcp-path до запуска; строка «rem miksy-team <хеш>» — для какого определения записана.
// Ссылки ${X} и ${X:-d} — сначала во временные miksy.r<i> из исходного окружения (как expandDef: все сразу), затем
// окружение сервера и командная строка из них; временные очищаются в строке запуска (%…% уже раскрыты при её разборе).
// %X% внутри "…" — значение не разбирается cmd (без " в нём — проверка mcp-path); отложенное раскрытие выключено — !
// литерал (и в вызываемом .cmd, например npx.cmd, — оно ему передалось бы). Не выразить — DeliveryError (Bun, как раньше)
export function teamCmd(server: string, t: NonNullable<McpServer["team"]>, o: { bun: string; engine: string; runDir: string }): string {
  const d = t.def!;
  const temps = new Map<string, number>();
  const pre: string[] = [];
  const text = (s: string, what: string): string => {
    let out = "", at = 0;
    for (const m of s.matchAll(TEAM_REF)) {
      out += cmdText(s.slice(at, m.index), what);
      at = m.index! + m[0].length;
      const key = `${m[1]}\0${m[2] ?? "\u0001"}`;
      let i = temps.get(key);
      if (i === undefined) {
        i = temps.size;
        temps.set(key, i);
        if (m[2] === undefined) pre.push(`set "miksy.r${i}=%${m[1]}%"`);
        else pre.push(`set "miksy.r${i}=${cmdText(m[2], what)}"`, `if defined ${m[1]} set "miksy.r${i}=%${m[1]}%"`);
      }
      out += `%miksy.r${i}%`;
    }
    return out + cmdText(s.slice(at), what);
  };
  // Аргумент в "…": \ в конце литерала удваивается (иначе \" — кавычка для разбора аргументов программы); значение
  // переменной с \ в конце mcp-path не пропускает
  const arg = (s: string, what: string) => `"${text(s, what).replace(/(\\+)$/, "$1$1")}"`;
  const lit = (s: string, what: string) => `"${cmdText(s, what).replace(/(\\+)$/, "$1$1")}"`;
  const head = ["@chcp 65001 >nul", "@echo off", "setlocal DisableDelayedExpansion",
    `rem Сгенерировано miksy: сервер команды ${remText(server)}. Не править - miksy sync перезапишет.`, `rem miksy-team ${t.hash}`];
  const body: string[] = [];
  let run: string;
  if (d.url !== undefined) {
    const rel = win32.relative(t.dir, t.source).replaceAll("\\", "/");
    for (const k of BRIDGE_RESET) body.push(`set "${k}="`);
    body.push(`set "MIKSY_TEAM_URL=${text(d.url, "адрес")}"`);
    Object.entries(d.headers ?? {}).forEach(([k, v], i) => body.push(`set "MIKSY_TEAM_H${i}=${text(v, `заголовок ${k}`)}"`));
    body.push(`cd /d "${cmdText(o.runDir, "каталог запуска")}" || exit /b 1`);
    run = [cmdCommand(o.bun), ...teamBridgeArgs(o.engine, server, d, rel, Object.keys(d.headers ?? {})).map((a, i) => lit(a, `аргумент моста ${i + 1}`))].join(" ");
  } else {
    if (!t.exe) throw new DeliveryError(hasRef(d.command) ? "команда задана переменной окружения" : "команда не найдена при sync");
    if (d.cwd !== undefined && hasRef(d.cwd)) throw new DeliveryError("каталог запуска задан переменной окружения");
    for (const [k, v] of Object.entries(d.env ?? {})) {
      if (!ENV_NAME.test(k)) throw new DeliveryError(`имя переменной окружения «${k}» недопустимо для обёртки`);
      body.push(`set "${k}=${text(v, `env ${k}`)}"`);
    }
    const cwd = d.cwd ? win32.resolve(t.dir, d.cwd) : t.dir;
    body.push(`cd /d "${cmdText(cwd.replaceAll("/", "\\"), "каталог запуска")}" || exit /b 1`);
    run = [`"${cmdText(t.exe.replaceAll("/", "\\"), "команда")}"`, ...(d.args ?? []).map((a, i) => arg(a, `аргумент ${i + 1}`))].join(" ");
  }
  const clear = [...temps.values()].map((i) => `set "miksy.r${i}=" & `).join("");
  return [...head, ...pre, ...body, `${clear}${run}`, "exit /b"].join("\r\n") + "\r\n";
}

// ---- генераторы ----

export function createLauncher(o: LaunchOptions): Launcher {
  const win = o.os === "windows";
  const secretsDir = slash(join(o.local, "secrets"));
  const notes: string[] = [];
  // Переносимая форма — только для имён, которые доходят до miksy без искажений; иначе путь этой машины
  const placeOk = o.portable !== undefined && portableName(o.portable) && !o.portableBlocked;
  const LIMIT = "содержит знаки, которые нельзя передать команде miksy одинаково на всех ОС (можно буквы, цифры, пробел и . _ - / + , @; не в начале -)";
  const SHARED = "если папка проекта общая с другой машиной, там будет конфликт файлов miksy";
  const placeNote = o.portableBlocked
    ? `${o.portableBlocked} — в файл проекта записаны пути этой машины: ${SHARED}`
    : `путь проекта «${o.portable}» ${LIMIT} — в файл проекта записаны пути этой машины: ${SHARED}. Чтобы его не было, переименуйте папку`;
  const legacyRel = `run/${safeName(o.agent)}/${targetSlug(o.target)}`;
  const runRel = placeOk ? `run/${safeName(o.agent)}/${placeSlug(o.portable!)}` : legacyRel;
  const made = new Map<string, RenderedFile>();
  const where = o.target.scope === "global" ? "глобально" : o.target.rel || o.target.dir;
  const native = (rel: string) => {
    const p = slash(join(o.local, rel));
    return win ? p.replaceAll("/", "\\") : p;
  };
  const put = (file: string, content: string, executable = true) => {
    const rel = `${runRel}/${file}`;
    // Файловая система может не различать регистр: два разных скрипта — никогда в один файл
    const clash = made.get(fold(rel));
    if (clash && clash.mode === "own" && clash.content !== content) throw new Error(`${rel}: два разных скрипта получили одно имя файла (ошибка miksy)`);
    made.set(fold(rel), { base: "local", path: rel, mode: "own", content, ...(executable && { executable: true }) });
    return native(rel);
  };

  // Обёртка: env и argv из частей; check — какие файлы секретов обязаны существовать; reset —
  // переменные окружения, которые снять до env слоя; cwd — каталог запуска
  const wrapper = (s: McpServer, file: string, title: string, argv: string[], env: Record<string, string>, check: string[], o: { reset?: string[]; cwd?: string } = {}) => {
    for (const k of Object.keys(env)) if (!ENV_NAME.test(k)) throw new DeliveryError(`имя переменной окружения «${k}» недопустимо для обёртки`);
    const envParts = Object.entries(env).map(([k, v]) => [k, parts(v)] as const);
    const argParts = argv.map(parts);
    const names = [...new Set([...check, ...serverSecrets({ name: s.name, args: argv, env })])];
    if (parts(argv[0]).some((x) => typeof x !== "string")) throw new DeliveryError("секрет в command не поддерживается");
    if (!win) {
      const read = names.filter((n) => serverSecrets({ name: s.name, args: argv, env }).includes(n));
      const lines = shPreamble(title, secretsDir, names, read);
      if (o.cwd) lines.push(`cd ${shq(o.cwd)} || exit 1`);
      if (o.reset?.length) lines.push(`unset ${o.reset.join(" ")}`);
      for (const [k, p] of envParts) lines.push(`${k}=${shExpr(p)}; export ${k}`);
      lines.push(`exec ${shq(argv[0])} ${argParts.slice(1).map((p) => shExpr(p)).join(" ")}${argv.length > 1 ? " " : ""}"$@"`);
      return put(`${file}.sh`, lines.join("\n") + "\n");
    }
    const whole = new Map<string, string>();
    for (const [k, p] of envParts) if (p.length === 1 && typeof p[0] !== "string") whole.set(k, p[0].secret);
    const read = names.filter((n) => argParts.some((p) => p.some((x) => typeof x !== "string" && x.secret === n))
      || envParts.some(([k, p]) => !whole.has(k) && p.some((x) => typeof x !== "string" && x.secret === n)));
    const lines = cmdPreamble(title, secretsDir, names, whole, read);
    if (o.cwd) lines.push(`cd /d "${cmdText(o.cwd.replaceAll("/", "\\"), "каталог запуска")}" || exit /b 1`);
    // cmd не различает регистр: HTTPS_PROXY и https_proxy — одна переменная
    for (const k of o.reset ?? []) if (!Object.keys(env).some((e) => e.toLowerCase() === k.toLowerCase())) lines.push(`set "${k}="`);
    for (const [k, p] of envParts) if (!whole.has(k)) lines.push(`set "${k}=${cmdPart(p, `env ${k}`)}"`);
    // Внутренние копии секретов очищаются в той же строке: %h.…% уже раскрыты при её разборе
    const clear = read.map((n) => `set "${cmdVar(n)}=" & `).join("");
    lines.push(`${clear}${cmdCommand(argv[0])}${argParts.slice(1).map((p, i) => " " + cmdArg(p, `аргумент ${i + 1}`)).join("")} %*`, "exit /b");
    lines.push(...cmdMissing(s.name, secretsDir, names));
    return put(`${file}.cmd`, lines.join("\r\n") + "\r\n");
  };

  const portableFor = (s: McpServer) => {
    if (o.portable === undefined) return false;
    const note = !placeOk ? placeNote : portableName(s.name) ? null
      : `mcp ${s.name}: имя сервера ${LIMIT} — в файл проекта записан путь этой машины: ${SHARED}. Чтобы его не было, переименуйте сервер в слое`;
    if (note === null) return true;
    if (!notes.includes(note)) notes.push(note);
    return false;
  };
  let runs = 0;
  const self: Launcher = {
    os: o.os,
    runs: () => runs,
    canRun: (name: string) => placeOk && portableName(name),
    portable: o.portable !== undefined,
    notes,
    run(s: McpServer, kind: "stdio" | "bridge"): Run {
      if (s.unavailable) {
        // Не запустится на этой машине: вместо обёртки — причина рядом с ней (miksy mcp ответит ею агенту). Без
        // переносимой формы записать нечего — сервер пропускается, как раньше
        if (!portableFor(s)) throw new DeliveryError(s.unavailable.why);
        put(reasonName(s.name, kind), JSON.stringify({ server: s.name, why: s.unavailable.why, ...(s.unavailable.quiet && { quiet: true }) }, null, 2) + "\n", false);
        if (!s.unavailable.quiet) notes.push(`mcp ${s.name}: на этой машине не запустится — ${s.unavailable.why}. В файле проекта он есть: агент при запуске покажет эту причину`);
        runs++;
        return { command: "miksy", args: ["mcp", o.agent, o.portable!, s.name, ...flag(s, kind)] };
      }
      const path = kind === "stdio" ? self.stdio(s) : self.bridge(s);
      if (!portableFor(s)) return { command: path, args: [] };
      runs++;
      return { command: "miksy", args: ["mcp", o.agent, o.portable!, s.name, ...flag(s, kind)] };
    },
    secretsDir,
    secretPath: (n) => `${secretsDir}/${n}`,
    stdio(s) {
      if (!s.command) throw new DeliveryError("нет command");
      return wrapper(s, scriptName(s.name, "stdio"), `MCP-сервер ${s.name} (${o.agent}, ${where})`, [s.command, ...(s.args ?? [])], s.env ?? {}, []);
    },
    helper(s) {
      const headers = Object.entries(s.headers ?? {});
      for (const [k, v] of headers) {
        if (!HEADER_NAME.test(k)) throw new DeliveryError(`имя заголовка «${k}» недопустимо`);
        if (parts(v).some((x) => typeof x === "string" && /[^\x20-\x7e]/.test(x))) throw new DeliveryError(`заголовок ${k}: значение HTTP-заголовка — только ASCII`);
      }
      const names = serverSecrets({ name: s.name, headers: s.headers });
      const title = `заголовки MCP-сервера ${s.name} (${o.agent}, ${where})`;
      const file = scriptName(s.name, "headers");
      // JSON целиком из частей: текст JSON-экранируется при генерации; значения секретов проверены
      // ядром (ASCII, без " и \), подставляются как есть
      // escText — для текста значений (cmd: без "), структура JSON — как есть
      const json = (escText: (t: string) => string): Part[] => {
        const body: Part[] = [];
        headers.forEach(([k, v], i) => body.push(`${i ? "," : "{"}"${k}":"`, ...parts(v).map((x) => (typeof x === "string" ? escText(JSON.stringify(x).slice(1, -1)) : x)), '"'));
        body.push(headers.length ? "}" : "{}");
        return body.reduce<Part[]>((acc, x) => {
          if (typeof x === "string" && typeof acc[acc.length - 1] === "string") acc[acc.length - 1] += x;
          else acc.push(x);
          return acc;
        }, []);
      };
      let path: string;
      if (!win) {
        const lines = shPreamble(title, secretsDir, names, names);
        lines.push(`printf '%s\n' ${shExpr(json((t) => t))}`);
        path = put(`${file}.sh`, lines.join("\n") + "\n");
      } else {
        // helper запускается в консоли агента (Codex — %COMSPEC% /C), а не в своей: chcp изменил бы
        // кодовую страницу терминала пользователя. Скрипт — ASCII; путь с не-ASCII — chcp 65001 на
        // время чтения и возврат прежней страницы
        const d = cmdText(secretsDir.replaceAll("/", "\\"), "каталог секретов");
        const utf8 = /[^\x00-\x7f]/.test(d);
        // Прежняя страница — числом (set /a) в служебной miksy_cp: копии секретов — h.<ИМЯ>, не совпадут
        const restore = utf8 ? ["if %miksy_cp% GTR 0 chcp %miksy_cp% >nul"] : [];
        const lines = ["@echo off", "setlocal DisableDelayedExpansion",
          ...(utf8 ? ["set /a miksy_cp=0", `for /f "tokens=2 delims=:." %%c in ('chcp') do set /a "miksy_cp=%%c" >nul 2>&1`, "chcp 65001 >nul"] : []),
          `rem miksy: headers helper for MCP server ${label(s.name)}. Do not edit - miksy sync overwrites it.`];
        for (const n of names) lines.push(`if not exist "${d}\\${n}" goto missing`);
        for (const n of names) lines.push(`set "${cmdVar(n)}="`, `set /p ${cmdVar(n)}=<"${d}\\${n}"`);
        // Значения внутри "…" JSON — в кавычках cmd: & | < > ^ литералы; % удваивается; " в тексте
        // значения (\" после JSON-экранирования) переключил бы кавычки — отказ
        const noQuote = (t: string) => (t.includes('"') ? cmdText(t, "значение заголовка") : t);
        const echo = json(noQuote).map((x) => (typeof x === "string" ? x.replaceAll("%", "%%") : `%${cmdVar(x.secret)}%`)).join("");
        lines.push(`echo ${echo}`, ...restore, "exit /b 0");
        if (names.length) lines.push(":missing", `echo miksy: secret file missing for MCP server ${label(s.name)} (${names.join(", ")}) - run miksy sync 1>&2`, ...restore, "exit /b 1");
        path = put(`${file}.cmd`, lines.join("\r\n") + "\r\n");
      }
      return helperCommand(path, o.os);
    },
    bridge(s) {
      if (!s.url) throw new DeliveryError("нет url");
      // Мосту — шаблоны {secret:ИМЯ}: значения он читает из файлов сам, обёртка проверяет их наличие
      const tpl = (v: string) => parts(v).map((x) => (typeof x === "string" ? x : `{secret:${x.secret}}`)).join("");
      const names = serverSecrets(s);
      // Bun без .env и bunfig.toml каталога сессии (пустой конфиг движка), из каталога секретов
      const argv = [o.bun, "--no-env-file", `--config=${slash(join(o.engine, "src", "bridge.bunfig.toml"))}`, slash(join(o.engine, "src", "bridge.ts")),
        "--name", s.name, "--secrets", secretsDir, "--url", tpl(s.url),
        ...Object.entries(s.headers ?? {}).flatMap(([k, v]) => {
          if (!HEADER_NAME.test(k)) throw new DeliveryError(`имя заголовка «${k}» недопустимо`);
          return ["--header", `${k}=${tpl(v)}`];
        })];
      // Прокси/TLS — только заданные в env сервера в слое; остальной env HTTP-сервера мосту не нужен
      const env = Object.fromEntries(Object.entries(s.env ?? {}).filter(([k]) => bridgeEnv(k)));
      return wrapper(s, scriptName(s.name, "bridge"), `мост MCP-сервера ${s.name} (${o.agent}, ${where})`, argv, env, names, { reset: BRIDGE_RESET, cwd: secretsDir });
    },
    team(s) {
      if (o.place === undefined || !s.team) throw new DeliveryError("сервер команды — только в проекте");
      const rel = `run/${safeName(o.agent)}/${placeSlug(o.place)}/${teamName(s.name)}`;
      const t = s.team;
      // Windows (круг 12x): обёртка .cmd, которую шим выполнит сам, без Bun рядом с сервером. Не выразить в cmd — Bun ждёт
      // сервер, как раньше (заметка)
      let cmd: string | null = null;
      if (win && t.def) {
        try { cmd = teamCmd(s.name, t, { bun: o.bun, engine: o.engine, runDir: native(rel.slice(0, rel.lastIndexOf("/"))) }); }
        catch (e) {
          if (!(e instanceof DeliveryError)) throw e;
          notes.push(`mcp ${s.name}: сервер команды на Windows запускается через Bun miksy, который ждёт сервер всю сессию — ${e.message}`);
        }
      }
      const content = JSON.stringify({ server: s.name, source: t.source, reader: t.reader, hash: t.hash, dir: t.dir, ...(cmd !== null && t.exe && { exe: t.exe.replaceAll("/", "\\") }) }, null, 2) + "\n";
      const one = (path: string, text: string) => {
        const clash = made.get(fold(path));
        if (clash && clash.mode === "own" && clash.content !== text) throw new Error(`${path}: два разных файла получили одно имя (ошибка miksy)`);
        made.set(fold(path), { base: "local", path, mode: "own", content: text });
      };
      one(rel, content);
      if (cmd !== null) one(rel.replace(/\.team\.json$/, ".team.cmd"), cmd);
      runs++;
      return { command: "miksy", args: ["mcp", o.agent, o.place, s.name] };
    },
    files: () => [...made.values()],
    kept(name) {
      // Записанное раньше определение может ссылаться на каталог по абсолютному пути (до переносимой формы)
      return [...new Set([runRel, legacyRel])].flatMap((dir) => [...(["stdio", "headers", "bridge"] as const).map((k) => scriptName(name, k)), ...legacyNames(name)].flatMap((f) => [".sh", ".cmd"].map((e) => `${dir}/${f}${e}`)))
        .filter((rel) => existsSync(join(o.local, rel)))
        .map((rel) => ({ base: "local" as const, path: rel, mode: "own" as const, content: readFileSync(join(o.local, rel), "utf8"), executable: true }));
    },
  };
  return self;
}

// Как агент получит сервер: без секретов — как есть; stdio — обёрткой; HTTP — штатным механизмом
// агента (http: helper заголовков, {file:} или мост); секрет в URL — только мост
export type Delivered =
  | { kind: "plain"; server: McpServer }
  | { kind: "stdio"; command: string; args: string[]; portable?: boolean }
  | { kind: "helper"; url: string; helper: string }
  | { kind: "file"; url: string; headers: Record<string, string> };

export function deliver(s: McpServer, launch: Launcher | undefined, http: "helper" | "file" | "bridge"): Delivered {
  // Сервер команды (круг 12s): HTTP — как есть (ссылок и секретов в нём нет), stdio — запуск через miksy mcp
  if (s.team) {
    // HTTP с заголовком со ссылкой (круг 12v) — мостом через miksy mcp, как stdio; остальной HTTP — как есть (адрес уже в
    // форме агента)
    if (s.url && !s.team.bridge) return { kind: "plain", server: s };
    if (!launch) throw new DeliveryError("сервер команды без доставки (ошибка вызова адаптера)");
    return { kind: "stdio", ...launch.team(s), portable: true };
  }
  const stdio = (kind: "stdio" | "bridge"): Delivered => {
    const r = launch!.run(s, kind);
    return { kind: "stdio", ...r, ...(r.command === "miksy" && { portable: true }) };
  };
  // Переносимая цель (круг 11b): сервер, который на этой машине не запустится (unavailable), и сервер, у имени которого
  // есть вариант для отдельной ОС (perOs), — всегда через miksy, как на машине, где он работает: файл проекта одинаков.
  // HTTP — способом моста (на этой машине — причина вместо обёртки, src/mcprun.ts). Обёртка не передаёт значение
  // работающего сервера (кавычка в аргументе .cmd и т. п.) — как в случае ниже: без секрета — как есть, с заметкой
  if (launch?.portable && (s.unavailable || s.perOs)) {
    try { return stdio(s.url ? "bridge" : "stdio"); }
    catch (e) {
      if (!(e instanceof DeliveryError) || s.unavailable || serverSecrets(s).length) throw e;
      launch.notes.push(`mcp ${s.name}: ${e.message} — сервер записан в файл проекта как есть${s.machineVars?.length ? " (со значениями этой машины)" : ""}: если папка проекта общая с машиной на другой ОС, там будет конфликт файлов miksy`);
      return { kind: "plain", server: s };
    }
  }
  if (!serverSecrets(s).length) {
    // Переносимая цель: подставленные пути и переменные машины — тоже через обёртку (в файле проекта — без них): stdio —
    // обёрткой, HTTP (переменная в url или заголовке) — мостом.
    // Обёртка не передаёт значение (кавычка в аргументе .cmd и т. п.) — как раньше, значения этой машины в файле
    if (launch?.portable && s.machineVars?.length) {
      try { return stdio(s.url ? "bridge" : "stdio"); }
      catch (e) {
        if (!(e instanceof DeliveryError)) throw e;
        launch.notes.push(`mcp ${s.name}: ${e.message} — сервер записан в файл проекта со значениями этой машины, как раньше: если папка проекта общая с другой машиной, там будет конфликт файлов miksy`);
      }
    }
    return { kind: "plain", server: s };
  }
  if (!launch) throw new DeliveryError("секрет без доставки (ошибка вызова адаптера)");
  if (!s.url) return stdio("stdio");
  const inUrl = parts(s.url).some((x) => typeof x !== "string");
  // Переносимая цель — мост и для секрета в заголовке: helper и {file:} ссылались бы на файлы этой машины
  if (inUrl || http === "bridge" || launch.portable) return stdio("bridge");
  if (http === "helper") return { kind: "helper", url: s.url, helper: launch.helper(s) };
  const headers = Object.fromEntries(Object.entries(s.headers ?? {}).map(([k, v]) =>
    [k, parts(v).map((x) => (typeof x === "string" ? x : `{file:${launch.secretPath(x.secret)}}`)).join("")]));
  return { kind: "file", url: s.url, headers };
}

// Серверы цели в формате агента. Сочетание, которое агент получить не может (DeliveryError), —
// пропуск сервера с сообщением; skip для агента — сообщение, как раньше
export function nativeServers(
  mcp: { item: McpServer }[],
  agent: string,
  native: (s: McpServer, launch?: Launcher) => Record<string, unknown> | null,
  launch: Launcher | undefined,
  warnings: string[],
): Record<string, Record<string, unknown>> {
  const out = Object.fromEntries(mcp.flatMap(({ item }) => {
    try {
      const n = native(item, launch);
      if (!n) warnings.push(`mcp ${item.name}: для ${agent} указан skip`);
      return n ? [[item.name, n]] : [];
    } catch (e) {
      if (!(e instanceof DeliveryError)) throw e;
      warnings.push(`mcp ${item.name}: ${e.message} — сервер пропущен (значение секрета в конфиг не пишется)`);
      return [];
    }
  }));
  for (const n of launch?.notes ?? []) if (!warnings.includes(n)) warnings.push(n);
  return out;
}
