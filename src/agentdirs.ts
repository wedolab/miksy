// Папка настроек агента не там, где обычно (круг 12m): переменная окружения агента (адаптер: configDir — CODEX_HOME и
// т. п.) или явная настройка local/machine.yaml (agent_dirs). miksy пишет туда, откуда агент читает: путь «от ~»
// (.codex/config.toml) ядро переводит в папку агента по частям адаптера (configDir.parts). Нет ни переменной, ни
// настройки — всё как раньше, в стандартных местах.
// Откуда значение: machine.yaml сильнее всего (и способ закрепить); Windows — постоянная переменная (реестр: сначала
// пользователя, затем машины) — её видят агент из меню и новые окна; переменная только этого окна — справка, не
// используется (иначе запуск miksy из разных окон гонял бы настройки туда-обратно). macOS и Linux — окружение процесса
// (его задаёт профиль терминала); на macOS другое значение у приложений из Dock (launchctl) — справка
import { existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { canonical, expandHome, fold, quoteArg, samePath, slash, TILDE } from "./paths";
import type { Machine, Os } from "./types";
import { ADAPTERS } from "./agents";
import { agentId } from "./agentid";

type Env = Record<string, string | undefined>;

// Папка настроек агента на этой машине (Machine.agentDirs[id]). parts — из адаптера: что под ~ переезжает куда внутри
// папки; missing — папки нет: sync этого агента не пишет (ошибка с советом)
export type AgentDir = { dir: string; env: string; from: "machine" | "env" | "registry"; parts: Record<string, string>; missing?: true };

// Системные вызовы — подменяемы в тестах (поддельная система)
export const agentDirSys = {
  // Постоянная переменная Windows: HKCU\Environment, затем HKLM (Session Manager\Environment); REG_EXPAND_SZ раскрыт.
  // null — не задана
  registry(name: string): string | null {
    // Песочница тестов: настоящий реестр не читается; значения — из MIKSY_TEST_REGISTRY (JSON «имя → значение»)
    if (process.env.MIKSY_TEST_SANDBOX) {
      try { return (JSON.parse(process.env.MIKSY_TEST_REGISTRY ?? "{}") as Record<string, string>)[name] ?? null; } catch { return null; }
    }
    for (const key of ["HKCU\\Environment", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"]) {
      const r = Bun.spawnSync(["reg", "query", key, "/v", name], { stdout: "pipe", stderr: "ignore", timeout: 10000 });
      if (r.exitCode !== 0) continue;
      const line = r.stdout.toString().split(/\r?\n/).find((l) => l.trim().toLowerCase().startsWith(name.toLowerCase() + " "));
      const m = line?.match(/^\s*\S+\s+(REG_SZ|REG_EXPAND_SZ)\s+(.*?)\s*$/);
      if (!m) continue;
      return m[1] === "REG_EXPAND_SZ" ? expandPercent(m[2], process.env) : m[2];
    }
    return null;
  },
  // macOS: значение для приложений из Dock (launchctl getenv); null — не задано или не узнать
  launchctl(name: string): string | null {
    if (process.env.MIKSY_TEST_SANDBOX) return process.env[`MIKSY_TEST_LAUNCHCTL_${name}`] ?? null;
    const r = Bun.spawnSync(["launchctl", "getenv", name], { stdout: "pipe", stderr: "ignore", timeout: 10000 });
    const v = r.exitCode === 0 ? r.stdout.toString().trim() : "";
    return v || null;
  },
};

// %ИМЯ% → значение окружения (без учёта регистра имени); неизвестное — как есть
export function expandPercent(s: string, env: Env): string {
  return s.replace(/%([^%]+)%/g, (all, n: string) => {
    const k = Object.keys(env).find((x) => x.toUpperCase() === n.toUpperCase());
    return k && env[k] !== undefined ? env[k]! : all;
  });
}

// Путь «от ~» (rel, через «/») агента id: в его папке настроек, если она не стандартная (самая длинная часть-префикс
// configDir.parts), иначе — в домашнем каталоге
export function homePath(machine: Pick<Machine, "home" | "agentDirs">, id: string, rel: string): string {
  const d = machine.agentDirs?.[agentId(id)];
  if (d) {
    const r = rel.replaceAll("\\", "/");
    const k = Object.keys(d.parts).filter((p) => r === p || r.startsWith(p + "/")).sort((a, b) => b.length - a.length)[0];
    if (k !== undefined) return slash(join(d.dir, d.parts[k], r.slice(k.length)));
  }
  return slash(join(machine.home, rel));
}

// Как показать путь человеку: под ~ — «~/…», иначе полностью (слеши «/»)
export const shownPath = (p: string, home: string) => {
  const s = slash(p), h = slash(home);
  return fold(s) === fold(h) ? "~" : fold(s).startsWith(fold(h) + "/") ? `~${s.slice(h.length)}` : s;
};

// Корни записи «домашних» файлов агента: ~, его папка настроек и папка, куда miksy писал прошлый раз (учёт:
// Manifest.agentDirs → Machine.agentDirsWas). Недоступная папка (диск отключён) — тоже корень: проверка корней её
// пропускает, файлов в ней план не видит (их нет на диске)
export function homeRoots(machine: Pick<Machine, "home" | "agentDirs" | "agentDirsWas">, id?: string): string[] {
  const out = [machine.home];
  const ids = id ? [agentId(id)] : [...new Set([...Object.keys(machine.agentDirs ?? {}), ...Object.keys(machine.agentDirsWas ?? {})])];
  for (const a of ids) {
    const d = machine.agentDirs?.[a];
    if (d && !d.missing) out.push(d.dir);
    out.push(...(machine.agentDirsWas?.[a] ?? []));
  }
  const key = (p: string) => { try { return fold(canonical(p)); } catch { return fold(slash(p)); } };
  const seen = new Set<string>();
  return out.filter((p) => { const k = key(p); if (seen.has(k)) return false; seen.add(k); return true; }).map((p) => { try { return canonical(p); } catch { return slash(p); } });
}

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const same = (a: string, b: string) => { try { return samePath(a, b); } catch { return fold(slash(a)) === fold(slash(b)); } };

// Значение даёт те же пути, что и стандарт (CODEX_HOME=~/.codex): папка не нужна
const standardLike = (dir: string, parts: Record<string, string>, home: string) =>
  Object.entries(parts).every(([k, v]) => same(join(dir, v), join(home, k)));

export interface DirsInput {
  agents: string[]; // агенты машины
  setting: Record<string, string>; // local/machine.yaml agent_dirs: id → путь или standard
  env: Env; // окружение этого процесса
  os: Os;
  home: string;
}
// dirs — папки агентов (стандартных нет); notes — справка (doctor «Справочно», sync — строкой); problems — то, что надо
// исправить (папки нет; относительный путь)
export type DirsReport = { dirs: Record<string, AgentDir>; notes: string[]; problems: string[] };

const cache = new Map<string, DirsReport>();
export function resolveAgentDirs(i: DirsInput): DirsReport {
  const ids = [...new Set(i.agents.map(agentId))].filter((a) => ADAPTERS[a]?.configDir);
  const vars = ids.map((a) => ADAPTERS[a].configDir!.env);
  const key = JSON.stringify([ids, i.setting, vars.map((v) => i.env[v] ?? null), i.os, i.home, existsMap(i, ids)]);
  const hit = cache.get(key);
  if (hit) return hit;
  const out: DirsReport = { dirs: {}, notes: [], problems: [] };
  for (const id of ids) {
    const a = ADAPTERS[id];
    const { env: name, parts } = a.configDir!;
    const title = a.title;
    const std = shownPath(join(i.home, Object.keys(parts)[0]), i.home);
    const window = i.env[name] || null;
    const persistent = i.os === "windows" ? agentDirSys.registry(name) || null : window;
    const set = i.setting[id];
    const expand = (v: string) => slash(expandHome(v, i.home));
    let chosen: { value: string; from: AgentDir["from"] } | null = null;
    if (set !== undefined && set !== "standard") chosen = { value: set, from: "machine" };
    else if (set === undefined && persistent) chosen = { value: persistent, from: i.os === "windows" ? "registry" : "env" };
    // Расхождения — справка
    const where = (from: AgentDir["from"]) => (from === "machine" ? "local/machine.yaml: agent_dirs" : name);
    if (set === "standard" && persistent && !standardLike(expand(persistent), parts, i.home))
      out.notes.push(`${name}=${expand(persistent)}, а в local/machine.yaml (agent_dirs) для ${id} — standard: miksy пишет в стандартную ${std}; ${title}, запущенный с этой переменной, настроек miksy не увидит`);
    if (set !== undefined && set !== "standard" && persistent && !same(expand(persistent), expand(set)))
      out.notes.push(`${name}=${expand(persistent)}, а в local/machine.yaml (agent_dirs) для ${id} — ${expand(set)}: miksy пишет туда; ${title}, запущенный с переменной, читает другую папку`);
    if (i.os === "windows" && window && (!persistent || !same(expand(window), expand(persistent))) && set === undefined)
      out.notes.push(persistent
        ? `в этом окне ${name}=${expand(window)}, а постоянная — ${expand(persistent)}: miksy пишет в ${expand(persistent)} (её видят ${title} из меню и новые окна). Закрепить другую папку — miksy agent dir ${id} <путь>`
        : `${name}=${expand(window)} задана только в этом окне (не постоянная): ${title} из меню и новых окон её не видит — miksy пишет в стандартную ${std}. Писать в ${expand(window)} — miksy agent dir ${id} ${quoteArg(expand(window))}`);
    if (i.os === "macos" && set === undefined && window) {
      const dock = agentDirSys.launchctl(name);
      if (dock && !same(expand(dock), expand(window)))
        out.notes.push(`${name}: в терминале ${expand(window)}, а у приложений из Dock — ${expand(dock)} (launchctl): miksy пишет в ${expand(window)}; ${title} из Dock читает другую папку`);
    }
    if (!chosen) continue;
    const value = expand(chosen.value);
    if (!isAbsolute(value) && !TILDE.test(chosen.value)) {
      out.problems.push(`${where(chosen.from)}: ${id} — «${chosen.value}» — относительный путь (агент ищет его от папки запуска): miksy пишет в стандартную ${std}. Укажите полный путь`);
      continue;
    }
    if (standardLike(value, parts, i.home)) continue;
    const dir = (() => { try { return canonical(value); } catch { return slash(value); } })();
    const entry: AgentDir = { dir, env: name, from: chosen.from, parts, ...(!isDir(dir) && { missing: true as const }) };
    out.dirs[id] = entry;
    if (entry.missing) out.problems.push(missingText(id, entry));
  }
  cache.set(key, out);
  return out;
}
const existsMap = (i: DirsInput, ids: string[]) => ids.map((a) => { const v = i.setting[a] ?? i.env[ADAPTERS[a].configDir!.env]; return v ? isDir(slash(expandHome(v, i.home))) : null; });
export const resetAgentDirsCache = () => cache.clear();

// Откуда папка — для текстов
export const dirSource = (d: AgentDir) => (d.from === "machine" ? "local/machine.yaml: agent_dirs" : d.from === "registry" ? `${d.env}, постоянная переменная` : d.env);

// Папки нет — что сделать
export function missingText(id: string, d: AgentDir): string {
  const title = ADAPTERS[id]?.title ?? id;
  const self = ADAPTERS[id]?.configDir?.creates ? ` (${title} создаст её сам при первом запуске — потом повторите sync)` : "";
  const fix = d.from === "machine" ? `поправьте путь: miksy agent dir ${id} <путь>` : `поправьте ${d.env} или укажите папку: miksy agent dir ${id} <путь>`;
  return `${title}: папки настроек ${d.dir} (${dirSource(d)}) нет — настройки ${title} не записаны. Создайте папку${self} или ${fix}`;
}

// Справка doctor: где агент читает настройки (папка не стандартная)
// Папка настроек агента внутри заданной (opencode: <XDG_CONFIG_HOME>/opencode)
export const configFolder = (dir: string, parts: Record<string, string>) => slash(join(dir, Object.values(parts)[0] ?? "")).replace(/(?<=[^/:])\/$/, "");
export const dirNote = (id: string, d: AgentDir) => `${ADAPTERS[id]?.title ?? id} читает настройки из ${configFolder(d.dir, d.parts)} (${dirSource(d)}) — miksy пишет туда`;

// ---- учёт (Manifest.agentDirs, agentDirsWas) ----

type Ledger = { targets: Record<string, Record<string, any>>; agentDirs?: Record<string, string>; agentDirsWas?: Record<string, string[]> };

// Корни прошлых записей агента: папка из учёта (куда miksy писал прошлый раз) и прежние, где в учёте ещё что-то есть
export function wasDirs(m: Ledger): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const id of new Set([...Object.keys(m.agentDirs ?? {}), ...Object.keys(m.agentDirsWas ?? {})]))
    out[id] = [...new Set([...(m.agentDirs?.[id] ? [m.agentDirs[id]] : []), ...(m.agentDirsWas?.[id] ?? [])])];
  return out;
}

// Пути учёта целей агента: файлы, слияния, TOML, блоки, файлы доверия
function ledgerPaths(m: Ledger, id: string): string[] {
  const out: string[] = [];
  for (const [tid, st] of Object.entries(m.targets)) {
    if (agentId(tid.slice(0, tid.indexOf("|"))) !== id) continue;
    for (const k of ["files", "merges", "toml", "blocks", "originals"]) out.push(...Object.keys(st[k] ?? {}));
    out.push(...Object.keys(st.trust ?? {}).map((t) => { try { return String(JSON.parse(t)[0]); } catch { return ""; } }));
  }
  return out.filter(Boolean);
}

// Папка агента сменилась (переезд): куда писал прошлый раз — stdDir, если записи не было. null — не сменилась
export function dirChange(m: Ledger, machine: Pick<Machine, "agentDirs">, id: string): { from: string | null; to: string | null } | null {
  const was = m.agentDirs?.[id] ?? null;
  const now = machine.agentDirs?.[id]?.dir ?? null;
  if (was === now || (was && now && same(was, now))) return null;
  return { from: was, to: now };
}

// После sync агента: запомнить папку, куда он писал сейчас; прежняя остаётся корнем, пока в учёте есть записи под ней
export function noteAgentDir(m: Ledger, machine: Pick<Machine, "agentDirs">, id: string) {
  const now = machine.agentDirs?.[id];
  const was = m.agentDirs?.[id];
  if (now && !now.missing) (m.agentDirs ??= {})[id] = now.dir;
  else if (!now && m.agentDirs) delete m.agentDirs[id];
  if (was && !(now && same(was, now.dir))) (m.agentDirsWas ??= {})[id] = [...new Set([...(m.agentDirsWas?.[id] ?? []), was])];
  pruneWas(m);
}

// Прежние папки без записей учёта — забыть
export function pruneWas(m: Ledger) {
  for (const [id, list] of Object.entries(m.agentDirsWas ?? {})) {
    const paths = ledgerPaths(m, id);
    const keep = list.filter((d) => !(m.agentDirs?.[id] && same(d, m.agentDirs[id])) && paths.some((p) => fold(slash(p)).startsWith(fold(slash(d)).replace(/\/$/, "") + "/")));
    if (keep.length) m.agentDirsWas![id] = keep;
    else delete m.agentDirsWas![id];
  }
  if (m.agentDirs && !Object.keys(m.agentDirs).length) delete m.agentDirs;
  if (m.agentDirsWas && !Object.keys(m.agentDirsWas).length) delete m.agentDirsWas;
}

// Строка sync о переезде папки агента
export function moveText(id: string, change: { from: string | null; to: string | null }, home: string, d?: AgentDir): string {
  const a = ADAPTERS[id];
  const std = shownPath(join(home, Object.keys(a?.configDir?.parts ?? { [`.${id}`]: "" })[0]), home);
  const from = change.from ?? std;
  return change.to
    ? `${a?.title ?? id} читает настройки из ${a?.configDir ? configFolder(change.to, a.configDir.parts) : change.to}${d ? ` (${dirSource(d)})` : ""} — переношу записанное miksy из ${change.from && a?.configDir ? configFolder(change.from, a.configDir.parts) : from}`
    : `${a?.title ?? id} снова читает настройки из стандартной ${std} — переношу записанное miksy из ${change.from && a?.configDir ? configFolder(change.from, a.configDir.parts) : from}`;
}

// Путь «от ~» любого агента (копия «до miksy», restore): по части-префиксу той папки агента, которой он принадлежит
export function anyHomePath(machine: Pick<Machine, "home" | "agentDirs">, rel: string): string {
  const r = rel.replaceAll("\\", "/");
  for (const [id, d] of Object.entries(machine.agentDirs ?? {}))
    if (Object.keys(d.parts).some((p) => r === p || r.startsWith(p + "/"))) return homePath(machine, id, r);
  return slash(join(machine.home, rel));
}

// Прежние папки агента, которых сейчас нет на диске (диск отключён, папку убрали): записанное туда план не трогает
export function awayDirs(machine: Pick<Machine, "agentDirs" | "agentDirsWas">, id: string): string[] {
  const now = machine.agentDirs?.[agentId(id)];
  return (machine.agentDirsWas?.[agentId(id)] ?? []).filter((d) => !(now && same(d, now.dir)) && !existsSync(d));
}

// Папки настроек агентов, которые есть на диске (для поиска агентов на машине: агент только с CODEX_HOME и т. п. и без
// команды в PATH; круг 12p): все адаптеры с configDir, значение — как у resolveAgentDirs; id → папка настроек агента
export function foundDirs(i: { home: string; os: Os; env?: Env; setting?: Record<string, string> }): Record<string, string> {
  const r = resolveAgentDirs({ agents: Object.keys(ADAPTERS), setting: i.setting ?? {}, env: i.env ?? process.env, os: i.os, home: i.home });
  return Object.fromEntries(Object.entries(r.dirs).filter(([, d]) => !d.missing).map(([id, d]) => [id, configFolder(d.dir, d.parts)]));
}
