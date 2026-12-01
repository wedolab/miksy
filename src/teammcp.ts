// Серверы команды — всем агентам (круг 12s). Команда проекта кладёт MCP-серверы в закоммиченный файл одного агента
// (адаптер: teamMcp — Claude: .mcp.json, opencode: opencode.json, Codex: .codex/config.toml); остальные агенты их не
// видят. miksy передаёт их таким агентам туда же, куда серверы слоёв, но не определением, а запуском:
// - stdio — «miksy mcp <агент> <место> <сервер>»; в local/run/<агент>/<место>/ — справка запуска (файл команды, имя,
//   хеш одобренного определения, папка проекта). miksy mcp при запуске читает определение из файла команды, сверяет
//   хеш (команда изменила сервер — не запускает), раскрывает ${ИМЯ} и ${ИМЯ:-значение} из окружения, которое агент
//   дал серверу (правила Claude), и запускает его в папке проекта. Значения из файла команды никуда не копируются;
// - HTTP без ссылок и без похожих на секрет заголовков — url и заголовки как есть.
// Сервер команды — запуск чужой команды из репо: передаётся только с решением — «да» пользователя (miksy trust, вопрос
// в конце sync; local/trust.json, по серверу: имя → хеш определения) или настройкой слоя import_mcp. Изменился сервер —
// снова вопрос, только о нём. Сервер слоя с тем же именем главнее; exclude: [mcp.<имя>] и mcp_off действуют и здесь
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Adapter, TeamDef, TeamStatus } from "./adapter";
import { writeAtomic } from "./manifest";
import { ADAPTERS } from "./agents";
import { pathKey, slash } from "./paths";
import { hasRef, teamVars } from "./teamdef";
import { type PendingTrust, teamFiles } from "./trust";
import type { McpServer, Os, Resolved } from "./types";

// Сервер командного файла: file — относительно проекта; reader — id агента, чей это файл; def — определение или why —
// почему его не передать
export type TeamServer = { name: string; file: string; reader: string; def?: TeamDef; why?: string; hash: string };
export type TeamScan = { servers: TeamServer[]; errors: string[] };

const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as any)[k])])) : v);
// Хеш определения: от имени и полной формы (без файла: сервер переехал в другой файл команды тем же — решение то же)
export const teamHash = (name: string, def: TeamDef) => "t1:" + createHash("sha256").update(JSON.stringify(canon({ name, ...def }))).digest("hex");

// Командные файлы всех агентов: [агент, файл]
const teamFilesOfAgents = () => Object.values(ADAPTERS).flatMap((a) => (a.teamMcp?.files ?? []).map((f) => [a.id, f] as const));

// Разбор одного командного файла (и miksy mcp при запуске)
export function readTeamFile(reader: string, abs: string, file: string): Record<string, TeamDef | { why: string }> {
  const spec = ADAPTERS[reader]?.teamMcp;
  if (!spec) throw new Error(`у агента ${reader} нет командного файла серверов`);
  return spec.read(readFileSync(abs, "utf8"), file);
}

// Кэш разбора на запуск: проект → отпечаток (размер и время файлов, индекс git) → итог
const cache = new Map<string, { key: string; scan: TeamScan }>();
const stamp = (p: string) => { try { const s = statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return "-"; } };

// Серверы командных файлов проекта (только отслеживаемых git: свой файл miksy и чужой неотслеживаемый — не команды)
export function scanTeamMcp(dir: string): TeamScan {
  const present = teamFilesOfAgents().filter(([, f]) => existsSync(join(dir, f)));
  if (!present.length) return { servers: [], errors: [] };
  const key = [...present.map(([, f]) => `${f}=${stamp(join(dir, f))}`), stamp(join(dir, ".git", "index"))].join("|");
  const hit = cache.get(pathKey(dir));
  if (hit?.key === key) return hit.scan;
  // Отслеживаемые git (в индексе, в том числе за ссылкой) — как файлы команды у доверия
  const team = teamFiles(dir, present.map(([, f]) => f));
  const scan: TeamScan = { servers: [], errors: [] };
  for (const [reader, file] of present) {
    if (!team.has(file)) continue;
    let parsed: Record<string, TeamDef | { why: string }>;
    try { parsed = readTeamFile(reader, join(dir, file), file); }
    catch (e) {
      scan.errors.push(`${file} команды не разбирается — его серверы другим агентам не передаются (${(e as Error).message.split("\n")[0]})`);
      continue;
    }
    for (const [name, d] of Object.entries(parsed))
      scan.servers.push("why" in d ? { name, file, reader, why: d.why, hash: "" } : { name, file, reader, def: d, hash: teamHash(name, d) });
  }
  cache.set(pathKey(dir), { key, scan });
  return scan;
}

// Состояние сервера команды для агента-получателя:
// ok — передаётся; ask — нужно решение; changed — «да» было, команда изменила сервер; no — отказ пользователя;
// off — import_mcp не передаёт (false, нет в списке) или mcp_off; excluded — exclude: [mcp.<имя>]; layer — есть сервер
// слоя с этим именем; blocked — передать нельзя (why)
export type TeamState = "ok" | "ask" | "changed" | "no" | "off" | "excluded" | "layer" | "blocked";
// layer — передаётся по настройке слоя import_mcp (решение не нужно): имя слоя
export type TeamPick = { server: TeamServer; state: TeamState; why?: string; layer?: string };
export type TeamDecision = { answer: "yes" | "no"; hash: string };

const sameDef = (a: TeamDef, layer: McpServer) => JSON.stringify(canon({ command: a.command, args: a.args ?? [], env: a.env ?? {}, url: a.url, headers: a.headers ?? {} }))
  === JSON.stringify(canon({ command: layer.command, args: layer.args ?? [], env: layer.env ?? {}, url: layer.url, headers: layer.headers ?? {} }));
const SECRETISH = /KEY|TOKEN|SECRET|PASS|AUTH|CREDENTIAL|COOKIE|SESSION/i;

// Команда сервера на этой машине: путь (относительный — от каталога запуска) или имя в PATH; bash на Windows — Git
// for Windows и т. п. (System32\bash.exe — WSL, там свой Linux). null — не найдена
export type Which = (cmd: string, cwd: string) => string | null;

export type PickOpts = {
  os: Os;
  decisions: Record<string, TeamDecision>; // решения пользователя по серверам проекта
  off: Set<string>; // mcp_off машины
  canRun: (name: string) => boolean; // имя и место проекта можно передать команде miksy
  which: Which;
  teamUrl?: (url: string) => string | null; // адрес со ссылками в форме агента (Adapter.teamUrl); нет — не раскрывает
};

// Справка о сервере команды, который агенту не передаётся: сервер, файл команды, причина (без имени агента — sync и
// doctor сворачивают одинаковые справки агентов и проектов в одну строку)
export type TeamNote = { name: string; file: string; why: string };

// Что получит агент из серверов команды проекта. cfg — слои цели (серверы слоёв, import_mcp, exclude). notes — справка
// (сервер не передать, совпадение имени со слоем с другим определением)
export function teamPicks(agent: string, dir: string, scan: TeamScan, cfg: Resolved, o: PickOpts): { picks: TeamPick[]; notes: TeamNote[] } {
  const own = new Set(ADAPTERS[agent]?.teamMcp?.files ?? []);
  const title = (id: string) => ADAPTERS[id]?.title ?? id;
  const me = title(agent);
  const notes: TeamNote[] = [];
  const picks: TeamPick[] = [];
  // Имена из своих командных файлов агента — он видит их сам
  const mine = new Map(scan.servers.filter((s) => own.has(s.file)).map((s) => [s.name, s]));
  const taken = new Map<string, TeamServer>();
  const setting = cfg.importMcp?.item;
  for (const s of scan.servers) {
    if (own.has(s.file)) continue;
    const note = (why: string) => notes.push({ name: s.name, file: s.file, why });
    const self = mine.get(s.name);
    if (self) {
      if (self.hash !== s.hash) note(`у ${me} в ${self.file} свой сервер с этим именем, другой — ${me} берёт свой`);
      continue;
    }
    const first = taken.get(s.name);
    if (first) {
      if (first.hash !== s.hash) note(`сервер с этим именем есть и в ${first.file}, другой — передаётся из ${first.file}`);
      continue;
    }
    taken.set(s.name, s);
    const pick = (state: TeamState, why?: string) => picks.push({ server: s, state, ...(why && { why }) });
    if (setting === false || (Array.isArray(setting) && !setting.includes(s.name))) { pick("off"); continue; }
    if ((cfg.mcpExcludes ?? []).includes(s.name)) { pick("excluded"); continue; }
    const layer = cfg.mcp.find((m) => m.item.name === s.name);
    if (layer) {
      if (s.def && !sameDef(s.def, layer.item)) note(`в слое ${layer.layer} сервер с этим именем, другой — агенты получают сервер слоя`);
      pick("layer");
      continue;
    }
    if (o.off.has(s.name)) { pick("off"); continue; }
    const blocked = s.why ?? whyNot(s, dir, o);
    if (blocked) {
      note(blocked);
      pick("blocked", blocked);
      continue;
    }
    if (setting === "all" || Array.isArray(setting)) { picks.push({ server: s, state: "ok", layer: cfg.importMcp!.layer }); continue; }
    const d = o.decisions[s.name];
    pick(!d ? "ask" : d.hash !== s.hash ? (d.answer === "yes" ? "changed" : "ask") : d.answer === "yes" ? "ok" : "no");
  }
  return { picks, notes };
}

// Почему сервер нельзя передать (null — можно)
function whyNot(s: TeamServer, dir: string, o: PickOpts): string | null {
  const d = s.def!;
  if (!o.canRun(s.name)) return "имя сервера или путь проекта содержит знаки, которые нельзя передать команде miksy одинаково на всех ОС";
  if (d.url !== undefined) {
    // HTTP (круг 12v): заголовок, похожий на секрет, со значением прямо в файле команды — не копируется; заголовок со ссылкой
    // — мост miksy (miksy mcp раскроет и передаст при запуске); ссылка только в адресе — родной формой агента, который её
    // раскрывает (вход через браузер — OAuth агента — работает), остальным — нечем
    const secret = Object.entries(d.headers ?? {}).find(([k, v]) => SECRETISH.test(k) && !hasRef(v));
    if (secret) return `заголовок ${secret[0]} похож на секрет, а значение записано прямо в файле команды — miksy его в конфиг другого агента не копирует`;
    if (!Object.values(d.headers ?? {}).some(hasRef) && hasRef(d.url) && (!o.teamUrl || o.teamUrl(d.url) === null))
      return `в адресе сервера переменная, а заголовка со ссылкой нет — похоже, сервер входит через браузер (OAuth). Этот агент такие переменные в адресе не раскрывает, а мост miksy входить через браузер не умеет. Если у сервера есть вход токеном, команда может передать токен заголовком (например, Authorization: Bearer \${ТОКЕН}) — тогда miksy передаст сервер и сюда`;
    return null;
  }
  const cmd = d.command!;
  if (/\$\{/.test(cmd)) return null; // раскроется при запуске
  const cwd = d.cwd ? (isAbsolute(d.cwd) ? d.cwd : join(dir, d.cwd)) : dir;
  if (!o.which(cmd, cwd)) return o.os === "windows" && /^bash(\.exe)?$/i.test(cmd)
    ? "команды bash (Git for Windows, MSYS2, Cygwin) на этой машине нет — System32\\bash.exe запустил бы скрипт в WSL"
    : `команды ${cmd} на этой машине нет (PATH)`;
  return null;
}

// Как передать HTTP-сервер команды (круг 12v): plain — без ссылок, как есть; native — родной формой агента: ссылка только в
// адресе (агент раскрывает её сам) или заголовки со ссылками, которые агент раскрывает сам (круг 12x, Adapter.teamHeaders:
// без моста — DESIGN §1); bridge — остальное со ссылкой в заголовке: мост miksy (miksy mcp раскрывает ссылки из окружения
// агента при запуске)
export type HttpWay = "plain" | "bridge" | "native";
type HttpForm = Pick<Adapter, "teamUrl" | "teamHeaders">;
export const httpWay = (d: TeamDef, a: HttpForm = {}): HttpWay => {
  if (!Object.values(d.headers ?? {}).some(hasRef)) return hasRef(d.url) ? "native" : "plain";
  return a.teamHeaders?.(d.headers!) && (!hasRef(d.url) || (a.teamUrl?.(d.url!) ?? null) !== null) ? "native" : "bridge";
};

// Сервер слоя для рендера: запуск через miksy (stdio и HTTP мостом), url и заголовки в форме агента или как есть (HTTP).
// a — формы агента (Adapter.teamUrl, teamHeaders) и его id; which — поиск команды (Windows: обёртка .cmd с найденной
// sync-ом командой, круг 12x)
export function teamItem(s: TeamServer, dir: string, a: HttpForm & { id?: string } = {}, which?: Which): McpServer {
  const d = s.def!;
  const way = d.url !== undefined ? httpWay(d, a) : null;
  const form = way === "native" && Object.values(d.headers ?? {}).some(hasRef) ? a.teamHeaders!(d.headers!) : null;
  const headers = form ? form.headers : d.headers;
  const url = d.url === undefined ? undefined : way === "native" && hasRef(d.url) ? a.teamUrl?.(d.url) ?? d.url : d.url;
  const cwd = d.cwd ? (isAbsolute(d.cwd) ? d.cwd : join(dir, d.cwd)) : dir;
  const exe = d.command !== undefined && !hasRef(d.command) && which ? which(d.command, cwd) : null;
  return {
    name: s.name,
    ...(url !== undefined && { url, ...(headers && Object.keys(headers).length && { headers }) }),
    ...(form?.raw && a.id && { agents: { [a.id]: { raw: form.raw } } }),
    team: { source: slash(join(dir, s.file)), reader: s.reader, hash: s.hash, dir: slash(dir), env: teamVars(d), ...(way === "bridge" && { bridge: true as const }),
      def: d, ...(exe && { exe: slash(exe) }) },
  };
}

// Решение о серверах команды проекта по итогам агентов (TeamStatus каждого): серверы, которые его ждут (нет решения,
// команда изменила сервер после «да»), а review (miksy trust <проект>) — и уже решённые пользователем (не слоем).
// agents — кому miksy их передаст после «да»
export function teamPending(statuses: TeamStatus[], review = false): { p: PendingTrust; agents: string[] } | null {
  if (!statuses.length) return null;
  const { dir, rel } = statuses[0]!;
  const servers = new Map<string, { hash: string; line: string; file: string; state: string }>();
  const agents: string[] = [];
  for (const st of statuses) {
    const want = st.picks.filter((p) => p.state === "ask" || p.state === "changed" || (review && !p.layer && (p.state === "ok" || p.state === "no")));
    if (want.length && !agents.includes(st.agent)) agents.push(st.agent);
    for (const p of want) if (!servers.has(p.name)) servers.set(p.name, { hash: p.hash, line: p.line + (p.state === "changed" ? " — команда изменила его после вашего «да»" : p.state === "no" ? " — вы ответили «нет»" : p.state === "ok" ? " — вы ответили «да»" : ""), file: p.file, state: p.state });
  }
  if (!servers.size) return null;
  const names = [...servers.keys()].sort();
  const files = [...new Set(names.map((n) => slash(join(dir, servers.get(n)!.file))))];
  const team = Object.fromEntries(names.map((n) => [n, servers.get(n)!.hash]));
  const p: PendingTrust = {
    dir, rel, agent: "teammcp", fingerprint: teamHash("", { env: team }), lines: names.map((n) => servers.get(n)!.line), files,
    team: { servers: team, to: agents.map((a) => ADAPTERS[a]?.title ?? a) },
    ...([...servers.values()].every((s) => s.state === "no") && { declined: true }),
  };
  return { p, agents };
}

// Какие наборы серверов без решения уже показаны в sync (строка — только когда набор изменился, как подсказка о похожих
// skills): local/state/team-mcp.json, проект → отпечаток набора. Не учёт: удалить можно
const askedPath = (config: string) => join(config, "local", "state", "team-mcp.json");
export function freshTeamAsks(config: string, items: { dir: string; print: string | null }[], save: boolean): Set<string> {
  let seen: Record<string, string> = {};
  try { seen = JSON.parse(readFileSync(askedPath(config), "utf8")) ?? {}; } catch { /* ничего не показано */ }
  const fresh = new Set<string>();
  let changed = false;
  for (const { dir, print } of items) {
    const k = pathKey(dir);
    if (print === null) { if (k in seen) { delete seen[k]; changed = true; } continue; }
    if (seen[k] === print) continue;
    fresh.add(k);
    seen[k] = print;
    changed = true;
  }
  if (save && changed && existsSync(join(config, "local"))) {
    try {
      mkdirSync(join(config, "local", "state"), { recursive: true });
      writeAtomic(askedPath(config), JSON.stringify(seen, null, 2) + "\n");
    } catch { /* не записали — спросим ещё раз */ }
  }
  return fresh;
}

// Серверы команды проекта для doctor (круг 12s): одной строкой на проект — что ждёт решения, что команда изменила после
// «да» (miksy mcp такой не запустит), от чего вы отказались. how — команда решения (miksy trust <путь>)
export function teamSummary(statuses: TeamStatus[], how: string): { wait: string[]; declined: string[] } {
  const wait: string[] = [], declined: string[] = [];
  if (!statuses.length) return { wait, declined };
  const rel = statuses[0]!.rel || statuses[0]!.dir;
  const by = (state: string) => {
    const names = new Map<string, string>(), agents = new Set<string>(), vars = new Map<string, string>();
    for (const st of statuses) for (const p of st.picks) if (p.state === state) { names.set(p.name, p.file); agents.add(ADAPTERS[st.agent]?.title ?? st.agent); if (p.vars) vars.set(p.name, p.vars); }
    // Какие переменные окружения получат серверы и куда уйдут их значения (круг 12v: осознанное «да»)
    const sends = [...vars].sort(([a], [b]) => a.localeCompare(b)).map(([n, v]) => `${n} ${v}`);
    return { names: [...names.keys()].sort(), files: [...new Set(names.values())].sort(), agents: [...agents], sends: sends.length ? `; ${sends.join("; ")}` : "" };
  };
  const changed = by("changed"), ask = by("ask"), no = by("no");
  if (changed.names.length) wait.push(`${rel}: команда изменила ${changed.names.length === 1 ? "сервер" : "серверы"} ${changed.names.join(", ")} (${changed.files.join(", ")}) после вашего «да» — ${changed.agents.join(", ")} не запустят ${changed.names.length === 1 ? "его" : "их"} до нового решения: ${how}${changed.sends}`);
  if (ask.names.length) wait.push(`${rel}: у команды ${ask.names.length === 1 ? "сервер" : "серверы"} ${ask.names.join(", ")} в ${ask.files.join(", ")} — ${ask.agents.join(", ")} ${ask.names.length === 1 ? "его" : "их"} не видят, нужно решение: ${how}${ask.sends}`);
  if (no.names.length) declined.push(`${rel}: ${no.names.join(", ")} (${no.files.join(", ")}) — вы ответили «нет», ${no.agents.join(", ")} ${no.names.length === 1 ? "его" : "их"} не получают`);
  return { wait, declined };
}

// ---- справки «не передаю»: sync — только новые, свёрнуто; doctor — все, строкой на проект ----

// Справка проекта по всем агентам: одна на сервер, файл и причину, агенты — списком
export type ProjectNote = TeamNote & { agents: string[] };
const noteKey = (n: TeamNote) => `${n.name}\u0000${n.file}\u0000${n.why}`;
const noteId = (n: TeamNote) => createHash("sha256").update(noteKey(n)).digest("hex").slice(0, 12);
export function projectNotes(statuses: TeamStatus[]): ProjectNote[] {
  const m = new Map<string, ProjectNote>();
  for (const st of statuses)
    for (const n of st.notes) {
      const e = m.get(noteKey(n)) ?? { ...n, agents: [] };
      const t = ADAPTERS[st.agent]?.title ?? st.agent;
      if (!e.agents.includes(t)) e.agents.push(t);
      m.set(noteKey(n), e);
    }
  return [...m.values()];
}

// Новые справки проектов: которых не было при прошлом показе (local/state/team-mcp-notes.json: проект → отпечатки
// справок). save — запомнить нынешние (не в --dry-run). Справка пропала — забывается: вернётся — снова новая
const notesPath = (config: string) => join(config, "local", "state", "team-mcp-notes.json");
export function freshTeamNotes(config: string, items: { dir: string; rel: string; notes: ProjectNote[] }[], save: boolean): { rel: string; note: ProjectNote }[] {
  let seen: Record<string, string[]> = {};
  try { seen = JSON.parse(readFileSync(notesPath(config), "utf8")) ?? {}; } catch { /* ничего не показано */ }
  const out: { rel: string; note: ProjectNote }[] = [];
  let changed = false;
  for (const { dir, rel, notes } of items) {
    const k = pathKey(dir);
    const old = new Set(seen[k] ?? []);
    for (const n of notes) if (!old.has(noteId(n))) out.push({ rel, note: n });
    const now = notes.map(noteId).sort();
    if (JSON.stringify(now) === JSON.stringify([...old].sort())) continue;
    if (now.length) seen[k] = now; else delete seen[k];
    changed = true;
  }
  if (save && changed && existsSync(join(config, "local"))) {
    try {
      mkdirSync(join(config, "local", "state"), { recursive: true });
      writeAtomic(notesPath(config), JSON.stringify(seen, null, 2) + "\n");
    } catch { /* не записали — покажем ещё раз */ }
  }
  return out;
}

const what = (n: TeamNote) => (n.name ? `${n.name} (${n.file})` : "");
// Сводка sync: одна строка на сервер, файл и причину — агенты и проекты списком
export function teamNotesText(fresh: { rel: string; note: ProjectNote }[]): string[] {
  if (!fresh.length) return [];
  const groups = new Map<string, { note: TeamNote; agents: Set<string>; projects: string[] }>();
  for (const { rel, note } of fresh) {
    const g = groups.get(noteKey(note)) ?? { note, agents: new Set<string>(), projects: [] };
    for (const a of note.agents) g.agents.add(a);
    if (!g.projects.includes(rel)) g.projects.push(rel);
    groups.set(noteKey(note), g);
  }
  const list = (p: string[]) => (p.length === 1 ? `проект ${p[0]}` : `в ${p.length} проектах: ${p.slice(0, 5).join(", ")}${p.length > 5 ? ` и ещё ${p.length - 5}` : ""}`);
  return ["Серверы команды, которые miksy не передаёт другим агентам (новое с прошлого раза; все — miksy doctor, по проекту — miksy explain <проект>):",
    ...[...groups.values()].map((g) => `  ${what(g.note) ? `${what(g.note)}: ` : ""}${g.note.why} — ${[...g.agents].join(", ")}; ${list(g.projects)}`)];
}

// doctor: строка на проект — серверы по причинам
export function teamNotesLine(rel: string, notes: ProjectNote[]): string {
  const by = new Map<string, string[]>();
  for (const n of notes) by.set(n.why, [...(by.get(n.why) ?? []), ...(n.name && !(by.get(n.why) ?? []).includes(what(n)) ? [what(n)] : [])]);
  return `${rel}: ${[...by].map(([why, names]) => (names.length ? `${names.join(", ")} — ${why}` : why)).join("; ")}`;
}
