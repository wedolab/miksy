import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { configRoot } from "./load";
import { inside, pathKey, slash, realPath } from "./paths";
import { blockText } from "./toml";
import type { TrustRecord } from "./trust";
import { busyError } from "./locks";
import { packageVersion } from "./version";
import { agentId } from "./agentid";
import { type Made, normalizeMade, validMade } from "./made";
import { knownNoModes, noModeAt, noModesList, setMode, tryChmod } from "./modes";

// Что miksy записал на этой машине — по каждой цели (агент + глобально/проект)
export interface TargetState {
  files: Record<string, string>; // абсолютный путь → sha256 записанного содержимого
  merges: Record<string, Record<string, string[]>>; // файл → JSON(key) → имена, которыми владеем
  // Отпечаток записанного значения каждого своего имени слияния (definitionHash: по смыслу — порядок полей и вид файла не
  // важны; круг 12k): файл → JSON(key) → имя → хеш. Значение на диске не совпало и не равно новому — правка вручную,
  // конфликт. Нет отпечатка (учёт до 12k) — как раньше, первый sync его запишет. Отдельным полем: прежние версии его не знают
  mergeValues?: Record<string, Record<string, Record<string, string>>>;
  exclude: Record<string, string[]>; // .git/info/exclude → наши строки
  // fields — ключи верхнего уровня miksy в файле пользователя (круг 12t: правила Codex) → хеш записанного значения
  toml?: Record<string, { hash: string; names: string[]; definitions?: Record<string, string>; fields?: Record<string, string> }>; // MCP по именам и семантическим хешам
  blocks?: Record<string, string>; // общий markdown → хеш нашего блока
  originals?: Record<string, { path: string; hash: string; restoreBlock?: boolean }>; // неротируемая первая копия чужого файла
  trust?: Record<string, TrustRecord>; // JSON([файл, ...ключ]) → только добавленное miksy доверие
  links?: Record<string, string>; // канонический own-путь → исходная ссылка (не удалять при clean)
  aliases?: Record<string, string[]>; // прежние логические пути: тоже проверяются на защиту git
  secrets?: string[]; // имена секретов, файлы которых (local/secrets/<ИМЯ>) нужны записанным конфигам цели
  servers?: Record<string, string[]>; // MCP-сервер → секреты его записанной версии (keep сохраняет и их файлы)
  approvals?: Record<string, string[]>; // .claude/settings.local.json → серверы .mcp.json, одобренные miksy
  // own-файл с MCP (opencode.json, mcp_config.json, .codex/config.toml проекта) → серверы, которые записал туда miksy:
  // файл правил пользователь — его добавка только то, что дописал он (foreign.ts: miksyServer; проверка 7a, A №6).
  // Пишет sync; поля нет — учёт до 0.2.1 (решает хеш файла)
  ownMcp?: Record<string, string[]>;
  group?: true; // цель записана как цель-группа: после снятия пометки sync --all убирает её файлы
  // Skills, своей копии которых у агента нет: он видит копию от miksy в общей папке (src/placement.ts; круг 12r) — skill →
  // её каталог от проекта. Для справки следующего sync, если той копии не станет
  skillsSeen?: Record<string, string>;
  // Доверие этой цели ставил miksy (Claude): остаётся, когда miksy снял доверие (команда добавила исполняемые
  // настройки и ждёт решения пользователя и т. п.), — ответы пользователя в окне Claude по-прежнему его (trust.ts:
  // dialogOwn); clean снимает. Записью учёта не считается
  everTrusted?: true;
  // Отпечаток ответов пользователя в окне Claude (trust.ts: dialogPrint), снятый последним sync, который дотянулся до
  // папки, — пока доверие ставил miksy. clean недоступной папки (ответов на диске не прочитать) делает из него отметку
  // Manifest.trustedBefore: на её месте чужая копия — вопрос, как в 0.2.0 (проверка 7b, A №1). Поля нет — один вопрос
  dialog?: string;
  // Отпечаток папки цели (trust.ts: folderId — номер на диске и время создания), снятый вместе с dialog: на месте
  // папки другая (удалили и положили чужую копию) — «доверие ставил miksy» ответы в окне Claude вашими не делает
  // (круг 10l). Поля нет — учёт прежней версии или ФС без номеров: как раньше
  folder?: string;
  // Учёт «создал miksy» (Manifest.made) ведётся с первой записи цели (круг 11v): у цели, записанной прежней версией,
  // поля нет — пустые папки и файлы, которые остались после clean, она не узнаёт и называет строкой «Остались пустые»
  made?: true;
}

// Отметка «проект забыт» (clean --forget, root remove --forget, «да» на вопрос «забыть?»): учёт этой машины помнит
// только факт и, для Claude, ставил ли miksy доверие проекту — без файлов, хешей и оригиналов. Только в таких
// проектах miksy убирает свои файлы без учёта, которые больше не пишет (apply.ts: «больше не нужен» по уликам):
// в общей облачной папке у каждой машины свой учёт, и файл miksy другой машины выглядит так же. Снимает первый
// sync или clean, дошедший до проекта (не --dry-run)
// folder — отпечаток папки (TargetState.folder) на момент «забыть»: подменили — доверие не «своё» (круг 10l)
export type ForgottenMark = { trusted?: true; folder?: string };

export interface Manifest {
  version: 1;
  targets: Record<string, TargetState>;
  // Файлы local/secrets/<ИМЯ>, которые создал miksy: удаляются только они (чужие — никогда); поля нет —
  // учёт до 2г-2
  secretFiles?: string[];
  // Версия движка, который последним записал учёт (package.json): учёт более новой версии — doctor и
  // sync предупреждают «обновите движок». Поля нет — учёт до 0.1.0
  engine?: string;
  // Номер машины (src/machineid.ts), под которым этот учёт записывал свои блоки в .git/info/exclude проектов (круг 10z-2).
  // Номер сменился (переустановили систему, пропала соль), а блоки с прежним остались — doctor подсказывает
  // miksy sync --all --machine-was <прежний>. Прежние версии поле отбрасывают
  machine?: string;
  // Номера, от которых учёт отказался через sync --machine-other (local/ перенесён с другого компьютера; круг 10z-4):
  // ошибочный отказ отменяет sync --all --machine-was <номер> — он принимает и их; перемеченный номер отсюда уходит
  machineOther?: string[];
  // Корни workspace: ключ — путь, как записан в machine.yaml (rootMemoryKey), значение — последний известный
  // настоящий путь. Корень-ссылка недоступен — его цели учёта остаются «недоступными», а не «пропавшими»
  roots?: Record<string, string>;
  // Забытые проекты: цель (агент|каталог, как ключ targets) → отметка (ForgottenMark)
  forgotten?: Record<string, ForgottenMark>;
  // Цели Claude (claude|каталог), которым доверие ставил miksy, а clean убрал записанное туда вместе с учётом цели →
  // отпечаток ответов пользователя в окне Claude в момент clean (trust.ts: dialogPrint). Пока ответы те же, они его
  // (trust.ts: trustState, dialogOwn; выпуск 0.2.1, A1). Не отметка «проект забыт»: план по ней ничего не убирает.
  // Снимает sync, записавший цель снова (отметка переходит в TargetState.everTrusted); переезжает с каталогом
  // (relocate.ts: applyMoves). Поля нет — учёт до 0.2.1 (0.2.0 его отбросит)
  trustedBefore?: Record<string, string>;
  // Отпечаток папки (TargetState.folder) к отметке trustedBefore — тот же ключ: папку после clean подменили — отметка не
  // действует (круг 10l). Ключа нет — как раньше
  trustedFolder?: Record<string, string>;
  // Хеш встроенного skill miksy (builtin.ts: skillHash), который видел последний sync --global этой машины: строка
  // «ваша замена отстаёт от встроенного» — только когда встроенный сменился с тех пор (круг 11j). Поля нет — до 0.6.1
  builtinSkill?: string;
  // Точки монтирования, где права файлов не меняются (сетевой диск, FAT): там miksy права не чинит (src/modes.ts, круг 12g)
  noModes?: string[];
  // Папки и файлы-обёртки, которые создал miksy (src/made.ts; круг 11v). Поля нет — учёт до 11v: ничего такого не убирается
  made?: Made;
  // Папка настроек агента, куда miksy писал его домашние файлы (src/agentdirs.ts; круг 12m): id → папка. Нет записи —
  // стандартная. Другая, чем сейчас, — переезд: записанное там sync снимает по учёту, корнем записи остаётся она
  agentDirs?: Record<string, string>;
  // Прежние папки агента, где в учёте ещё есть записи (снять не удалось: правка вручную, папка недоступна) — тоже корни
  agentDirsWas?: Record<string, string[]>;
  // Перенесённое adopt (круг 13a): цель (агент|каталог, как ключ targets) → имя сервера → отпечаток исходной записи агента
  // на момент adopt и дата. Следующий sync этой цели заменяет запись с тем же отпечатком записью miksy (как --take) и
  // снимает отметки цели; правленую — нет (справка 12t). Отметки старше ADOPTED_DAYS снимаются сами
  adopted?: Record<string, Record<string, AdoptedMark>>;
  // Папки skills, перенесённые adopt из папки, которую агент читает, но куда miksy не пишет (круг 13b: ~/.codex/skills):
  // канонический путь → агент, имя, отпечаток папки (skillHash) и дата. Следующий sync --global убирает папку в бэкап, если
  // она не менялась, — иначе у агента две копии; изменённую — не трогает (справка). Старше ADOPTED_DAYS — снимаются
  adoptedDirs?: Record<string, AdoptedDir>;
}
export interface AdoptedDir { agent: string; name: string; hash: string; at: string }
export interface AdoptedMark { hash: string; at: string }
export const ADOPTED_DAYS = 30;

export const manifestPath = () => join(configRoot(), "local", "state", "manifest.json");

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export const emptyState = (): TargetState => ({ files: {}, merges: {}, exclude: {} });

// Учёт цели — на записи внутри каталога dir (far) и остальные (near: ключи в домашних конфигах, доверие,
// обёртки в local/run). Без обращения к диску. clean каталога, до которого не дотянуться, убирает near, а
// far оставляет — по нему miksy узнает свои файлы, когда диск вернётся — или забывает (--forget)
const PARTS = ["files", "merges", "mergeValues", "exclude", "toml", "blocks", "originals", "links", "aliases", "approvals", "ownMcp"] as const;
export function splitState(st: TargetState, dir: string): { near: TargetState; far: TargetState } {
  const near = emptyState(), far = emptyState();
  const pick = (p: string) => (inside(p, dir) ? far : near);
  for (const part of PARTS)
    for (const [p, v] of Object.entries(st[part] ?? {})) ((pick(p)[part] ??= {}) as Record<string, unknown>)[p] = structuredClone(v);
  for (const [k, v] of Object.entries(st.trust ?? {})) {
    let file = "";
    try { file = String((JSON.parse(k) as unknown[])[0] ?? ""); } catch { /* ключ не разобрать — достижимое */ }
    (pick(file).trust ??= {})[k] = structuredClone(v);
  }
  if (st.secrets) near.secrets = [...st.secrets];
  if (st.servers) near.servers = structuredClone(st.servers);
  if (st.group) near.group = far.group = true;
  if (st.everTrusted) near.everTrusted = true;
  if (st.dialog) near.dialog = st.dialog;
  if (st.folder) near.folder = st.folder;
  if (st.skillsSeen) near.skillsSeen = { ...st.skillsSeen };
  if (st.made) near.made = far.made = true;
  return { near, far };
}
// Сколько путей учёта лежит внутри каталога (файлы, блоки, слияния, exclude, одобрения)
export const strandedPaths = (st: TargetState) =>
  new Set([...Object.keys(st.files), ...Object.keys(st.blocks ?? {}), ...Object.keys(st.merges), ...Object.keys(st.exclude), ...Object.keys(st.toml ?? {}), ...Object.keys(st.approvals ?? {})]);
// Два непересекающихся состояния — в одно
export function joinStates(a: TargetState, b: TargetState): TargetState {
  const out = structuredClone(a);
  for (const part of PARTS) if (b[part] && Object.keys(b[part]!).length) out[part] = { ...(out[part] ?? {}), ...structuredClone(b[part]) } as never;
  if (b.trust && Object.keys(b.trust).length) out.trust = { ...out.trust, ...structuredClone(b.trust) };
  if (b.group) out.group = true;
  if (b.everTrusted) out.everTrusted = true;
  if (b.dialog) out.dialog ??= b.dialog;
  if (b.folder) out.folder ??= b.folder;
  if (b.made && a.made) out.made = true;
  else delete out.made;
  return out;
}

export class ManifestError extends Error {}

const record = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const names = (v: unknown): v is string[] => Array.isArray(v) && v.every((n) => typeof n === "string");
function validState(state: unknown): state is TargetState {
  if (!record(state) || ![state.files, state.merges, state.exclude].every(record)) return false;
  if (!Object.values(state.files).every((v) => typeof v === "string")) return false;
  if (!Object.values(state.exclude).every(names)) return false;
  for (const value of Object.values(state.merges)) {
    if (!record(value)) return false;
    for (const [key, valueNames] of Object.entries(value)) {
      const keyPath = JSON.parse(key);
      if (!names(keyPath) || !keyPath.length || !names(valueNames)) return false;
    }
  }
  // Отпечатки слияний — справочные: не той формы — убираются (sync запишет заново), учёт не «повреждён» (круг 12k)
  if (state.mergeValues !== undefined && (!record(state.mergeValues) || !Object.values(state.mergeValues).every((keys) => record(keys)
    && Object.values(keys).every((byName) => record(byName) && Object.values(byName).every((h) => typeof h === "string")))))
    delete state.mergeValues;
  if (state.toml !== undefined && (!record(state.toml) || !Object.values(state.toml).every((v) => record(v) && typeof v.hash === "string" && names(v.names)))) return false;
  if (state.links !== undefined && (!record(state.links) || !Object.values(state.links).every((v) => typeof v === "string"))) return false;
  if (state.aliases !== undefined && (!record(state.aliases) || !Object.values(state.aliases).every(names))) return false;
  if (state.secrets !== undefined && !names(state.secrets)) return false;
  if (state.servers !== undefined && (!record(state.servers) || !Object.values(state.servers).every(names))) return false;
  if (state.approvals !== undefined && (!record(state.approvals) || !Object.values(state.approvals).every(names))) return false;
  if (state.ownMcp !== undefined && (!record(state.ownMcp) || !Object.values(state.ownMcp).every(names))) return false;
  if (state.group !== undefined && state.group !== true) return false;
  if (state.everTrusted !== undefined && state.everTrusted !== true) return false;
  if (state.dialog !== undefined && typeof state.dialog !== "string") return false;
  if (state.folder !== undefined && typeof state.folder !== "string") return false;
  if (state.made !== undefined && state.made !== true) return false;
  if (state.blocks !== undefined && (!record(state.blocks) || !Object.values(state.blocks).every((v) => typeof v === "string"))) return false;
  if (state.originals !== undefined && (!record(state.originals) || !Object.values(state.originals).every((v) => record(v) && typeof v.path === "string" && typeof v.hash === "string"))) return false;
  for (const t of Object.values(state.toml ?? {}).filter(record)) if (t.definitions !== undefined && (!record(t.definitions) || !Object.values(t.definitions).every((v) => typeof v === "string"))) return false;
  for (const t of Object.values(state.toml ?? {}).filter(record)) if (t.fields !== undefined && (!record(t.fields) || !Object.values(t.fields).every((v) => typeof v === "string"))) return false;
  if (state.trust !== undefined && (!record(state.trust) || !Object.entries(state.trust).every(([id, v]) => names(JSON.parse(id)) && record(v) && ["json", "toml"].includes(v.format) && names(v.key) && [true, "trusted"].includes(v.value) && [undefined, false].includes(v.previous)))) return false;
  return true;
}

export function loadManifest(path = manifestPath()): Manifest {
  let m: Manifest;
  try {
    m = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { version: 1, targets: {} };
    if (m?.version !== 1 || !m.targets || typeof m.targets !== "object" || Array.isArray(m.targets)) throw new Error();
    if (m.secretFiles !== undefined && !names(m.secretFiles)) throw new Error();
    if (m.forgotten !== undefined && (!record(m.forgotten) || !Object.entries(m.forgotten).every(([id, v]) => id.includes("|") && record(v) && [undefined, true].includes(v.trusted) && (v.folder === undefined || typeof v.folder === "string")))) throw new Error();
    // Список — форма невыпущенного снимка 0.2.1 (без отпечатков): отметки нет, учёт не повреждён (рецензия 7b A, п. 3)
    if (names(m.trustedBefore)) delete m.trustedBefore;
    if (m.trustedBefore !== undefined && (!record(m.trustedBefore) || !Object.entries(m.trustedBefore).every(([id, v]) => id.includes("|") && typeof v === "string"))) throw new Error();
    if (m.builtinSkill !== undefined && typeof m.builtinSkill !== "string") delete m.builtinSkill; // справочное поле — без отказа
    if (m.noModes !== undefined && !names(m.noModes)) delete m.noModes; // справочное — без отказа (круг 12g)
    if (m.agentDirs !== undefined && (!record(m.agentDirs) || !Object.values(m.agentDirs).every((v) => typeof v === "string"))) delete m.agentDirs; // справочное (круг 12m)
    if (m.agentDirsWas !== undefined && (!record(m.agentDirsWas) || !Object.values(m.agentDirsWas).every((v) => names(v)))) delete m.agentDirsWas;
    if (m.made !== undefined && !validMade(m.made)) throw new Error();
    // Справочное (круг 13a): неверная форма — отметок нет, учёт не повреждён
    if (m.adoptedDirs !== undefined && (!record(m.adoptedDirs) || !Object.values(m.adoptedDirs).every((x) => record(x) && (["agent", "name", "hash", "at"] as const).every((k) => typeof x[k] === "string")))) delete m.adoptedDirs;
    if (m.adopted !== undefined && (!record(m.adopted) || !Object.entries(m.adopted).every(([id, v]) => id.includes("|") && record(v) && Object.values(v).every((x) => record(x) && typeof x.hash === "string" && typeof x.at === "string")))) delete m.adopted;
    if (m.trustedFolder !== undefined && (!record(m.trustedFolder) || !Object.values(m.trustedFolder).every((v) => typeof v === "string"))) throw new Error();
    for (const [id, state] of Object.entries(m.targets)) {
      if (!id.includes("|") || !validState(state)) throw new Error();
    }
  } catch {
    throw new ManifestError(`${path}: учёт повреждён или недоступен. Сохраните копию и восстановите manifest.json (предыдущая версия — manifest.json.bak рядом); doctor продолжит проверку без учёта. Не удаляйте учёт: это потеряет сведения о владении.`);
  }
  knownNoModes(m.noModes);
  return normalizeManifest(m);
}

// Ключи — канонические пути (старые написания и перенесённые каталоги сливаются в одну запись) и
// нынешние имена агентов: записи прежнего имени (gemini|…) переходят к новому (antigravity|…) со всем
// владением — записанное не становится чужим
export function normalizeManifest(m: Manifest, entries: [string, TargetState][] = Object.entries(m.targets)): Manifest {
  const targets: Manifest["targets"] = {};
  for (const [id, state] of entries) {
    const split = id.indexOf("|");
    const dir = id.slice(split + 1);
    const key = `${agentId(id.slice(0, split))}|${dir === "global" ? dir : pathKey(dir)}`;
    // Две записи одной цели (старые написания пути) сливаются тем же отображением, что и пути внутри
    targets[key] = mergeStates(targets[key] ?? emptyState(), state);
  }
  // Учёт до 2г-2 поля не знал: созданными miksy считаются нужные целям учёта. Поле сохраняется и
  // пустым — иначе следующая загрузка снова вывела бы его из секретов целей и захватила бы файлы,
  // которые miksy не создавал (Г8)
  const secretFiles = m.secretFiles ?? [...new Set(Object.values(targets).flatMap((t) => t.secrets ?? []))].sort();
  const roots = record(m.roots) ? Object.fromEntries(Object.entries(m.roots).filter(([, v]) => typeof v === "string")) : undefined;
  // Отметки «проект забыт» — под тем же ключом, что цель учёта
  const forgotten: Record<string, ForgottenMark> = {};
  for (const [id, v] of Object.entries(m.forgotten ?? {})) {
    const split = id.indexOf("|");
    const key = `${agentId(id.slice(0, split))}|${pathKey(id.slice(split + 1))}`;
    const folder = forgotten[key]?.folder ?? v.folder;
    forgotten[key] = { ...(forgotten[key]?.trusted || v.trusted ? { trusted: true as const } : {}), ...(folder && { folder }) };
  }
  const before: Record<string, string> = {};
  const folders: Record<string, string> = {};
  for (const [id, v] of Object.entries(m.trustedBefore ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const split = id.indexOf("|");
    const key = `${agentId(id.slice(0, split))}|${pathKey(id.slice(split + 1))}`;
    before[key] = v;
    // Отпечаток папки — только у действующей отметки
    const folder = m.trustedFolder?.[id];
    if (typeof folder === "string") folders[key] = folder;
  }
  return { version: 1, ...(typeof m.engine === "string" && { engine: m.engine }),
    ...(typeof m.machine === "string" && /^[0-9a-f]{6,32}$/.test(m.machine) && { machine: m.machine }),
    ...(Array.isArray(m.machineOther) && m.machineOther.some((x) => typeof x === "string" && /^[0-9a-f]{6,32}$/.test(x))
      && { machineOther: [...new Set(m.machineOther.filter((x) => typeof x === "string" && /^[0-9a-f]{6,32}$/.test(x)))].sort() }), targets, secretFiles, ...(roots && Object.keys(roots).length && { roots }),
    ...(Object.keys(forgotten).length > 0 && { forgotten }), ...(Object.keys(before).length > 0 && { trustedBefore: before }),
    ...(Object.keys(folders).length > 0 && { trustedFolder: folders }),
    ...(typeof m.builtinSkill === "string" && { builtinSkill: m.builtinSkill }),
    ...(Array.isArray(m.noModes) && m.noModes.length > 0 && { noModes: m.noModes }),
    ...(normalizeMade(m.made) && { made: normalizeMade(m.made) }),
    ...(m.agentDirs && Object.keys(m.agentDirs).length > 0 && { agentDirs: Object.fromEntries(Object.entries(m.agentDirs).map(([k, v]) => [agentId(k), v])) }),
    ...(m.agentDirsWas && Object.keys(m.agentDirsWas).length > 0 && { agentDirsWas: Object.fromEntries(Object.entries(m.agentDirsWas).map(([k, v]) => [agentId(k), v])) }),
    ...(m.adoptedDirs && Object.keys(m.adoptedDirs).length > 0 && { adoptedDirs: Object.fromEntries(Object.entries(m.adoptedDirs).map(([k, v]) => [pathKey(k), { ...v, agent: agentId(v.agent) }])) }),
    ...(m.adopted && Object.keys(m.adopted).length > 0 && { adopted: Object.fromEntries(Object.entries(m.adopted).map(([id, v]) => { const split = id.indexOf("|"); const dir = id.slice(split + 1); return [`${agentId(id.slice(0, split))}|${dir === "global" ? dir : pathKey(dir)}`, v]; })) }) };
}

// Хеш записи, для которой при миграции нашлись разные значения и ни одно не совпало с диском:
// цель получает обычный конфликт этого файла («изменён вручную»), --force разрешает с бэкапом
export const UNKNOWN_HASH = "unknown";

// Миграция в памяти: dry-run не переписывает ни учёт, ни файлы цели.
// Учёт цели, чью папку подменили (trust.ts: trustState; круг 10l): записи доверия в нём остаются (снять поставленное
// miksy может только он), но «доверие ставил miksy» больше не значит, что ответы в окне Claude — ваши. Метка — символ:
// в учёт (JSON) не попадает; копии и canonicalState её сохраняют
const REPLACED = Symbol("папка подменена");
export const markReplaced = (st: TargetState): TargetState => Object.assign(st, { [REPLACED]: true });
export const isReplaced = (st: TargetState | undefined) => !!st && (st as { [REPLACED]?: true })[REPLACED] === true;

export function canonicalState(state: TargetState): TargetState {
  const out = mergeStates(emptyState(), state);
  return isReplaced(state) ? markReplaced(out) : out;
}

// Добавляет записи from в into (уже канонический). Одно отображение старый→новый (pathKey) для
// всех структур: files, merges, exclude, toml, links и aliases — после переезда родителя
// защита симлинка и логические пути остаются под тем же ключом, что и сам файл
export const hasAny = (st: TargetState) => ["files", "merges", "exclude", "toml", "blocks", "originals", "trust", "approvals"].some((p) => Object.keys((st as any)[p] ?? {}).length);
function mergeStates(into: TargetState, from: TargetState): TargetState {
  for (const part of ["files", "merges", "mergeValues", "exclude", "toml", "blocks", "originals"] as const) {
    for (const [p, value] of Object.entries(from[part] ?? {})) {
      const key = pathKey(p);
      if (part === "files" && isLink(p)) (into.links ??= {})[key] ??= p;
      if (part !== "exclude") rememberPath(into, p);
      mergeEntry(part, (into[part] ??= {}) as Record<string, unknown>, key, value);
    }
  }
  for (const [p, link] of Object.entries(from.links ?? {})) (into.links ??= {})[pathKey(p)] ??= link;
  for (const [p, list] of Object.entries(from.aliases ?? {})) {
    const key = pathKey(p);
    (into.aliases ??= {})[key] = [...new Set([...(into.aliases[key] ?? []), ...list])];
  }
  if (from.secrets?.length) into.secrets = [...new Set([...(into.secrets ?? []), ...from.secrets])].sort();
  for (const [n, list] of Object.entries(from.servers ?? {})) (into.servers ??= {})[n] = [...new Set([...(into.servers[n] ?? []), ...list])].sort();
  for (const [p, list] of Object.entries(from.approvals ?? {})) (into.approvals ??= {})[pathKey(p)] = [...new Set([...(into.approvals[pathKey(p)] ?? []), ...list])].sort();
  for (const [p, list] of Object.entries(from.ownMcp ?? {})) (into.ownMcp ??= {})[pathKey(p)] = [...new Set([...(into.ownMcp[pathKey(p)] ?? []), ...list])].sort();
  if (from.trust) into.trust = { ...into.trust, ...structuredClone(from.trust) };
  if (from.group) into.group = true;
  if (from.everTrusted) into.everTrusted = true;
  if (from.dialog) into.dialog ??= from.dialog;
  if (from.folder) into.folder ??= from.folder;
  if (from.skillsSeen) into.skillsSeen = { ...from.skillsSeen, ...into.skillsSeen };
  // Две записи одной цели: «с первой записи» — только если обе такие
  if (from.made && (into.made || !hasAny(into))) into.made = true;
  else delete into.made;
  return into;
}

export function rememberPath(state: TargetState, path: string) {
  const key = pathKey(path), logical = slash(resolve(path));
  if (key !== logical) (state.aliases ??= {})[key] = [...new Set([...(state.aliases[key] ?? []), logical])];
}

// Сведения о путях, которыми miksy больше не владеет (файл удалён, ключи сняты)
export function pruneState(state: TargetState) {
  const live = new Set([...Object.keys(state.files), ...Object.keys(state.merges), ...Object.keys(state.toml ?? {}), ...Object.keys(state.blocks ?? {})]);
  for (const k of Object.keys(state.aliases ?? {})) if (!live.has(k)) delete state.aliases![k];
  for (const k of Object.keys(state.links ?? {})) if (!(k in state.files) && !(k in (state.blocks ?? {}))) delete state.links![k];
  if (state.aliases && !Object.keys(state.aliases).length) delete state.aliases;
  if (state.links && !Object.keys(state.links).length) delete state.links;
}

const diskText = (p: string): string | null => {
  try { return readFileSync(p, "utf8"); } catch { return null; }
};

function mergeEntry(part: "files" | "merges" | "mergeValues" | "exclude" | "toml" | "blocks" | "originals", dest: Record<string, any>, key: string, value: any) {
  if (!(key in dest)) { dest[key] = structuredClone(value); return; }
  if (part === "mergeValues") {
    // Две записи одного имени с разными отпечатками — отпечатка нет (как учёт до 12k): без ложной «правки вручную»
    for (const [k, byName] of Object.entries<Record<string, string>>(value)) {
      const into = (dest[key][k] ??= {});
      for (const [n, h] of Object.entries(byName)) {
        if (!(n in into)) into[n] = h;
        else if (into[n] !== h) delete into[n];
      }
    }
    return;
  }
  if (part === "merges") {
    for (const [k, names] of Object.entries<string[]>(value))
      dest[key][k] = [...new Set([...(dest[key][k] ?? []), ...names])];
  } else if (part === "exclude") dest[key] = [...new Set([...dest[key], ...value])].sort();
  else if (JSON.stringify(dest[key]) !== JSON.stringify(value)) {
    // Разные записи одного файла: та, что совпадает с диском, иначе «хеш неизвестен» —
    // конфликт одной записи, а не отказ всего учёта
    const text = diskText(key);
    if (part === "files") dest[key] = [dest[key], value].find((h) => text !== null && h === sha(text)) ?? UNKNOWN_HASH;
    else if (part === "blocks") dest[key] = UNKNOWN_HASH;
    else if (part === "originals") throw new ManifestError(`учёт: разные оригиналы для ${key} — восстановите manifest.json`);
    else {
      // Блок — по маркерам, без проверки таблиц (их знает адаптер): испорченный блок — «хеш неизвестен», конфликт файла
      const block = text === null ? null : sha(blockText(text));
      dest[key] = [dest[key], value].find((t) => t.hash === block)
        ?? { hash: UNKNOWN_HASH, names: [...new Set([...dest[key].names, ...value.names])] };
    }
  }
}

// Канонический путь файла → другая цель, которая им владеет (кроме цели id)
export function otherOwners(manifest: Manifest, id: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [other, st] of Object.entries(manifest.targets)) if (other !== id) for (const p of Object.keys(st.files)) out.set(p, other);
  return out;
}

// Перед первой записью учёта за запуск — копия прежнего manifest.json (manifest.json.bak)
const savedOnce = new Set<string>();
export function saveManifest(m: Manifest, path = manifestPath()) {
  mkdirSync(dirname(path), { recursive: true });
  if (!savedOnce.has(path) && existsSync(path)) copyFileSync(path, `${path}.bak`);
  savedOnce.add(path);
  const { version, engine: _, ...rest } = m;
  if (rest.made && !rest.made.dirs?.length && !Object.keys(rest.made.files ?? {}).length && !Object.keys(rest.made.keys ?? {}).length) delete rest.made;
  // Точки, где права файлов не меняются (src/modes.ts): записанные и найденные в этом запуске
  const noModes = noModesList(join(configRoot(), "local"), m.noModes ?? []);
  if (noModes.length) rest.noModes = noModes;
  else delete rest.noModes;
  writeAtomic(path, JSON.stringify({ version, engine: packageVersion(), ...rest }, null, 2) + "\n");
}

// Запись через временный файл и rename: на диске либо старое содержимое, либо новое целиком.
// - симлинк: пишем в его цель, ссылка остаётся ссылкой (dotfiles); битый симлинк — отказ;
// - права существующего файла сохраняются (0600 у ~/.claude.json); executable — добавить +x;
// - временный файл рядом с целью, имя уникально, создаётся эксклюзивно;
// - rename не удался (Windows: файл открыт другим процессом) — повторы, затем отказ.
//   Прямой записи нет: при сбое посередине она оставила бы обрезанный файл.
export function writeAtomic(path: string, content: string, opts: { executable?: boolean; sensitive?: boolean } = {}) {
  const target = linkTarget(path);
  mkdirSync(dirname(target), { recursive: true });
  const local = join(configRoot(), "local");
  if (inside(target, local)) {
    opts = { ...opts, sensitive: true };
    // ФС без прав: chmod без падения (local/ на таком диске — отказ раньше, src/secretfiles.ts). Папка-ссылка
    // (local/secrets → другой каталог) — не через неё: права цели ссылки не меняем, как и закрытие local/ (её открытую
    // цель отказывает sync; круг 12h)
    if (process.platform !== "win32") for (let d = dirname(target); inside(d, local); d = dirname(d)) if (!isLink(d)) tryChmod(d, 0o700);
  }
  const mode = opts.sensitive ? (opts.executable ? 0o700 : 0o600) : fileMode(existsSync(target) ? statSync(target).mode & 0o7777 : undefined, !!opts.executable);
  const tmp = `${target}.miksy-tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    // mode при создании урезается umask — выставляем явно. Секретный и исполняемый — с проверкой: не подействовал
    // (ФС без прав) — точка запоминается (src/modes.ts), запись идёт. Под записанной точкой — проверка у любого файла:
    // подействовал — права там снова работают, точка уйдёт из учёта
    if (process.platform !== "win32") setMode(tmp, mode ?? (0o666 & ~process.umask()), !!(opts.sensitive || opts.executable) || !!noModeAt(target));
    renameRetrying(tmp, target);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

function linkTarget(path: string): string {
  if (!isLink(path)) return path;
  try {
    return realPath(path);
  } catch {
    throw new Error(`${path}: симлинк указывает на несуществующий файл — не пишу`);
  }
}

const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

// Права нового содержимого: существующие сохраняются; исполняемому — +x там, где есть чтение.
// undefined — права по умолчанию для нового файла
export function fileMode(existing: number | undefined, executable: boolean): number | undefined {
  if (existing === undefined) return executable ? 0o755 : undefined;
  return executable ? existing | ((existing & 0o444) >> 2) : existing;
}

// Права, до которых надо исправить существующий файл (null — исправлять нечего).
// Секретный: закрыт от группы и остальных — проверяется (mode & 0o077), а не ровно 0600: на exFAT
// chmod 600 даёт 0700, файл всё равно закрыт. Исполняемый: +x там, где есть чтение (секретному — владельцу)
export function repairMode(mode: number, o: { sensitive?: boolean; executable?: boolean }): number | null {
  const cur = mode & 0o7777;
  let m = cur;
  if (o.sensitive) m = (m & ~0o077) | 0o600;
  if (o.executable && (m & 0o111) === 0) m |= o.sensitive ? 0o100 : (m & 0o444) >> 2;
  if (o.sensitive && (cur & 0o077) === 0 && (!o.executable || (cur & 0o111) !== 0)) return null;
  return m === cur ? null : m;
}

// Удаление файла: «занят» — с названием держателя (Windows: файл открыт без FILE_SHARE_DELETE)
export function removeFile(path: string) {
  try { rmSync(path); }
  catch (e) { throw busyError(path, e, "не удалён"); }
}

function renameRetrying(from: string, to: string) {
  for (const wait of [50, 100, 200, 400, 800, 0]) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (!["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      if (!wait) throw busyError(to, e, "не изменён");
      Bun.sleepSync(wait);
    }
  }
}
