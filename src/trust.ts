import { createHash } from "node:crypto";
import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Action } from "./apply";
import type { Inspected, RenderResult, Target, TrustSpec } from "./adapter";
import type { Machine } from "./types";
import type { ForgottenMark, Manifest, TargetState } from "./manifest";
import { emptyState, isReplaced, markReplaced, sha, writeAtomic } from "./manifest";
export { isReplaced };
import { canonical, fold, pathKey, quoteArg, slash } from "./paths";
import { protectedBy, trackedPaths } from "./git";
import { escapes } from "./bounds";
import { configRoot } from "./load";
import { parseToml, removeField, removeTables, tableSections, tomlValue } from "./toml";
import { type Move, movePath } from "./relocate";
import { ADAPTERS } from "./agents";
import { homePath, homeRoots } from "./agentdirs";

// Политика доверия проектов (решение 2026-10-27). Miksy — единственный «диалог доверия» (Zed его не
// показывает): по умолчанию доверие агентов с доверием проектам (адаптер: trust — Claude, Codex) ставится цели, куда miksy доставил конфигурацию
// агента, включая группы. Исключение — цель с исполняемыми настройками агента команды
// (executableSettings): доверие только при trust: { <агент>: true } в слое или после «да» пользователя
// (вопрос в конце ручного sync, miksy trust); ответ запоминается в local/trust.json (отпечаток — без ответов
// пользователя в окне Claude: они его, когда доверие ставил miksy, слой разрешает или пользователь уже сказал «да» —
// dialogOwn; круг 6x). false в
// local/machine.yaml — окончательный, слой может только запретить. Своё доверие miksy снимает, когда
// пропало основание: clean, запрет, появились исполняемые настройки без решения, отказ пользователя,
// miksy больше ничего не доставляет агенту.

// previous — значение до miksy, которое clean возвращает (Claude: false — «вопрос о доверии ещё
// не задавался», так Claude создаёт запись проекта; отказ Claude не сохраняет)
export type TrustRecord = { format: "json" | "toml"; key: string[]; value: true | "trusted"; previous?: false };
export type TrustAction = TrustRecord & { kind: "trust"; abs: string; remove?: boolean; beforeHash: string; roots: string[] };
// Одобрение серверов командного .mcp.json (Claude): add — добавить в enabledMcpjsonServers, remove —
// убрать своё; own — одобренные miksy после действия (учёт TargetState.approvals)
// key — ключ одобренных серверов в личном файле (адаптер: trust.approvals.keys.enabled); source — командный файл серверов
export type ApproveAction = { kind: "approve"; abs: string; add: string[]; remove: string[]; own: string[]; beforeHash: string; roots: string[]; key: string; source: string };
// id адаптера с доверием проектам (адаптер: trust)
export type TrustAgent = string;
// mcpjson — отдельное решение об одобрении серверов командного файла (адаптер: trust.approvals; доверие агента уже есть)
// teammcp — серверы команды для агентов, которые файл команды не читают (круг 12s; src/teammcp.ts): решение по серверам
export type DecisionKind = TrustAgent | "mcpjson" | "teammcp";
// Особенности доверия агента (null — у агента нет доверия проектам); агент с ответами пользователя в своём окне (dialog)
// и агент с одобрением серверов командного файла (approvals)
export const trustOf = (agent: string): TrustSpec | null => ADAPTERS[agent]?.trust ?? null;
const dialogAgent = () => Object.values(ADAPTERS).find((a) => a.trust?.dialog);
const approvalsAgent = () => Object.values(ADAPTERS).find((a) => a.trust?.approvals);
// Названия для общих текстов: агент с ответами в своём окне и командный файл одобряемых серверов
export const dialogTitle = () => dialogAgent()?.title ?? "";
export const dialogAgentId = () => dialogAgent()?.id ?? "";
export const approvalsSource = () => approvalsAgent()?.trust?.approvals?.source ?? "";
const approvalsFiles = () => Object.values(ADAPTERS).flatMap((a) => (a.trust?.approvals ? [a.trust.approvals.file] : []));
// Цель, где доверие ждёт решения пользователя (или уже отклонено): что будет выполняться; files —
// учтённые файлы (полное содержимое — в них). mcp — у цели есть серверы .mcp.json: «да» доверию Claude
// одобряет и их (отпечаток — только серверов)
// team — серверы команды (agent: teammcp): имя → хеш определения, и кому miksy их передаст
export type PendingTrust = { dir: string; rel: string; agent: DecisionKind; fingerprint: string; lines: string[]; files: string[]; declined?: boolean; mcp?: { fingerprint: string };
  team?: { servers: Record<string, string>; to: string[] } };
export const trustId = (file: string, key: string[]) => JSON.stringify([pathKey(file), ...key]);
export const trustValue = (doc: any, key: string[]) => key.reduce((v, k) => v?.[k], doc);
export function readTrust(file: string, format: "json" | "toml") {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  try { return { text, doc: format === "json" ? JSON.parse(text || "{}") : parseToml(text) }; }
  catch { throw new Error(`${file}: конфиг доверия не разбирается — не меняю`); }
}
// Название решения: агент или одобрение серверов командного файла
export const decisionTitle = (kind: DecisionKind): string => (kind === "mcpjson" ? approvalsAgent()?.trust?.approvals?.title : kind === "teammcp" ? "серверы команды для других агентов" : ADAPTERS[kind]?.title) ?? kind;

// ---- исполняемые настройки агента ----

// Показ: чужой текст в терминал — целиком (массив — в JSON-форме: границы аргументов видны), без
// управляющих символов (escape-последовательностей): они — \xNN. Значения ключей, похожих на секрет
// (env, заголовки), — скрыты: длина видна, само значение — в файле
export const shown = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v) ?? String(v)).replace(/[\x00-\x1f\x7f-\x9f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
const SECRETISH = /KEY|TOKEN|SECRET|PASS|AUTH|CREDENTIAL|COOKIE|SESSION/i;
export const masked = (v: unknown, key = ""): unknown =>
  typeof v === "string" ? (SECRETISH.test(key) ? `<скрыто: ${v.length} симв.>` : v)
    : Array.isArray(v) ? v.map((x) => masked(x, key))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, masked(x, k)])) : v;

// Отпечаток решения — от полной канонической структуры учитываемых настроек (значения, границы
// массивов, env, весь документ Codex), а не от текста показа. FP — версия: отпечатки 2г (хеш показа,
// неполные) с ней не совпадают — такие согласия спрашиваются заново
const FP = "v2:";
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as any)[k])])) : v);
export const fingerprint = (data: unknown) => FP + createHash("sha256").update(JSON.stringify(canon(data))).digest("hex");

export function readJsonFile(file: string): { doc?: any; bad?: true } {
  try { return { doc: JSON.parse(readFileSync(file, "utf8")) }; }
  catch { return { bad: true }; }
}

export const unreadable = (file: string, rel: string): Inspected => ({ lines: [`${rel}: не разбирается — содержимое не проверено`], data: { raw: readFileSync(file, "utf8") } });

// Определение сервера целиком: команда, аргументы (границы видны), env, url, заголовки (значения,
// похожие на секрет, скрыты)
export const serverLine = (rel: string, n: string, d: unknown) => `${rel}: MCP ${shown(n)}: ${shown(masked(d))}`;

// Что из файлов цели — своё (по учёту): own-файлы miksy (хеш на диске = записанный), одобрения
// miksy в settings.local.json; dialog — ответы пользователя в окне Claude в неотслеживаемом settings.local.json
// (DIALOG) — его: их нет в вопросе о доверии, и доверию они не мешают (dialogOwn)
// written — файлы, которые этот же план записывает (--force поверх правки): после записи они его, и вопроса о
// содержимом, которого уже не будет, нет (рецензия 6z, п. 3)
// toml — записи miksy в TOML-файле пользователя (круг 12t: ручной .codex/config.toml проекта): в отпечаток не входят
export type OwnFiles = { files?: Record<string, string>; approvals?: string[]; dialog?: boolean; written?: string[]; toml?: TargetState["toml"] };
export const ownFiles = (prev: TargetState, dir: string, dialog = false): OwnFiles => ({
  files: prev.files,
  ...(prev.toml && { toml: prev.toml }),
  approvals: ownApprovals(prev, dir),
  dialog,
});
// Отпечаток самой папки (круг 10l): номер на диске (ino) и время создания (до миллисекунды: округление наносекунд у
// разных версий Bun и копировщиков времени разное, а ino и время до миллисекунды папки и так различают). Переименование и запись внутрь его не меняют;
// «удалить и положить на то же место другую» — меняет (ext4 отдаёт новой папке тот же ino, время создания — новое).
// Чужая копия на месте папки, которой доверие ставил miksy, — не повод считать ответы в её окне Claude вашими. dev не
// входит: он меняется при перемонтировании (Linux: btrfs, съёмные диски) и ничего не добавляет к ino + времени создания.
// undefined — неизвестен: папки нет, ФС не отдаёт номер или время создания (ino 0; Linux без btime) — тогда как раньше.
// ФС с неустойчивым номером (FAT/exFAT на Windows меняет его при переименовании; сетевые — как ответит сервер) дают
// «другую папку» лишний раз — это вопрос о доверии, не молчаливое доверие
export function folderId(dir: string): string | undefined {
  try {
    const s = statSync(dir, { bigint: true });
    return s.isDirectory() && s.ino > 0n && s.birthtimeNs > 0n ? `${s.ino}:${s.birthtimeNs / 1000000n}` : undefined;
  } catch { return undefined; }
}
// На месте папки другая: отпечаток записан, нынешний известен и не тот
export const folderReplaced = (recorded: string | undefined, dir: string) => {
  if (!recorded) return false;
  const now = folderId(dir);
  return now !== undefined && now !== recorded;
};

// Доверие этой цели ставил miksy: стоит сейчас (учёт доверия), стояло раньше (TargetState.everTrusted: снято, пока
// исполняемые настройки команды ждут решения пользователя, и т. п.) или стояло до «забыть» (отметка «проект забыт»).
// Папку с тех пор подменили — нет (круг 10l)
export const trustedByMiksy = (prev: TargetState, mark?: ForgottenMark) =>
  !isReplaced(prev) && (Object.keys(prev.trust ?? {}).length > 0 || prev.everTrusted === true || mark?.trusted === true);
// Отметка «проект забыт» для решений о доверии: папку с «забыть» подменили — без «доверие ставил miksy»
export function trustMark(m: Manifest, id: string): ForgottenMark | undefined {
  const mark = m.forgotten?.[id];
  if (!mark?.trusted || !folderReplaced(mark.folder, id.slice(id.indexOf("|") + 1))) return mark;
  const { trusted: _, ...rest } = mark;
  return rest;
}
// Ответы пользователя в окне Claude («да, больше не спрашивать», одобрения серверов .mcp.json) — его, если доверие
// ставил miksy (trustedByMiksy), в слое trust: true для Claude или пользователь уже сказал «да» на вопрос miksy о
// доверии Claude этому проекту (даже если с тех пор команда что-то поменяла — тогда в вопросе только её изменения).
// Иначе (папку скопировали у кого-то, она общая с коллегой) — они в вопросе. Отпечаток решения от этого не зависит:
// ответов Claude в нём нет никогда (executableSettings)
export const dialogOwn = (prev: TargetState, dir: string, layer: boolean, mark?: ForgottenMark) =>
  trustedByMiksy(prev, mark) || layer || yesHere(loadDecisions()[pathKey(dir)]?.[dialogAgent()?.id ?? ""], dir, isReplaced(prev));
// Решение о доверии Claude — о другой папке: отпечаток при ответе не тот; отпечатка нет (решение 0.3.4 и раньше), а учёт
// видит подмену (replaced: trustState) — тоже не эта папка
const staleDecision = (d: Decision, dir: string, replaced: boolean) => (d.folder ? folderReplaced(d.folder, dir) : replaced);
// «Да» доверию Claude в этой папке
const yesHere = (d: Decision | undefined, dir: string, replaced: boolean) => d?.answer === "yes" && !staleDecision(d, dir, replaced);
// Решения папки без решения о доверии Claude, принятого для другой папки на этом месте (её подменили; круг 10l): отпечаток
// решения — от настроек команды, ответов в окне Claude в нём нет, и «да» той папки одобрило бы чужую копию того же репо.
// Вопрос — заново. Одобрение серверов .mcp.json (mcpjson) — о содержимом серверов команды, остаётся
function decisionsHere<T extends Record<string, unknown>>(d: T | undefined, dir: string, replaced: boolean): T | undefined {
  const id = dialogAgent()?.id;
  const own = id ? d?.[id] as Decision | undefined : undefined;
  if (!own || !staleDecision(own, dir, replaced)) return d;
  const { [id!]: _, ...rest } = d!;
  return rest as T;
}

// Одобрения серверов командного файла, которые записал miksy в личный файл агента в каталоге (по учёту цели; адаптер:
// trust.approvals)
export const ownApprovals = (st: TargetState | undefined, dir: string): string[] => {
  for (const f of approvalsFiles()) { const own = st?.approvals?.[pathKey(join(dir, f))]; if (own) return own; }
  return [];
};
// Отпечаток ответов пользователя в окне агента (адаптер: trust.dialog) в каталоге
export const dialogPrint = (agent: string, dir: string, own: string[] = []): string | null => trustOf(agent)?.dialog?.print(dir, own) ?? null;
// Учёт цели для решения о доверии: с отметкой «доверие ставил miksy» после clean (Manifest.trustedBefore) — если
// ответы в окне Claude с момента clean не менялись (отпечаток тот же). Изменились — они в вопросе, как в 0.2.0
// Папку с тех пор подменили (отпечаток папки — TargetState.folder, у отметки — Manifest.trustedFolder; круг 10l) —
// ответы не ваши: учёт без everTrusted и dialog, с меткой подмены (trustedByMiksy — нет)
export function trustState(m: Manifest, id: string): TargetState | undefined {
  const st = m.targets[id];
  const dir = id.slice(id.indexOf("|") + 1);
  // Отпечаток — учёта цели, отметки после clean или отметки «проект забыт» (у цели без учёта — метка на пустом учёте:
  // решения прежней версии без отпечатка к ней тоже не применяются)
  const recorded = st?.folder ?? m.trustedFolder?.[id] ?? m.forgotten?.[id]?.folder;
  if (dir !== "global" && folderReplaced(recorded, dir)) {
    const { everTrusted: _e, dialog: _d, ...rest } = st ?? emptyState();
    return markReplaced(rest as TargetState);
  }
  const print = m.trustedBefore?.[id];
  if (print === undefined || st?.everTrusted) return st;
  if (print !== dialogPrint(id.slice(0, id.indexOf("|")), dir, ownApprovals(st, dir)) || folderReplaced(m.trustedFolder?.[id], dir)) return st;
  const folder = m.trustedFolder?.[id];
  return { ...(st ?? emptyState()), everTrusted: true, ...(folder && !st?.folder && { folder }) };
}

// Отслеживается ли файл командой: по индексу, а через ссылку (каталог-симлинк, файл-ссылка) — общей
// защитой git (protectedBy: логический путь, родительские ссылки, физическая цель)
export function teamFiles(dir: string, rels: string[]): Set<string> {
  const team = new Set(trackedPaths(dir, rels));
  for (const rel of rels) {
    const abs = join(dir, rel);
    if (!team.has(rel) && existsSync(abs) && fold(canonical(abs)) !== fold(slash(resolve(abs))) && protectedBy(abs)) team.add(rel);
  }
  return team;
}

// Исполняемые настройки агента в каталоге.
// git-цель: файлы команды (в индексе, в том числе за ссылкой) — целиком; неотслеживаемые (решение
// 2026-10-27, Г3, вариант а) — тоже, кроме своего по учёту (own): own-файл miksy с записанным хешем
// (.codex/config.toml), одобрения miksy в settings.local.json и ответы пользователя в окне Claude (DIALOG) там же:
// в отпечаток решения они не входят никогда (иначе «да» совпадало бы только при том же состоянии доверия miksy —
// качели, рецензия 6w), в показ (вопрос) — когда они не свои пользователя (own.dialog, dialogOwn).
// Без git (группа, подкаталог группы) — .claude/settings.json и .mcp.json на диске целиком, settings.local.json —
// как неотслеживаемый в git-цели (одобрения miksy и ответы пользователя в окне Claude — по own; хуки, env и прочие
// исполняемые ключи — всегда: папка может быть общей с коллегой, рецензия 6x, A1), .codex/config.toml — тоже как
// неотслеживаемый: свой только с записанным хешем (рецензия 6y, A1).
// fingerprint — от полной структуры (FP): команда изменила настройки — решение спрашивается заново;
// files — учтённые файлы (для показа: полное содержимое — в них)
export function executableSettings(dir: string, git: boolean, agent: TrustAgent, own: OwnFiles = {}): { lines: string[]; fingerprint: string; files: string[] } | null {
  const spec = trustOf(agent)!;
  const list = spec.settings.filter((c) => existsSync(join(dir, c.rel)));
  if (!list.length) return null;
  const team = git ? teamFiles(dir, list.map((c) => c.rel)) : new Set<string>();
  const found: [string, unknown][] = [], lines: string[] = [], files: string[] = [];
  for (const c of list) {
    const abs = join(dir, c.rel);
    const show = (r: Inspected) => { if (r) { lines.push(...r.lines); files.push(slash(abs)); } };
    // Неотслеживаемый файл: в git-цели — не в индексе; без git — settings.local.json (личный файл Claude: ответы
    // пользователя в окне Claude и одобрения miksy в нём — как в git-проекте; остальное — исполняемые настройки) и
    // .codex/config.toml (свой — только с записанным хешем: правка или подмена после доверия miksy — чужое, как в
    // git-проекте; рецензия 6y, A1)
    if (git ? !team.has(c.rel) : !c.shared) {
      const recorded = own.files?.[pathKey(abs)];
      if (own.written?.includes(pathKey(abs)) || (recorded && recorded === sha(readFileSync(abs, "utf8")))) continue;
      if (c.personal && spec.dialog) {
        const mine = (doc: any) => {
          const k = spec.approvals?.keys.enabled;
          if (k && Array.isArray(doc[k])) doc[k] = doc[k].filter((n: unknown) => !own.approvals?.includes(n as string));
          if (k && Array.isArray(doc[k]) && !doc[k].length) delete doc[k];
          return doc;
        };
        const core = c.read(abs, c.rel, (doc) => spec.dialog!.strip(mine(doc)));
        const full = c.read(abs, c.rel, mine);
        if (core) found.push([c.rel, core.data]);
        // Ответы в окне Claude в показе (не свои пользователя) — отдельной строкой: это не настройки команды
        if (own.dialog || !full) show(core);
        else {
          const dialog = full.lines.filter((l) => !core?.lines.includes(l));
          show({ lines: [...(core?.lines ?? []), ...(dialog.length ? [spec.dialog.title, ...dialog.map((l) => `  ${l}`)] : [])], data: full.data });
        }
        continue;
      }
    }
    // Файл пользователя, куда miksy дописал свои записи (круг 12t): свои — по учёту — не в показе и не в отпечатке
    const mine = own.toml?.[pathKey(abs)];
    const table = ADAPTERS[agent]?.mcpTable;
    const r = mine ? c.read(abs, c.rel, (doc) => {
      if (table && doc[table]) for (const n of mine.names) delete doc[table][n];
      if (table && doc[table] && !Object.keys(doc[table]).length) delete doc[table];
      for (const k of Object.keys(mine.fields ?? {})) delete doc[k];
      return doc;
    }) : c.read(abs, c.rel);
    if (r) found.push([c.rel, r.data]);
    show(r);
  }
  if (!lines.length) return null;
  return { lines, fingerprint: fingerprint(found), files };
}

// ---- решения пользователя: local/trust.json ----

// alone — «да» серверам .mcp.json на отдельный вопрос о них (пишет 0.2.1): действует и при «нет» доверию Claude
// (пользователь доверился проекту сам в окне Claude). Пара «нет» + «да» серверам без отметки — от 0.2.0 (там «нет»
// не отзывало прежнее «да» серверам): серверы она не одобряет, miksy спросит (выпуск 0.2.1, проверка 7a, A №2)
// folder — отпечаток папки при ответе (folderId; круг 10l): «да» доверию Claude делает ответы в окне Claude вашими только
// в той же папке. Нет — решение прежней версии или ФС без номеров: как раньше
// servers — решение о серверах команды (teammcp; круг 12s): имя → ответ и хеш определения, о котором спрашивали
type Decision = { answer: "yes" | "no"; fingerprint: string; date: string; alone?: true; folder?: string; servers?: Record<string, { answer: "yes" | "no"; hash: string }> };
type Decisions = Record<string, { rel?: string } & Partial<Record<DecisionKind, Decision>>>;
const decisionsPath = () => slash(join(configRoot(), "local", "trust.json"));
// Переехавшие каталоги (src/relocate.ts): решение прежнего пути — решение нового (отпечаток — от
// содержимого настроек, путь в него не входит)
let movedDecisions: { moves: Move[]; rel: (dir: string) => string } | null = null;
export function moveDecisions(moves: Move[], rel: (dir: string) => string) {
  movedDecisions = moves.length ? { moves, rel } : null;
}
function readDecisions(): { all: Decisions; moved: boolean } {
  const p = decisionsPath();
  if (!existsSync(p)) return { all: {}, moved: false };
  let all: Decisions;
  try { all = JSON.parse(readFileSync(p, "utf8")).decisions ?? {}; }
  catch { throw new Error(`${p}: не разбирается — решения о доверии не прочитаны; исправьте или удалите файл`); }
  if (!movedDecisions) return { all, moved: false };
  const out: Decisions = {};
  let moved = false;
  for (const [dir, d] of Object.entries(all)) {
    const to = movePath(dir, movedDecisions.moves);
    if (to === dir) { out[dir] = { ...out[dir], ...d }; continue; }
    moved = true;
    const entry = { ...d, ...out[pathKey(to)] };
    entry.rel = movedDecisions.rel(pathKey(to)); // поле rel рядом с решениями по агентам — присваиванием, как в saveDecision
    out[pathKey(to)] = entry;
  }
  return { all: out, moved };
}
export const loadDecisions = (): Decisions => readDecisions().all;
// Решения пользователя о серверах команды проекта: имя → ответ и хеш (круг 12s)
export const teamDecisions = (dir: string): Record<string, { answer: "yes" | "no"; hash: string }> => loadDecisions()[pathKey(dir)]?.teammcp?.servers ?? {};
// sync и clean сохраняют перенос (doctor и --dry-run — нет)
export function saveMovedDecisions(): boolean {
  const { all, moved } = readDecisions();
  if (moved) writeAtomic(decisionsPath(), JSON.stringify({ version: 1, decisions: all }, null, 2) + "\n", { sensitive: true });
  return moved;
}
export function saveDecision(p: PendingTrust, answer: "yes" | "no") {
  const all = loadDecisions();
  const entry = (all[pathKey(p.dir)] ??= {});
  entry.rel = p.rel;
  const date = new Date().toISOString().slice(0, 10);
  const folder = folderId(p.dir);
  // Серверы команды: ответ — о названных серверах, решения о других остаются
  const servers = p.team ? { ...entry.teammcp?.servers, ...Object.fromEntries(Object.entries(p.team.servers).map(([n, hash]) => [n, { answer, hash }])) } : undefined;
  entry[p.agent] = { answer, fingerprint: p.fingerprint, date, ...(p.agent === "mcpjson" && answer === "yes" && { alone: true as const }), ...(folder && !p.team && { folder }), ...(servers && { servers }) };
  // «Да» доверию Claude видело и серверы .mcp.json (они в списке) — одобряет и их. «Нет» отзывает и прежнее «да»
  // серверам: иначе, доверься пользователь проекту сам в окне Claude, sync одобрил бы их по старому «да» (выпуск 0.2.1,
  // A2); серверы в списке — «нет» и им (вопроса о них нет, пересмотреть — miksy trust <проект>)
  if (p.mcp) entry.mcpjson = { answer, fingerprint: p.mcp.fingerprint, date };
  else if (trustOf(p.agent)?.approvals && answer === "no") delete entry.mcpjson;
  writeAtomic(decisionsPath(), JSON.stringify({ version: 1, decisions: all }, null, 2) + "\n", { sensitive: true });
}

// Список «нужно решение» для вывода sync/doctor/trust
export function pendingText(list: PendingTrust[]): string[] {
  return list.flatMap((p) => [`  ${p.rel || p.dir} — ${decisionTitle(p.agent)}:`, ...p.lines.map((l) => `      ${l}`),
    ...(p.files.length ? [`      полное содержимое (скрытые значения — тоже) — в файлах: ${p.files.join(", ")}`] : [])]);
}
export const agentNote = () => `Агенту: не подтверждай доверие сам (и одобрение серверов ${approvalsAgent()?.trust?.approvals?.source}) — покажи этот список пользователю и спроси. Решение записывает пользователь: miksy trust <проект> в терминале; агент — только после явного «да» пользователя в чате: miksy trust <проект> --confirm (отказ — --deny).`;

// Вопрос (read — строка ответа: терминал или мастер setup): y — да, n — нет (запоминается), пусто —
// решить позже (не запоминается)
export function askTrust(p: PendingTrust, read: (question: string) => string | null = (q) => prompt(q)): "yes" | "no" | null {
  const what = p.agent === "mcpjson" ? `${approvalsAgent()?.trust?.approvals?.ask} в ${p.rel || p.dir}`
    : p.team ? `Передать серверы команды (${Object.keys(p.team.servers).join(", ")}) ${p.team.to.join(", ")} в ${p.rel || p.dir}`
    : `Доверять ${decisionTitle(p.agent)} в ${p.rel || p.dir}${p.mcp ? trustOf(p.agent)?.approvals?.also ?? "" : ""}`;
  const a = read(`${what}? [y/N] (y — да; n — нет, больше не спрашивать; Enter — решить позже)`)?.trim().toLowerCase();
  if (a && /^(y|yes|д|да)$/.test(a)) return "yes";
  if (a && /^(n|no|н|нет)$/.test(a)) return "no";
  return null;
}

// Подкаталоги группы без своего git: Claude наследует доверие группы на них (ищет его вверх до корня
// ФС, когда git-корня нет) — их исполняемые настройки применились бы без вопроса. Вложенные группы
// и git-репо (свой корень доверия) не обходятся; глубина и число каталогов ограничены
const SKIP_DIRS = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", "target"]);
export function inheritedExec(group: string, otherGroups: string[], dialog = false, limit = 20000): { dir: string; lines: string[] }[] {
  const out: { dir: string; lines: string[] }[] = [];
  const agent = dialogAgent();
  if (!agent) return out;
  const skip = new Set(otherGroups.map((g) => pathKey(g)));
  let seen = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || seen++ > limit) return;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name === agent.trust!.dialog!.groupSkip || e.name === ".miksy") continue;
      const sub = `${dir}/${e.name}`;
      if (existsSync(join(sub, ".git")) || skip.has(pathKey(sub))) continue;
      const exec = executableSettings(sub, false, agent.id, { dialog });
      if (exec) out.push({ dir: sub, lines: exec.lines });
      walk(sub, depth + 1);
    }
  };
  walk(slash(group), 1);
  return out;
}

// ---- план ----

const ADD = "будет добавлено при sync";

// refuse — защита git из плана (gitRefusal: файл команды, в том числе за ссылкой; вложенное репо; сбой
// git): одобрения пишутся только туда, куда план пишет остальные файлы. excluded — строки блока miksy этого
// агента в .git/info/exclude проекта (улика своих одобрений, когда учёт их забыл). mark — отметка «проект забыт»
// (доверие до «забыть» ставил miksy — ответы пользователя в окне Claude его)
export function trustPlan(result: RenderResult, target: Target, machine: Machine, prev: TargetState, actions: Action[], agent: string,
  refuse: (path: string) => string | null = (p) => (protectedBy(p) ? "файл отслеживается git" : null), excluded: string[] = [], mark?: ForgottenMark, otherMachine: (rel: string) => boolean = () => false):
  { actions: Action[]; missing: string[]; pending?: PendingTrust; advice: string[]; own?: OwnFiles } {
  const out: Action[] = [], missing: string[] = [], advice: string[] = [];
  let pending: PendingTrust | undefined;
  let own: OwnFiles | undefined;
  const spec = trustOf(agent);
  if (target.scope !== "project" || !spec) return { actions: out, missing, advice };
  const a = agent as TrustAgent;
  const clean = result.clean === true;
  const file = homePath(machine, a, spec.file);
  const format = spec.format;
  let trusted = false;
  try {
    const { text, doc } = readTrust(file, format);
    const roots = homeRoots(machine, a);
    const refusal = escapes(file, ...roots) || (protectedBy(file) ? "конфиг доверия отслеживается git" : null);
    // false в machine.yaml окончателен; слой только запрещает (false) или разрешает исполняемые настройки (true)
    const fromLayer = result.trust?.[a];
    const machineOff = machine.trust?.[a] === false;
    const off = machineOff || fromLayer?.item === false;
    const offWhy = machineOff ? "автодоверие выключено в local/machine.yaml (окончательно: слой его не включает)" : `доверие запрещено в слое ${fromLayer?.layer} (trust в layer.yaml)`;
    // Доставка: strict — записано без конфликта в этом плане (основание добавить); rendered — адаптер
    // что-то даёт агенту в цель, пусть и с конфликтом (основание оставить уже поставленное)
    // Основание у агента с projectFile (Codex) — только этот свой файл проекта; у остальных — любой файл проекта или
    // свои ключи проекта в домашнем конфиге агента
    const projectConfig = spec.projectFile ? pathKey(join(target.dir, spec.projectFile)) : "";
    const successful = (path: string) => !actions.some((x) => x.kind === "conflict" && pathKey(x.abs) === pathKey(path));
    const ownMerge = (f: RenderResult["files"][number]) => f.mode === "merge" && f.key[0] === spec.table && Object.keys(f.data as object).length > 0;
    const rendered = spec.projectFile
      ? result.files.some((f) => f.base === "project" && f.path === spec.projectFile)
      : result.files.some((f) => f.base === "project" || ownMerge(f));
    const strict = spec.projectFile
      ? result.files.some((f) => f.base === "project" && f.path === spec.projectFile && successful(projectConfig))
      : result.files.some((f) => f.base === "project" && successful(join(target.dir, f.path)))
        || result.files.some((f) => ownMerge(f) && f.mode === "merge" && (
          actions.some((x) => x.kind === "merge" && x.own.length && JSON.stringify(x.key) === JSON.stringify(f.key))
          || ((prev.merges[pathKey(file)]?.[JSON.stringify(f.key)] ?? []).some((n) => Object.hasOwn(f.data as object, n)) && trustValue(doc, f.key.slice(0, 2)) !== undefined)));
    // Исполняемые настройки агента и решение о них
    // Свои — и файлы miksy без учёта, узнанные этим планом (учёт был забыт — clean --forget, диск вернулся):
    // берётся обратно, перезаписывается, конфликтует с нынешним выводом или убирается как ненужный. Иначе их
    // прежний текст выглядел бы чужим конфигом агента: вопрос о доверии к своему же файлу, а доверие — только
    // со следующего sync. Хеш — того, что на диске сейчас
    const known = Object.fromEntries(actions.flatMap((x) => (x.known && x.kind !== "approve" && existsSync(x.abs) ? [[pathKey(x.abs), sha(readFileSync(x.abs, "utf8"))]] : [])));
    // Личный файл агента с одобрениями серверов командного файла (адаптер: trust.approvals; Claude — .claude/settings.local.json)
    const appr = spec.approvals;
    const local = appr ? slash(join(target.dir, appr.file)) : "";
    const written = actions.filter((x) => x.kind === "write").map((x) => pathKey(x.abs));
    // Одобрения серверов .mcp.json, которые записал miksy, когда учёт их забыл: файл одобрений под точной строкой
    // блока miksy claude в exclude (её miksy пишет, только пока в файле его одобрения), не файл git; кандидаты —
    // одобренные в файле серверы командного .mcp.json. Своими они станут, только если miksy одобрил бы их сейчас
    // (basis ниже): одобрения пишет и сам Claude, когда пользователь одобряет сервер в его окне
    const recordedApprovals = appr ? prev.approvals?.[pathKey(local)] ?? [] : [];
    let regained: string[] = [];
    if (appr && !clean && !off && !recordedApprovals.length && excluded.includes(`/${appr.file}`) && existsSync(local) && !(target.git && refuse(local))) {
      const { doc, bad } = readJsonFile(local);
      const servers = !bad && doc && typeof doc === "object" && !Array.isArray(doc) && doc[appr.keys.all] !== true ? appr.servers(target.dir, !!target.git) : null;
      const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      if (servers) regained = names(doc[appr.keys.enabled]).filter((n) => servers.names.includes(n) && !names(doc[appr.keys.disabled]).includes(n));
    }
    // Исполняемые настройки агента, решения пользователя о них и основание одобрить серверы .mcp.json — при
    // данных своих одобрениях. Ответы пользователя в окне Claude — его (dialogOwn): доверие ставил miksy, слой
    // trust: true или «да» пользователя доверию Claude здесь (решения грузятся, только когда есть что решать)
    const ownDialog = !!spec.dialog && (trustedByMiksy(prev, mark) || fromLayer?.item === true);
    const judge = (approvals: string[]) => {
      // Записи miksy, которые этот же план пишет в TOML-файл пользователя (круг 12t), — уже свои: иначе вопрос о доверии
      // показал бы их, а следующий sync (с ними в учёте) спросил бы снова
      const planned = Object.fromEntries(actions.flatMap((x) => (x.kind === "toml" ? [[pathKey(x.abs), { hash: "", names: x.names, ...(x.fields && { fields: x.fields }) }]] : [])));
      const st = { ...prev, files: { ...prev.files, ...known }, toml: { ...prev.toml, ...planned }, approvals: { ...prev.approvals, ...(appr && approvals.length > 0 && { [pathKey(local)]: approvals }) } };
      const see = (dialog: boolean) => (clean || off ? null : executableSettings(target.dir, !!target.git, a, { ...ownFiles(st, target.dir, dialog), written }));
      let exec = see(ownDialog);
      const decisions = exec ? decisionsHere(loadDecisions()[pathKey(target.dir)], target.dir, isReplaced(prev)) : undefined;
      if (exec && spec.dialog && !ownDialog && yesHere(decisions?.[a], target.dir, isReplaced(prev))) exec = see(true);
      const decision = decisions?.[a];
      const approved = fromLayer?.item === true || (decision?.answer === "yes" && decision.fingerprint === exec?.fingerprint);
      const mcp = appr && exec ? appr.servers(target.dir, !!target.git) : null;
      // «Да» серверам при «нет» доверию Claude — только отдельное (alone): пара от 0.2.0 — не основание
      const basis = approved || (decisions?.mcpjson?.answer === "yes" && decisions.mcpjson.fingerprint === mcp?.fingerprint
        && (decisions[a]?.answer !== "no" || decisions.mcpjson.alone === true));
      return { exec, decisions, decision, approved, mcp, basis };
    };
    let j = judge(regained);
    if (regained.length && !j.basis) { regained = []; j = judge([]); }
    const { exec, decisions, decision, approved, mcp } = j;
    // Свои файлы и одобрения для просмотра miksy trust <проект> (src/commands.ts) — то, что план берёт: учёт и
    // узнанные после «забыть», кроме конфликтных (рецензия 6y, A4). Шапку «Сгенерировано miksy» мог оставить кто
    // угодно (копия папки, архив): такой файл sync не берёт и доверия по нему не ставит (конфликт — не доставка), а
    // просмотр показывает его чужим, и решение о нём можно записать. Вопроса sync о нём нет (рецензия 6w, п. 3:
    // свой файл после «забыть» при изменившихся слоях — конфликт без вопроса, --force — доверие в том же запуске)
    const conflicting = new Set(actions.filter((x) => x.kind === "conflict").map((x) => pathKey(x.abs)));
    const accepted = Object.fromEntries(Object.entries(known).filter(([k]) => !conflicting.has(k)));
    own = { files: { ...prev.files, ...accepted }, approvals: regained.length ? regained : recordedApprovals };
    const declined = decision?.answer === "no";
    if (exec && !approved) pending = { dir: target.dir, rel: target.rel, agent: a, fingerprint: exec.fingerprint, lines: exec.lines, files: exec.files, ...(declined && { declined: true }), ...(mcp && { mcp: { fingerprint: mcp.fingerprint } }) };

    // Одобрение серверов командного файла (адаптер: trust.approvals — Claude: .mcp.json в .claude/settings.local.json,
    // только в доверенном проекте; отслеживаемый git файл не читает). Основание — trust: true в слое или «да» пользователя
    // (доверию Claude при этих серверах или отдельно серверам). Решения пользователя (одобренные и
    // отклонённые им самим) не трогаются; своё одобрение снимается, когда основания нет
    const approvals = () => {
      if (!appr) return;
      if (!mcp && !recordedApprovals.length) return;
      const exists = existsSync(local);
      const settings = exists ? readJsonFile(local) : { doc: {} };
      if (settings.bad || !settings.doc || typeof settings.doc !== "object" || Array.isArray(settings.doc)) {
        out.push({ kind: "conflict", abs: local, why: `не разбирается как JSON — одобрение серверов ${appr.source} не меняю` });
        return;
      }
      const doc = settings.doc;
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      const enabled = list(doc[appr.keys.enabled]), disabled = list(doc[appr.keys.disabled]);
      // Файл команды (в том числе за ссылкой) или вне защиты git — одобрения не пишутся
      const gitWhy = target.git ? refuse(local) : null;
      const team = !!gitWhy;
      const mcpDecision = decisions?.mcpjson;
      const basis = j.basis;
      const eligible = trusted && !clean && !off && !team && doc[appr.keys.all] !== true;
      const want = eligible && basis && mcp ? mcp.names.filter((n) => !disabled.includes(n)) : [];
      // Свои — по учёту и узнанные (только те, что miksy одобряет сейчас; остальные в файле — чужие, не снимаются)
      const back = regained.filter((n) => want.includes(n) && enabled.includes(n));
      const ours = [...new Set([...recordedApprovals, ...back])];
      const add = want.filter((n) => !enabled.includes(n));
      // Файл одобрений под строкой блока exclude другой машины (общая папка, круг 10z-2): в учёт — только одобренное этой
      // машиной; своё ненужное она не снимает, пока строка другой машины на файле есть (той машине одобрение может быть
      // нужно, а различить, кто одобрил, нельзя): sync держит его в учёте и снимет позже, clean оставляет в файле
      const shared = otherMachine(slash(relative(target.dir, local)));
      const stale = ours.filter((n) => !want.includes(n) && enabled.includes(n));
      const own = [...new Set([...ours.filter((n) => want.includes(n) && enabled.includes(n)), ...add, ...(shared && !clean ? stale : [])])].sort();
      const remove = shared ? [] : stale;
      const refusal = escapes(local, target.dir) || gitWhy;
      if (add.length || remove.length || JSON.stringify([...recordedApprovals].sort()) !== JSON.stringify(own)) {
        if (refusal && (add.length || remove.length)) out.push({ kind: "conflict", abs: local, why: `${refusal} — одобрение серверов ${appr.source} не меняю` });
        else out.push({ kind: "approve", abs: local, add, remove, own, key: appr.keys.enabled, source: appr.source, beforeHash: sha(exists ? readFileSync(local, "utf8") : ""), roots: [target.dir], ...(back.length > 0 && { known: true }) });
      }
      if (team && mcp && !clean) advice.push(appr.adviceRefused(target.rel || target.dir, gitWhy!));
      // Неодобренные — и те, чьё одобрение этот же план снимает (своё без основания): вопрос в том же sync, а не в
      // следующем (проверка 7b, A №2)
      const unapproved = mcp && eligible && !basis ? mcp.names.filter((n) => (!enabled.includes(n) || remove.includes(n)) && !disabled.includes(n)) : [];
      if (unapproved.length && !pending)
        pending = { dir: target.dir, rel: target.rel, agent: "mcpjson", fingerprint: mcp!.fingerprint, lines: mcp!.lines, files: [slash(join(target.dir, appr.source))], ...(mcpDecision?.answer === "no" && { declined: true }) };
      // Одобрение miksy снимается, а вопроса в этом запуске нет: проект не доверенный в Claude (вы сняли доверие сами;
      // доверие miksy здесь не ставил — «нет» доверию Claude), а прежний отказ не переспрашивается. Вопрос о серверах
      // не поможет — без доверия Claude их не запускает; подсказка — что будет дальше (выпуск 0.2.2, A2: правило R2 и
      // для этого пути). Есть вопрос (сменились настройки, доверие снимает сам miksy) — подсказки нет: ответ решает.
      // Не в clean, не при запрете trust: false и не когда файл одобрений менять нельзя (конфликт)
      const asked = !!pending && !pending.declined;
      if (remove.length && !trusted && !clean && !off && !team && !refusal && !asked && !Object.keys(prev.trust ?? {}).length)
        advice.push(appr.adviceUntrusted(target.rel || target.dir, remove));
    };
    // Почему доверия быть не должно (null — должно)
    const why: string | null = clean ? "clean" : off ? offWhy
      : exec && !approved ? (declined ? "пользователь отказал в доверии (miksy trust)"
        : `нужно решение пользователя: исполняемые настройки агента не от miksy (${exec.lines.length}) — miksy trust ${quoteArg(target.rel || target.dir)}`)
      : !exec && !rendered ? "miksy не доставляет конфигурацию для этого агента (командный файл или нечего доставлять)"
      : null;
    // Своё доверие в прежнем файле доверия (папка настроек агента переехала — CODEX_HOME и т. п.; круг 12m): снимается
    // там, если файл на месте; значение, которое поменял пользователь, остаётся (apply сверяет). Файла нет (папка
    // недоступна, удалена) — запись учёта остаётся до sync, который до него дотянется
    const elsewhere = (id: string) => pathKey(JSON.parse(id)[0]) !== pathKey(file);
    for (const [id, rec] of Object.entries(prev.trust ?? {}).filter(([id]) => elsewhere(id))) {
      const old = slash(JSON.parse(id)[0]);
      if (!existsSync(old)) continue;
      const stop = escapes(old, ...roots) || (protectedBy(old) ? "конфиг доверия отслеживается git" : null);
      if (stop) { missing.push(`${rec.key[1]}: ${stop} — своё доверие в прежнем файле ${old} не снято`); continue; }
      out.push({ kind: "trust", abs: old, ...rec, remove: true, beforeHash: sha(readTrust(old, rec.format).text), roots });
    }
    const ownHere = Object.entries(prev.trust ?? {}).filter(([id]) => !elsewhere(id));
    if (why !== null) {
      for (const [id, rec] of ownHere) {
        const [p] = JSON.parse(id);
        if (pathKey(p) !== pathKey(file)) throw new Error("учёт доверия указывает на другой файл — не меняю");
        if (refusal) throw new Error(refusal);
        const cur = trustValue(doc, rec.key);
        if (cur !== undefined && cur !== rec.value) missing.push(`доверие изменено пользователем: ${rec.key[1]} — оставлено`);
        out.push({ kind: "trust", abs: file, ...rec, remove: true, beforeHash: sha(text), roots });
        if (!clean) missing.push(`${rec.key[1]}: ${why} — доверие, поставленное miksy, снимается`);
      }
      if (clean) {
        approvals();
        return { actions: out, missing, advice };
      }
    }
    const keys = spec.keys(target.dir, machine, Object.keys(doc[spec.table] ?? {}));
    // Своё доверие прежнему пути цели (каталог переехал, учёт перенесён) — снимается: под нынешним
    // путём оно ставится по тем же правилам
    if (why === null) for (const [id, rec] of ownHere) {
      if (keys.includes(rec.key[1])) continue;
      if (pathKey(JSON.parse(id)[0]) !== pathKey(file)) throw new Error("учёт доверия указывает на другой файл — не меняю");
      if (refusal) throw new Error(refusal);
      out.push({ kind: "trust", abs: file, ...rec, remove: true, beforeHash: sha(text), roots });
    }
    for (const k of keys) {
      const key = [spec.table, k, spec.field];
      const value = spec.value;
      const cur = trustValue(doc, key);
      const recorded = Object.hasOwn(prev.trust ?? {}, trustId(file, key));
      if (why !== null && recorded) continue; // снимается выше
      // Чужое доверие не берём под учёт; поставленное пользователем — его решение, вопрос не нужен
      if (cur === value) { trusted = true; if (!recorded) pending = undefined; continue; }
      // Значение «вопрос ещё не задавался» (адаптер: trust.unasked — Claude: false), а не отказ; другие значения —
      // явный ответ пользователя (Codex: untrusted), их не меняем
      const notAsked = spec.unasked !== undefined && cur === spec.unasked;
      const reason = why ?? (!approved && !strict ? "miksy не доставляет конфигурацию для этого агента (командный файл или конфликт)"
        : refusal ? refusal
        : cur !== undefined && !notAsked ? "пользователь уже задал другое значение доверия — не меняю" : ADD);
      // Отказ пользователя — только в справке doctor, не в предупреждениях
      if (!declined) missing.push(`${k}: ${reason}`);
      if (reason === ADD) {
        trusted = true;
        out.push({ kind: "trust", abs: file, format, key, value, ...(notAsked && { previous: false as const }), beforeHash: sha(text), roots });
      }
    }
    approvals();
  } catch (e) {
    missing.push((e as Error).message);
    out.push({ kind: "conflict", abs: file, why: (e as Error).message });
  }
  // Итог согласован с планом: справка агента о том, что без доверия не заработает (Claude: headersHelper), — только если
  // доверия после sync не будет
  const untrusted = !trusted && !clean ? spec.untrustedAdvice?.(result) : null;
  if (untrusted) advice.push(untrusted);
  return { actions: out, missing, ...(pending && { pending }), advice, ...(own && { own }) };
}

// Точная правка единственного поля проекта по разбору TOML (строка ключа вне многострочных строк,
// итог сверяется); другие поля, таблицы и комментарии остаются.
export function editTrustToml(text: string, a: TrustAction): string {
  const [root, project, field] = a.key;
  const doc = parseToml(text), cur = trustValue(doc, a.key);
  if (a.remove && cur !== a.value) return text;
  const section = tableSections(text).find((s) => s.key.length === 2 && s.key[0] === root && s.key[1] === project);
  if (!section) {
    if (a.remove) return text;
    if (doc[root]?.[project] !== undefined) throw new Error("TOML: trust задан inline — не меняю");
    return text + (text && !text.endsWith("\n") ? "\n" : "") + `[${root}.${tomlValue(project)}]\n${field} = ${tomlValue(a.value)}\n`;
  }
  if (!a.remove) return text.slice(0, section.end) + (section.end > 0 && text[section.end - 1] !== "\n" ? "\n" : "") + `${field} = ${tomlValue(a.value)}\n` + text.slice(section.end);
  const fields = doc[root][project];
  if (Object.keys(fields).length === 1) return removeTables(text, [root, project]);
  return removeField(text, [root, project], field);
}
