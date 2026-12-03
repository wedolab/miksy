// miksy move — перенести MCP-сервер или skill из одного слоя конфигурации в другой (круг 12z).
// Места имени — слои global, workspace и дерева (layers/tree/…); особые слои (именованные из map.yaml: env-<os>, слои
// по match) и встроенный skill — только справка. План — честным сравнением: копия map.yaml и слоёв (у skills — только
// SKILL.md пустой) во временной папке, перенос в копии и для каждой цели этой машины действующее до и после.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, cpSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { layerDir } from "./adopt";
import { backup, neverCopied } from "./backup";
import { withBuiltin } from "./builtin";
import { gitIgnored, LAYER_PARTS, loadLayer, loadMap, parseYaml, treeLayers } from "./load";
import { pathKey, slash } from "./paths";
import { merge, selectGlobal, selectProject } from "./resolve";
import { skillFileKind, textFile } from "./secrets";
import type { Machine, MiksyMap, Os } from "./types";

export type Kind = "mcp" | "skill";
// Место имени в слоях. level — уровень для --from/--to (global, workspace, путь в дереве); null — особый слой.
// files — пути от корня конфигурации: файлы mcp/*.yaml с этим именем или папка skills/<имя>
export interface Place { kind: Kind; dir: string; level: string | null; label: string; files: string[]; special?: string }

const rel = (root: string, p: string) => slash(relative(root, p));
const lower = (s: string) => s.toLowerCase();

// Особый слой: как его подключает map.yaml
function specialText(name: string, map: MiksyMap | null): string {
  const uses = [
    ...(map?.global ?? []).filter((e) => e.use === name).map((e) => `global${e.os ? ` (os: ${[e.os].flat().join(", ")})` : ""}`),
    ...(map?.layers ?? []).filter((e) => e.use === name).map((e) => `layers (match: ${e.match ?? "—"}${e.os ? `, os: ${[e.os].flat().join(", ")}` : ""})`),
  ];
  return uses.length ? `подключается map.yaml: ${uses.join("; ")}` : "не подключён в map.yaml";
}

// Определения MCP с этим именем в папке mcp/ слоя (по полю name, имя файла может быть иным)
function mcpFiles(layer: string, name: string): string[] {
  const dir = join(layer, "mcp");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort().filter((f) => {
    try {
      const d = parseYaml(readFileSync(join(dir, f), "utf8")) as Record<string, unknown> | null;
      return !!d && typeof d === "object" && String(d.name) === name;
    } catch { return false; }
  }).map((f) => join(dir, f));
}

export function findPlaces(name: string, root: string): Place[] {
  const out: Place[] = [];
  let map: MiksyMap | null = null;
  try { map = loadMap(root); } catch { /* map.yaml с ошибкой — откажет загрузка целей */ }
  const add = (dir: string, level: string | null, special?: string) => {
    const label = rel(root, dir);
    const m = mcpFiles(dir, name);
    if (m.length) out.push({ kind: "mcp", dir, level, label, files: m.map((f) => rel(root, f)), ...(special && { special }) });
    const s = join(dir, "skills", name);
    if (existsSync(join(s, "SKILL.md"))) out.push({ kind: "skill", dir, level, label, files: [rel(root, s)], ...(special && { special }) });
  };
  const sub = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !LAYER_PARTS.has(e.name)).map((e) => e.name).sort(); } catch { return []; } };
  const tree = (dir: string, r: string) => {
    add(dir, r || "workspace");
    for (const n of sub(dir)) tree(join(dir, n), r ? `${r}/${n}` : n);
  };
  const named = (dir: string, r: string) => {
    add(dir, r === "global" ? "global" : null, r === "global" ? undefined : specialText(r, map));
    for (const n of sub(dir)) named(join(dir, n), `${r}/${n}`);
  };
  const layers = join(root, "layers");
  for (const n of sub(layers)) n === "tree" ? tree(join(layers, n), "") : named(join(layers, n), n);
  return out;
}

// Уровень по каталогу слоя (как его называют --from/--to)
export function levelOf(dir: string, root: string): string {
  const r = rel(join(root, "layers"), dir);
  if (r === "global") return "global";
  if (r === "tree") return "workspace";
  return r.replace(/^tree\//, "");
}

// Уровень a — строго выше b в дереве слоёв (global — не в дереве: домашние настройки)
const above = (a: string, b: string) => a !== "global" && b !== "global" && a !== b && (a === "workspace" || lower(b).startsWith(lower(a) + "/"));
const covers = (a: string, b: string) => lower(a) === lower(b) || above(a, b);

// Все файлы под путём (папка или файл) — пути от корня; ссылки — как есть, внутрь не заходим
function allFiles(root: string, p: string): string[] {
  const abs = join(root, p);
  const st = lstatSync(abs);
  if (!st.isDirectory()) return [p];
  return readdirSync(abs).sort().flatMap((e) => allFiles(root, `${p}/${e}`));
}

// Нормализованный документ YAML: ключи по порядку
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, sorted(x)]))
  : v;
const mcpDoc = (abs: string) => { try { return JSON.stringify(sorted(parseYaml(readFileSync(abs, "utf8")))); } catch { return `?${abs}`; } };

// Одно и то же: MCP — тот же набор определений, skill — те же файлы с тем же содержимым
function samePlace(a: Place, b: Place, root: string): boolean {
  if (a.kind === "mcp") {
    const docs = (p: Place) => p.files.map((f) => mcpDoc(join(root, f))).sort();
    return JSON.stringify(docs(a)) === JSON.stringify(docs(b));
  }
  const tree = (p: Place) => allFiles(root, p.files[0]).map((f) => f.slice(p.files[0].length));
  const ta = tree(a), tb = tree(b);
  if (JSON.stringify(ta) !== JSON.stringify(tb)) return false;
  return ta.every((f) => {
    const x = join(root, a.files[0] + f), y = join(root, b.files[0] + f);
    const sx = lstatSync(x), sy = lstatSync(y);
    if (sx.isSymbolicLink() || sy.isSymbolicLink()) return sx.isSymbolicLink() && sy.isSymbolicLink() && readlinkSync(x) === readlinkSync(y);
    return readFileSync(x).equals(readFileSync(y));
  });
}

export interface MoveTarget { key: string; title: string; rel: string }
export interface MovePlan {
  kind: Kind;
  name: string;
  from: Place;
  to: { level: string; dir: string };
  dest?: Place; // одноимённый на новом уровне
  same: boolean; // и он тот же — старое просто убирается
  moves: [string, string][]; // откуда → куда (пути от корня)
  gain: string[]; lose: string[]; change: string[]; // цели (заголовки); дом — первым
  notes: string[];
  problems: string[]; // перенос невозможен
}

export const HOME_TITLE = "домашние настройки агентов (во всех папках, в том числе вне проектов)";

// Выполнить перенос в корне root (настоящем или копии). real — с бэкапом заменяемого
export function applyMove(p: MovePlan, root: string, real: boolean): { deleted: string[] } {
  const deleted: string[] = [];
  const remove = (f: string) => {
    const abs = join(root, f);
    if (real) for (const x of allFiles(root, f)) if (lstatSync(join(root, x)).isFile()) backup(join(root, x));
    rmSync(abs, { recursive: true, force: true });
    deleted.push(f);
  };
  if (p.same) for (const f of p.from.files) { rmSync(join(root, f), { recursive: true, force: true }); deleted.push(f); }
  else {
    if (p.dest) for (const f of p.dest.files) remove(f);
    for (const [a, b] of p.moves) {
      mkdirSync(dirname(join(root, b)), { recursive: true });
      try { renameSync(join(root, a), join(root, b)); }
      catch (e) {
        // Другой том (каталог слоя — ссылка): копия и удаление
        if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
        cpSync(join(root, a), join(root, b), { recursive: true, verbatimSymlinks: true });
        rmSync(join(root, a), { recursive: true, force: true });
      }
    }
  }
  // Пустые mcp/ и skills/ на старом месте — прочь; сам каталог слоя и layer.yaml остаются
  const part = join(root, p.from.label, p.kind === "mcp" ? "mcp" : "skills");
  try { if (!readdirSync(part).length) rmdirSync(part); } catch { /* нет или не пуст */ }
  return { deleted };
}

// Копия map.yaml и слоёв для расчёта: layer.yaml и mcp/*.yaml — как есть, инструкции и SKILL.md — пустые
function sandbox(root: string): string {
  const box = mkdtempSync(join(tmpdir(), "miksy-move-"));
  copyFileSync(join(root, "map.yaml"), join(box, "map.yaml"));
  const walk = (from: string, to: string) => {
    mkdirSync(to, { recursive: true });
    for (const e of readdirSync(from, { withFileTypes: true })) {
      const a = join(from, e.name), b = join(to, e.name);
      if (e.isFile() && e.name === "layer.yaml") copyFileSync(a, b);
      if (!e.isDirectory()) continue;
      if (e.name === "mcp") {
        mkdirSync(b);
        for (const f of readdirSync(a)) if (/\.ya?ml$/.test(f) && lstatSync(join(a, f)).isFile()) copyFileSync(join(a, f), join(b, f));
      } else if (e.name === "instructions") {
        mkdirSync(b);
        for (const f of readdirSync(a)) if (f.endsWith(".md")) writeFileSync(join(b, f), "");
      } else if (e.name === "skills") {
        mkdirSync(b);
        for (const s of readdirSync(a)) if (existsSync(join(a, s, "SKILL.md"))) { mkdirSync(join(b, s)); writeFileSync(join(b, s, "SKILL.md"), ""); }
      } else if (LAYER_PARTS.has(e.name)) mkdirSync(b);
      else walk(a, b);
    }
  };
  if (existsSync(join(root, "layers"))) walk(join(root, "layers"), join(box, "layers"));
  return box;
}

// Действующее имя в каждой цели: определение проекта, иначе — домашних настроек (так видит агент)
function coverage(root: string, os: Os, kind: Kind, name: string, targets: MoveTarget[], id: (item: any) => string): Map<string, string | undefined> {
  const map = loadMap(root);
  const pick = (r: ReturnType<typeof merge>) => {
    const hit = kind === "mcp" ? r.mcp.find((m) => m.item.name === name) : r.skills.find((s) => s.item.name === name);
    return hit ? id(hit.item) : undefined;
  };
  const home = pick(merge(withBuiltin(selectGlobal(map, os).map((n) => loadLayer(n, root))).layers, os));
  const out = new Map<string, string | undefined>([["~", home]]);
  for (const t of targets) out.set(t.key, pick(merge([...treeLayers(t.rel, root), ...selectProject(map, t.rel, os).map((n) => loadLayer(n, root))], os)) ?? home);
  return out;
}

const REL_PATH = /^\.{1,2}[\\/]/;
const ABS = /^([A-Za-z]:[\\/]|[\\/]|~|\$\{)/;

export function planMove(name: string, kind: Kind, from: Place, toLevel: string, places: Place[], machine: Machine, targets: MoveTarget[], root: string): MovePlan {
  const toDir = layerDir(toLevel, root);
  const to = { level: levelOf(toDir, root), dir: toDir };
  const dest = places.find((p) => p.kind === kind && pathKey(p.dir) === pathKey(toDir));
  const same = !!dest && samePlace(from, dest, root);
  const toRel = rel(root, toDir);
  const moves: [string, string][] = same ? [] : from.files.map((f) => [f, `${toRel}/${kind === "mcp" ? "mcp" : "skills"}/${basename(f)}`]);
  const problems: string[] = [];
  const notes: string[] = [];

  // Файл с тем же именем на новом месте — другой сервер
  if (!same) for (const [, b] of moves)
    if (existsSync(join(root, b)) && !dest?.files.some((f) => pathKey(join(root, f)) === pathKey(join(root, b))))
      problems.push(`${b} уже есть (${kind === "mcp" ? "другой сервер" : "папка без SKILL.md"}) — переименуйте файл или уберите его`);
  // Заменяемое — с копией в local/backups; .env и ключи miksy не копирует — их не теряем молча
  if (dest && !same) {
    const nocopy = dest.files.flatMap((f) => allFiles(root, f)).filter((f) => neverCopied(f) || lstatSync(join(root, f)).isSymbolicLink());
    if (nocopy.length) problems.push(`в заменяемом ${dest.files.join(", ")} есть файлы, которые miksy не копирует в бэкап: ${nocopy.join(", ")} — перенесите их сами или уберите заменяемое вручную`);
  }
  // Ничего нового в git: что git конфигурации не видит на старом месте, не должно стать видимым на новом
  if (moves.length) {
    const pairs = moves.flatMap(([a, b]) => allFiles(root, a).map((f) => [f, b + f.slice(a.length)] as [string, string]));
    const was = gitIgnored(root, pairs.map(([a]) => a));
    const now = gitIgnored(root, pairs.filter(([a]) => was.has(a)).map(([, b]) => b));
    const open = pairs.filter(([a, b]) => was.has(a) && !now.has(b));
    if (open.length)
      problems.push(`git конфигурации перестанет скрывать: ${open.map(([, b]) => b).join(", ")} — сейчас .gitignore скрывает их только на старом месте; добавьте новое место в .gitignore и повторите`);
  }

  // Ниже нового уровня — одноимённый (перекроет перенесённый в своём поддереве); особые слои — справка
  for (const p of places.filter((x) => x.kind === kind && x !== from && x !== dest)) {
    if (p.level === null) notes.push(`есть и в особом слое ${p.label} (${p.special}) — move его не трогает`);
    else if (to.level === "global" ? p.level !== "global" : above(to.level, p.level))
      notes.push(`ниже нового уровня своё определение: ${p.files.join(", ")} — в ${p.level === "workspace" ? "проектах workspace" : p.level} действует оно, а не перенесённое`);
  }
  // exclude этого имени в слоях дерева: исключает пришедшее из слоёв выше
  const ex = `${kind}.${name}`;
  const layerYamls = (dir: string, r: string, out: [string, string, string[]][] = []) => {
    try {
      const f = join(dir, "layer.yaml");
      if (existsSync(f)) {
        const d = parseYaml(readFileSync(f, "utf8")) as { exclude?: unknown; skill_secrets?: unknown } | null;
        out.push([r, rel(root, f), [...(Array.isArray(d?.exclude) ? d.exclude.map(String) : []), ...(Array.isArray(d?.skill_secrets) ? d.skill_secrets.map((s) => `secret:${s}`) : [])]]);
      }
      for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && !LAYER_PARTS.has(e.name)) layerYamls(join(dir, e.name), r ? `${r}/${e.name}` : e.name, out);
    } catch { /* нет каталога */ }
    return out;
  };
  const treeMeta = layerYamls(join(root, "layers", "tree"), "").map(([r, f, v]) => [r || "workspace", f, v] as [string, string, string[]]);
  for (const [l, f, v] of treeMeta.filter(([, , v]) => v.includes(ex))) {
    const before = from.level !== null && above(from.level, l), after = above(to.level, l);
    if (before && !after) notes.push(`${f}: exclude ${ex} больше не будет его исключать (новый уровень не выше ${l})`);
    if (!before && after) notes.push(`${f}: exclude ${ex} будет его исключать — в ${l} и ниже перенесённого не будет`);
  }
  for (const n of readdirSafe(join(root, "layers")).filter((n) => n !== "tree")) {
    const f = join(root, "layers", n, "layer.yaml");
    try {
      const d = parseYaml(readFileSync(f, "utf8")) as { exclude?: unknown } | null;
      if (Array.isArray(d?.exclude) && d.exclude.map(String).includes(ex) && (n !== "global" || (from.level !== "global" && to.level === "global")))
        notes.push(`${rel(root, f)}: exclude ${ex} — проверьте, как он действует после переноса`);
    } catch { /* нет файла */ }
  }

  if (kind === "mcp") {
    // Пути от папки запуска: на новом уровне сервер запустится в другой папке
    for (const f of from.files) {
      type Def = { command?: unknown; args?: unknown } | null;
      let d: Def = null;
      try { d = parseYaml(readFileSync(join(root, f), "utf8")) as Def; } catch { continue; }
      const cmd = typeof d?.command === "string" ? [d.command] : [];
      const args = Array.isArray(d?.args) ? d.args.map(String).map((a) => a.replace(/^--?[\w-]+=/, "")) : [];
      const rels = [...cmd.filter((c) => !ABS.test(c) && (REL_PATH.test(c) || /[\\/]/.test(c))), ...args.filter((a) => REL_PATH.test(a))];
      for (const r of [...new Set(rels)])
        notes.push(`путь «${r}» в ${f} отсчитывается от папки, где агент запускает сервер (обычно папка проекта), — на новом уровне может указывать не туда`);
    }
  } else {
    // Файлы, похожие на секреты, переезжают вместе с папкой (git их по-прежнему не видит — проверено выше)
    const secretish = allFiles(root, from.files[0]).filter((f) => skillFileKind(basename(f), false) === "secret").map((f) => f.slice(from.files[0].length + 1));
    if (secretish.length) notes.push(`вместе с папкой переезжают: ${secretish.join(", ")}`);
    // skill_secrets слоёв, которые покрывали старое место, но не покрывают новое, — те, что skill упоминает
    const text = allFiles(root, from.files[0]).map((f) => textFile(join(root, f)) ?? "").join("\n");
    for (const [l, f, v] of treeMeta) {
      if (from.level === null || !covers(l, from.level) || covers(l, to.level)) continue;
      const names = v.filter((x) => x.startsWith("secret:")).map((x) => x.slice(7)).filter((n) => text.includes(n));
      if (names.length) notes.push(`${f}: skill_secrets ${names.join(", ")} — skill их упоминает; вне ${l} miksy secret их не выдаст — если нужны, объявите на новом уровне`);
    }
  }

  // Кто получит, потеряет, у кого изменится: копия конфигурации, перенос в ней, сравнение
  const gain: string[] = [], lose: string[] = [], change: string[] = [];
  if (!problems.length) {
    const box = sandbox(root);
    try {
      const boxRel = (dir: string) => slash(relative(box, dir));
      const moved = new Set([...from.files, ...(same && dest ? dest.files : []), ...moves.map(([, b]) => b)].map(lower));
      const id = kind === "mcp" ? (item: unknown) => JSON.stringify(sorted({ ...(item as object), os: undefined }))
        : (item: { dir: string }) => (moved.has(lower(boxRel(item.dir))) ? "moved" : boxRel(item.dir));
      const before = coverage(box, machine.os, kind, name, targets, id);
      applyMove({ kind, name, from, to, dest, same, moves, gain, lose, change, notes, problems }, box, false);
      const after = coverage(box, machine.os, kind, name, targets, id);
      const titles = new Map([["~", HOME_TITLE], ...targets.map((t) => [t.key, t.title] as [string, string])]);
      for (const [k, b] of before) {
        const a = after.get(k);
        if (b === a) continue;
        (b === undefined ? gain : a === undefined ? lose : change).push(titles.get(k)!);
      }
    } finally { rmSync(box, { recursive: true, force: true }); }
  }
  return { kind, name, from, to, dest, same, moves, gain, lose, change, notes, problems };
}

function readdirSafe(dir: string): string[] { try { return readdirSync(dir); } catch { return []; } }

// Список целей человеком: длинный — первые и число остальных
export function listText(items: string[], max = 8): string {
  const home = items.filter((t) => t === HOME_TITLE);
  const rest = items.filter((t) => t !== HOME_TITLE).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const shown = rest.slice(0, max);
  return [...home, ...(shown.length ? [shown.join(", ") + (rest.length > max ? ` и ещё ${rest.length - max}` : "")] : [])].map((l) => `    ${l}`).join("\n");
}
