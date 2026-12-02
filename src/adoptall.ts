// Перенос добавок агентов в конфигурацию (круг 13a): общий список для miksy adopt --all и шага 6 мастера setup.
// Добавка — MCP-сервер или skill, который агент держит в обход слоёв (doctor: «Добавлено агентами»), и skill в домашней
// папке skills агента, положенный не miksy. Уровень — где найдено: глобальное — global, из проекта — слой проекта.
// Перенос MCP запоминает отпечаток исходной записи агента (manifest.adopted): следующий sync этой цели заменяет её
// записью miksy, если её не правили (src/commands.ts: runTarget)
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, Target } from "./adapter";
import type { Ask } from "./ask";
import { adoptMcp, adoptSkill, elsewhereText, fromNative, layerDir } from "./adopt";
import { homePath, shownPath } from "./agentdirs";
import { skillHash } from "./builtin";
import type { Addition } from "./doctor";
import { ADOPTED_DAYS, type Manifest, sha } from "./manifest";
import { canonical, inside, pathKey, quoteArg, slash } from "./paths";
import { ADAPTERS, globalTarget, targetId } from "./registry";
import type { Machine, McpServer } from "./types";

export interface AdoptItem {
  kind: "mcp" | "skill";
  name: string;
  dir?: string; // проект (абсолютный путь); нет — глобально
  rel?: string; // место проекта в дереве
  home?: boolean; // skill из домашней папки skills агента
  agents: string[];
  key: string; // ключ «оставить у агента» мастера setup
  mcps: { agent: string; source: string; def: Record<string, unknown> }[];
  skills: HomeSkill[];
}
// Папка skill-источника. also — из папки, которую агент читает, но куда miksy не пишет (Adapter.homeSkillsAlso: прежнее
// место Codex ~/.codex/skills): после переноса копия там осталась бы второй — её убирает sync (отметка adoptedDirs)
export type HomeSkill = { agent: string; dir: string; name?: string; also?: boolean };

// Уровень по месту: глобальное — global, из проекта — слой проекта
export const levelOf = (it: { dir?: string; rel?: string }) => (it.dir ? it.rel || "workspace" : "global");
export const whereText = (it: AdoptItem) => (it.dir ? `проект ${it.rel || it.dir}` : it.home ? "домашняя папка skills" : "глобально");
export const kindText = (it: AdoptItem) => (it.kind === "mcp" ? "MCP-сервер" : it.home ? "домашний skill" : "skill");
export const adoptCmd = (it: AdoptItem, agent?: string) =>
  `miksy adopt ${it.dir ? `${quoteArg(it.dir)} ` : "--global "}${/^[A-Za-z0-9_.@+-]+$/.test(it.name) ? it.name : quoteArg(it.name)} --to ${quoteArg(levelOf(it), true)}${agent ? ` --agent ${agent}` : ""}`;

// Отпечаток записи агента: тот же разбор (adapter.current) в adopt и в sync даёт тот же отпечаток
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, sorted(x)]))
  : v;
export const entryHash = (def: unknown) => sha(JSON.stringify(sorted(def)));

// Отметка «перенесено adopt»: цель агента, имя, отпечаток исходной записи
export function markAdopted(manifest: Manifest, agent: string, target: Target, name: string, def: unknown) {
  const id = targetId(ADAPTERS[agent], target);
  ((manifest.adopted ??= {})[id] ??= {})[name] = { hash: entryHash(def), at: new Date().toISOString() };
}
// Отметки старше ADOPTED_DAYS (цель так и не синхронизировали: исчезла, агента убрали) — прочь; true — были такие
export function pruneAdopted(manifest: Manifest, now = Date.now()): boolean {
  let gone = false;
  for (const [id, marks] of Object.entries(manifest.adopted ?? {})) {
    for (const [n, m] of Object.entries(marks))
      if (!(now - Date.parse(m.at) < ADOPTED_DAYS * 86400_000)) { delete marks[n]; gone = true; }
    if (!Object.keys(marks).length) delete manifest.adopted![id];
  }
  if (manifest.adopted && !Object.keys(manifest.adopted).length) delete manifest.adopted;
  for (const [k, m] of Object.entries(manifest.adoptedDirs ?? {}))
    if (!(now - Date.parse(m.at) < ADOPTED_DAYS * 86400_000)) { delete manifest.adoptedDirs![k]; gone = true; }
  if (manifest.adoptedDirs && !Object.keys(manifest.adoptedDirs).length) delete manifest.adoptedDirs;
  return gone;
}

// Отметка «папка skill перенесена» (круг 13b): только папка, которую adopt перенёс целиком (без секретов, ссылок и
// служебного — иначе удаление потеряло бы то, чего нет в слое)
export function markAdoptedDir(manifest: Manifest, agent: string, name: string, dir: string) {
  (manifest.adoptedDirs ??= {})[pathKey(dir)] = { agent, name, hash: skillHash(dir), at: new Date().toISOString() };
}

// Перенесённые папки skills агента: та же — в бэкап и прочь, изменённая — справка; skill, которого слой больше не даёт, —
// без действий. Строки — в вывод sync. dry — только сказать. true в changed — отметки сняты (учёт сохранить)
export function sweepAdoptedDirs(manifest: Manifest, agent: string, title: string, layered: Set<string>, home: string, dry: boolean, save: (file: string) => void): { lines: string[]; changed: boolean } {
  const lines: string[] = [];
  let changed = false;
  for (const [key, m] of Object.entries(manifest.adoptedDirs ?? {})) {
    if (m.agent !== agent) continue;
    const shown = shownPath(key, home);
    let same = false;
    try { same = existsSync(key) && skillHash(key) === m.hash; } catch { /* не читается — не трогаем */ }
    if (!existsSync(key) || !layered.has(m.name)) { /* убрали сами или слой больше не даёт — только снять отметку */ }
    else if (!same) lines.push(`skill ${m.name} в ${shown} изменён после переноса adopt — не трогаю; у ${title} две копии: удалите папку сами, если она больше не нужна`);
    else if (dry) lines.push(`skill ${m.name} из ${shown} будет убран — перенесён miksy adopt (бэкап — в local/backups)`);
    else {
      const files: string[] = [];
      const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
      walk(key);
      for (const f of files) save(f);
      rmSync(key, { recursive: true, force: true });
      lines.push(`skill ${m.name} из ${shown} убран — перенесён miksy adopt, бэкап — в local/backups`);
    }
    if (!dry) { delete manifest.adoptedDirs![key]; changed = true; }
  }
  if (manifest.adoptedDirs && !Object.keys(manifest.adoptedDirs).length) delete manifest.adoptedDirs;
  return { lines, changed };
}

// Skills, которые поставил и обновляет установщик наборов skills (npx skills): имена из его lock-файла
// ($XDG_STATE_HOME/skills/.skill-lock.json, иначе ~/.agents/.skill-lock.json; ключи skills). Нет файла — нет имён
export function installerSkills(home: string): Set<string> {
  const files = [...(process.env.XDG_STATE_HOME ? [join(process.env.XDG_STATE_HOME, "skills", ".skill-lock.json")] : []), join(home, ".agents", ".skill-lock.json")];
  for (const f of files) {
    try {
      const d = JSON.parse(readFileSync(f, "utf8")) as { skills?: Record<string, { skillName?: string }> };
      if (d?.skills && typeof d.skills === "object") return new Set(Object.entries(d.skills).flatMap(([k, v]) => [k, ...(typeof v?.skillName === "string" ? [v.skillName] : [])]));
    } catch { /* нет файла или не JSON */ }
  }
  return new Set();
}

// Домашние skills агентов, положенные не miksy: каталог со SKILL.md, не ссылка (ссылки ставят установщики наборов
// skills), не служебный (точка в начале: .system у Codex — его встроенные), не из учёта miksy, не из lock-файла установщика
// наборов skills и не помеченный адаптером как не от пользователя (Adapter.homeSkillForeign)
export function foreignHomeSkills(machine: Machine, adapters: Adapter[], owned: Set<string>): (HomeSkill & { name: string })[] {
  const out: (HomeSkill & { name: string })[] = [];
  const installed = installerSkills(machine.home);
  const home = canonical(machine.home);
  // Имя, которое и так даёт слой домашним настройкам (в том числе встроенный skill miksy), — не добавка: на этом месте
  // своя папка — конфликт первого sync (мастер покажет его и спросит о замене), а не перенос в слой
  let layered = new Set<string>();
  try { layered = new Set(globalTarget(machine).cfg.skills.map((x) => x.item.name)); } catch { /* слои не читаются — скажет doctor */ }
  for (const a of adapters) for (const [rel, also] of [...(a.homeSkillsDir ? [[a.homeSkillsDir, false] as const] : []), ...(a.homeSkillsAlso ?? []).map((d) => [d, true] as const)]) {
    const base = homePath(machine, a.id, rel);
    let entries;
    try { entries = readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".") || !existsSync(join(base, e.name, "SKILL.md"))) continue;
      const dir = slash(join(base, e.name));
      const prefix = `${pathKey(dir)}/`;
      if ([...owned].some((f) => f.startsWith(prefix))) continue;
      // Папка через ссылку вне домашнего каталога (dotfiles): sync туда не пишет — skill уже общий своим способом
      if (!inside(canonical(dir), home)) continue;
      if (installed.has(e.name) || layered.has(e.name) || a.homeSkillForeign?.(e.name, dir, slash(base), machine.home)) continue;
      out.push({ agent: a.id, name: e.name, dir, ...(also && { also: true }) });
    }
  }
  return out;
}

// Общий список: добавки doctor (одна у нескольких агентов — одна строка) и домашние skills; оставленные у агентов — нет
export function collectAdditions(added: Addition[], home: (HomeSkill & { name: string })[], keep: Set<string>): AdoptItem[] {
  const items = new Map<string, AdoptItem>();
  const get = (kind: "mcp" | "skill", name: string, dir?: string, rel?: string, isHome?: boolean) => {
    const key = `${kind}|${dir ?? "global"}|${name}`;
    let it = items.get(key);
    if (!it) items.set(key, (it = { kind, name, ...(dir && { dir, rel: rel ?? "" }), ...(isHome && { home: true }), agents: [], key, mcps: [], skills: [] }));
    return it;
  };
  for (const a of added) {
    const it = get(a.kind, a.name, a.dir, a.rel);
    const agents = a.agent.split("/").filter((x) => x && x !== "—");
    for (const x of agents) if (!it.agents.includes(x)) it.agents.push(x);
    if (a.kind === "mcp" && a.def) it.mcps.push({ agent: a.agent, source: a.source, def: a.def });
    if (a.kind === "skill" && !it.skills.some((s) => pathKey(s.dir) === pathKey(a.source))) it.skills.push({ agent: agents[0] ?? "—", dir: a.source });
  }
  for (const h of home) {
    // Глобальный MCP и домашний skill с одним именем — разные строки (ключ по виду)
    const it = get("skill", h.name, undefined, undefined, true);
    if (!it.agents.includes(h.agent)) it.agents.push(h.agent);
    if (!it.skills.some((s) => pathKey(s.dir) === pathKey(h.dir))) it.skills.push({ agent: h.agent, dir: h.dir, ...(h.also && { also: true }) });
  }
  return [...items.values()].filter((it) => !keep.has(it.key))
    .sort((a, b) => Number(!!a.dir) - Number(!!b.dir) || (a.rel ?? "").localeCompare(b.rel ?? "") || Number(a.kind === "skill") - Number(b.kind === "skill") || a.name.localeCompare(b.name));
}

// Смысл записи агента — определение в форме miksy без особенностей агента (agents.<id>.raw): одна и та же запись у
// Claude, Codex и opencode в разных форматах — одно определение
export function meaning(name: string, m: { agent: string; def: Record<string, unknown> }, machine: Machine, level: string): string {
  try {
    const { agents: _, ...rest } = fromNative(name, m.def, m.agent, machine, level).server;
    return JSON.stringify(sorted(rest));
  } catch { return "?" + JSON.stringify(sorted(m.def)); }
}

// План одной добавки: что попадёт в слой, секреты, предупреждения. pick — чьё определение (агент) при разных
export type AdoptPlan = {
  item: AdoptItem;
  state: "ok" | "differs" | "manual" | "fail";
  notes: string[]; // пометки в списке
  why?: string; // почему не переносится
  file?: string; // файл или каталог в слое
  server?: McpServer; found?: Record<string, string>; src?: { agent: string; def: Record<string, unknown> };
  skillDir?: string;
};

export function planItem(it: AdoptItem, machine: Machine, secrets: Record<string, string>, pick?: string, manifest?: Manifest): AdoptPlan {
  const level = levelOf(it);
  try { layerDir(level); } catch (e) { return { item: it, state: "fail", notes: [], why: (e as Error).message }; }
  if (it.kind === "mcp") {
    const pool = pick ? it.mcps.filter((m) => m.agent === pick) : it.mcps;
    if (!pool.length) return { item: it, state: "fail", notes: [], why: `у ${pick} нет «${it.name}»` };
    if (new Set(pool.map((m) => meaning(it.name, m, machine, level))).size > 1)
      return { item: it, state: "differs", notes: [`у агентов разные определения (${it.mcps.map((m) => m.agent).join(", ")})`] };
    const src = pool[0];
    try {
      const { server, secrets: found, open, elsewhere } = fromNative(it.name, src.def, src.agent, machine, level, secrets);
      const file = adoptMcp(server, found, level, "", undefined, true);
      // Таблица в домашнем конфиге, которую адаптер берёт под учёт сам (Codex): проверка до записи
      if (!it.dir && manifest) for (const m of pool.filter((x) => ADAPTERS[x.agent]?.adoptGlobal)) ADAPTERS[m.agent].adoptGlobal!(manifest, machine, it.name, m.def, true);
      const notes: string[] = [];
      if (Object.keys(found).length) notes.push(`секреты → local/secrets.env (в слое — ссылки): ${Object.keys(found).join(", ")}`);
      if (open.length) notes.push(`ВНИМАНИЕ: похоже на секрет, но не распознано — останется в слое открытым текстом: ${open.join(", ")}`);
      notes.push(...elsewhereText(elsewhere).map((l) => l.trim()));
      return { item: it, state: "ok", notes, file, server, found, src };
    } catch (e) { return { item: it, state: "fail", notes: [], why: (e as Error).message }; }
  }
  const pool = pick ? it.skills.filter((s) => s.agent === pick || pathKey(s.dir) === pathKey(pick)) : it.skills;
  if (!pool.length) return { item: it, state: "fail", notes: [], why: `у ${pick} нет «${it.name}»` };
  if (new Set(pool.map((s) => { try { return skillHash(s.dir); } catch { return s.dir; } })).size > 1)
    return { item: it, state: "differs", notes: [`копии разные (${pool.map((s) => s.dir).join(", ")})`] };
  const dir = pool[0].dir;
  try {
    const p = adoptSkill(dir, it.name, level, undefined, true);
    const notes: string[] = [];
    if (p.skipped.length) notes.push(`ссылки не переносятся: ${p.skipped.join(", ")}`);
    if (p.junk.length) notes.push(`служебное не переносится: ${p.junk.join(", ")}`);
    if (p.naked.length) notes.push(`ВНИМАНИЕ: похоже на секреты открытым текстом — попадут в слой и git конфигурации: ${p.naked.join("; ")}`);
    // Файлы-секреты в слой не идут: другие агенты получили бы skill без них — только вручную (docs/layers.md#секреты-в-skills)
    // Одно имя в двух домашних папках одного агента (Codex: ~/.agents/skills и ~/.codex/skills) — агент показывает обе
    for (const a of new Set(it.skills.map((s) => s.agent))) {
      const two = it.skills.filter((s) => s.agent === a);
      if (two.length > 1) notes.push(`у ${a} две копии (${two.map((s) => s.dir).join(", ")}) — он показывает обе`);
    }
    // Копию в папке, куда miksy не пишет, следующий sync уберёт (бэкап) — иначе у агента останется вторая
    const h = (() => { try { return skillHash(dir); } catch { return ""; } })();
    for (const s of it.skills.filter((x) => x.also && !p.secret.length && !p.skipped.length && !p.junk.length && (() => { try { return skillHash(x.dir) === h; } catch { return false; } })()))
      notes.push(`копию в ${s.dir} следующий sync уберёт (бэкап будет) — иначе у ${s.agent} две копии`);
    if (p.secret.length) return { item: it, state: "manual", notes, why: `в папке файлы, похожие на секреты (${p.secret.join(", ")}): другие агенты получили бы skill без них — перенесите вручную (docs/layers.md#секреты-в-skills)`, skillDir: dir };
    return { item: it, state: "ok", notes, file: p.dir, skillDir: dir };
  } catch (e) { return { item: it, state: "fail", notes: [], why: (e as Error).message }; }
}

// Строки общего списка; interactive — есть ли кому ответить на «чьё взять»
export function listLines(plans: AdoptPlan[], interactive: boolean): string[] {
  const out: string[] = [];
  for (const p of plans) {
    const it = p.item;
    const head = `• ${kindText(it)} ${it.name} — ${it.agents.join(", ") || "—"}; ${whereText(it)} → ${levelOf(it)}`;
    out.push(p.state === "ok" ? head
      : p.state === "differs" ? `${head}: ${p.notes[0]} — ${interactive ? "спрошу, чьё взять" : `не переношу; выберите сами: ${adoptCmd(it, "<агент>")}`}`
      : `${head}: не переношу — ${p.why}${p.state === "manual" ? `; команда: ${adoptCmd(it)}` : ""}`);
    for (const n of p.state === "differs" ? [] : p.notes) out.push(`    ${n}`);
  }
  return out;
}

// Записать одну добавку (план state ok): слой, секреты, отметки «перенесено» для агентов с тем же определением,
// Codex — таблица под учёт (adoptGlobal). Возвращает файл слоя
export function writeItem(p: AdoptPlan, machine: Machine, manifest: Manifest): string {
  const it = p.item;
  const level = levelOf(it);
  if (it.kind === "skill") {
    const r = adoptSkill(p.skillDir!, it.name, level);
    // Копии в папках, куда miksy не пишет, — те же, что перенесённая: следующий sync уберёт их (круг 13b)
    const h = skillHash(p.skillDir!);
    if (!r.secret.length && !r.skipped.length && !r.junk.length)
      for (const s of it.skills.filter((x) => x.also)) { try { if (skillHash(s.dir) === h) markAdoptedDir(manifest, s.agent, it.name, s.dir); } catch { /* не читается */ } }
    return r.dir;
  }
  const comment = `Поднято из ${p.src!.agent} (${it.mcps.find((m) => m.agent === p.src!.agent)?.source ?? "?"}) командой miksy adopt`;
  const file = adoptMcp(p.server!, p.found!, level, comment);
  const target: Target = it.dir ? { scope: "project", dir: it.dir, rel: it.rel ?? "" } : { scope: "global" };
  const mine = meaning(it.name, p.src!, machine, level);
  const same = it.mcps.filter((m) => meaning(it.name, m, machine, level) === mine);
  for (const m of same) {
    const a = ADAPTERS[m.agent];
    if (!a) continue;
    // Ручной сервер в домашнем конфиге, который адаптер берёт под учёт сам (Codex: таблица TOML) — без отметки
    if (!it.dir && a.adoptGlobal) a.adoptGlobal(manifest, machine, it.name, m.def);
    else markAdopted(manifest, m.agent, target, it.name, m.def);
  }
  return file;
}

// Планы всех добавок: секреты, найденные в одних, учитываются при именах в следующих (одно значение — одна ссылка)
export function planAll(items: AdoptItem[], machine: Machine, secrets: Record<string, string>, manifest?: Manifest): AdoptPlan[] {
  const acc = { ...secrets };
  return items.map((it) => {
    const p = planItem(it, machine, acc, undefined, manifest);
    if (p.found) Object.assign(acc, p.found);
    return p;
  });
}

export type AdoptDone = { written: { plan: AdoptPlan; file: string }[]; skipped: { plan: AdoptPlan; why: string; cmd: string }[]; failed: number };

// Перенести всё, что можно: ok — сразу; разные определения — с терминалом вопрос «чьё взять», без — пропуск с командой;
// manual и fail — пропуск. Отметки «перенесено» — в manifest (сохраняет вызывающий)
export function runAdoptAll(plans: AdoptPlan[], machine: Machine, manifest: Manifest, secrets: Record<string, string>, ask: Ask | null, log: (s: string) => void): AdoptDone {
  const done: AdoptDone = { written: [], skipped: [], failed: 0 };
  const acc = { ...secrets };
  for (let p of plans) {
    const it = p.item;
    if (p.state === "differs" && ask) {
      // MCP — по агенту; skill — по папке (у одного агента бывает две копии: Codex)
      const options = it.kind === "mcp"
        ? [...new Set(it.mcps.map((m) => m.agent))].map((a) => ({ key: a, label: `${a} (${it.mcps.find((m) => m.agent === a)?.source})` }))
        : it.skills.map((s, i) => ({ key: String(i + 1), label: `${s.agent} (${s.dir})` }));
      const who = ask.choose(`${kindText(it)} ${it.name} (${whereText(it)}): у агентов разные определения. Чьё взять?`, [...options, { key: "0", label: "пропустить" }]);
      if (!who || who === "0") { done.skipped.push({ plan: p, why: "пропущено", cmd: adoptCmd(it, "<агент>") }); continue; }
      p = planItem(it, machine, acc, it.kind === "mcp" ? who : it.skills[Number(who) - 1]?.dir, manifest);
      for (const n of p.notes) log(`    ${n}`);
    }
    if (p.state !== "ok") {
      done.skipped.push({ plan: p, why: p.state === "differs" ? p.notes[0] : p.why ?? "", cmd: adoptCmd(it, p.state === "differs" ? "<агент>" : undefined) });
      continue;
    }
    try {
      done.written.push({ plan: p, file: writeItem(p, machine, manifest) });
      if (p.found) Object.assign(acc, p.found);
    } catch (e) {
      done.failed++;
      done.skipped.push({ plan: p, why: `ошибка: ${(e as Error).message}`, cmd: adoptCmd(it) });
    }
  }
  return done;
}

// Итог переноса: что записано, что нет (с командами), что дальше
export function summaryLines(done: AdoptDone, hints: boolean): string[] {
  const out: string[] = [];
  for (const w of done.written) out.push(`✓ ${kindText(w.plan.item)} ${w.plan.item.name} → ${w.file}`);
  if (done.skipped.length) {
    out.push(`Не перенесено (${done.skipped.length}):`);
    for (const s of done.skipped) out.push(`  ${kindText(s.plan.item)} ${s.plan.item.name} (${whereText(s.plan.item)}): ${s.why}\n    ${s.cmd}`);
  }
  if (done.written.some((w) => w.plan.found && Object.keys(w.plan.found).length))
    out.push("  секреты — в local/secrets.env этой машины; на другой машине их нужно добавить в её local/secrets.env");
  if (hints && done.written.length) {
    const global = done.written.some((w) => !w.plan.item.dir);
    out.push("", `Дальше: miksy sync --all${global ? " и miksy sync --global" : ""} — исходные записи агентов sync заменит записями miksy (бэкап будет)`);
  }
  if (done.written.length) out.push(`Поднять выше (всей организации, всем проектам): miksy move <имя> --to <уровень>`);
  return out;
}
