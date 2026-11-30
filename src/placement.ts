// Размещение skills от miksy в проекте (круг 12r): агенту не нужна своя копия skill, если та же копия от miksy уже лежит в
// папке, которую он читает сам (другой агент кладёт туда свою, или она осталась от другого агента или другой машины).
// Кто что читает — адаптеры (skillDirs, skillsDeep); ссылка команды раскрывается (src/teamlink.ts). Решение — одно на
// проект и skill, по всем агентам запуска сразу: порядок агентов в sync не важен
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { Adapter, RenderResult } from "./adapter";
import { ADAPTERS } from "./agents";
import { configRoot } from "./load";
import { type Manifest, sha, type TargetState } from "./manifest";
import { fold, inside, pathKey, slash } from "./paths";
import { teamLinkOn } from "./teamlink";

// Где лежит копия skill и кто её положил: run — агент этого запуска, ledger — агент не из запуска (по учёту машины, файл
// не менялся), disk — такая же копия вне учёта этой машины (другая машина в общей папке, вручную)
export type Seen = { at: string; by?: string; kind: "run" | "ledger" | "disk" };
// Копия агента запуска: dir — каталог skill от проекта, как пишет адаптер; real — настоящий (через ссылку команды)
export type Copy = { agent: string; skill: string; dir: string; real: string; existing: boolean };
export type Placement = {
  skip: Map<string, Map<string, Seen>>; // агент → skill → какую копию он видит вместо своей
  copies: Map<string, Copy>; // «агент|skill» → его копия
};
export type PlacementRun = { adapter: Adapter; result: RenderResult; skills: string[]; prev?: TargetState };

// Файлы под каталогом («/<путь>» от него); ссылки не раскрываются
export function filesUnder(dir: string, rel: string): string[] {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((e) => e.isDirectory() ? filesUnder(join(dir, e.name), `${rel}/${e.name}`) : e.isFile() ? [`${rel}/${e.name}`] : []);
}

export const emptyPlacement = (): Placement => ({ skip: new Map(), copies: new Map() });

// Текст файла skill без разницы переводов строк и без строки name в SKILL.md: копия импорта отличается от командной
// только name (то же сравнение — у ссылки команды, src/apply.ts)
export function skillText(rel: string, text: string): string {
  const t = text.replace(/\r\n/g, "\n");
  return /(^|\/)SKILL\.md$/i.test(rel) ? t.replace(/^(---\n[\s\S]*?)^name:.*\n/m, "$1") : t;
}

const SKILL_MD = /^(.+)\/([^/]+)\/SKILL\.md$/;
const order = (id: string) => Object.keys(ADAPTERS).indexOf(id);

export function planPlacement(dir: string, runs: PlacementRun[], manifest: Manifest): Placement {
  const out = emptyPlacement();
  const localRoot = join(configRoot(), "local");
  const nested = (p: string): string | null => {
    if (!inside(p, dir) || inside(p, localRoot)) return null;
    for (let d = dirname(p); inside(d, dir) && !inside(dir, d); d = dirname(d)) if (existsSync(join(d, ".git"))) return slash(d);
    return null;
  };
  // Каталог от проекта → настоящий (через ссылку команды); ссылка, по которой ничего не видно и не пишется
  // (заглушка, битая, наружу, в другое репо), — null
  const memo = new Map<string, string | null>();
  const real = (rel: string): string | null => {
    if (!memo.has(rel)) {
      let v: string | null = rel;
      try {
        const link = teamLinkOn(dir, join(dir, rel, "SKILL.md"), nested);
        if (link) v = link.real ? `${link.shown}${rel.slice(link.rel.length)}` : null;
      } catch { v = null; }
      memo.set(rel, v);
    }
    return memo.get(rel)!;
  };
  // Где агент ищет skills: каталоги (первый уровень) и каталоги поиска вглубь — настоящие пути
  const reads = new Map<string, { dirs: string[]; deep: string[] }>();
  const readsOf = (a: Adapter) => {
    if (!reads.has(a.id)) {
      const r = (list?: string[]) => (list ?? []).flatMap((d) => { const x = real(d); return x === null ? [] : [x]; });
      reads.set(a.id, { dirs: r(a.skillDirs), deep: r(a.skillsDeep) });
    }
    return reads.get(a.id)!;
  };
  const sees = (agent: string, at: string) => {
    const a = ADAPTERS[agent];
    if (!a) return false;
    const r = readsOf(a);
    return r.dirs.includes(at.slice(0, at.lastIndexOf("/"))) || r.deep.some((d) => at.startsWith(d + "/"));
  };

  // Копии агентов запуска (по рендеру): каталог с SKILL.md, имя — skill цели агента
  const copies: (Copy & { files: Map<string, string> })[] = [];
  for (const { adapter, result, skills, prev } of runs) {
    for (const f of result.files) {
      if (f.base !== "project" || f.mode !== "own") continue;
      const m = f.path.match(SKILL_MD);
      if (!m || !skills.includes(m[2])) continue;
      const skillDir = `${m[1]}/${m[2]}`;
      const r = real(skillDir);
      // Через ссылку команды не пишется (заглушка, наружу — справка 12q; копия импорта) — копии нет
      if (r === null || (f.team && r !== skillDir)) continue;
      const files = new Map(result.files.filter((x) => x.base === "project" && x.mode === "own" && x.path.startsWith(skillDir + "/"))
        .map((x) => [x.path.slice(skillDir.length + 1), skillText(x.path, (x as { content: string }).content)] as const));
      const done = new Set(Object.keys(prev?.files ?? {}).map((p) => fold(pathKey(p))));
      const existing = [join(dir, skillDir, "SKILL.md"), join(dir, r, "SKILL.md")].some((p) => done.has(fold(pathKey(p))));
      copies.push({ agent: adapter.id, skill: m[2], dir: skillDir, real: r, existing, files });
    }
  }
  if (!copies.length) return out;
  for (const c of copies) out.copies.set(`${c.agent}|${c.skill}`, { agent: c.agent, skill: c.skill, dir: c.dir, real: c.real, existing: c.existing });
  const names = new Set(copies.map((c) => c.skill));
  const runIds = new Set(runs.map((r) => r.adapter.id));

  // Копии агентов не из запуска — по учёту этой машины (файл не менялся)
  const fixed = new Map<string, Seen[]>();
  const add = (skill: string, s: Seen) => {
    const list = fixed.get(skill) ?? [];
    if (!list.some((x) => x.at === s.at)) fixed.set(skill, [...list, s]);
  };
  const owned = new Set<string>();
  for (const [id, st] of Object.entries(manifest.targets)) {
    for (const p of Object.keys(st.files)) owned.add(fold(pathKey(p)));
    const split = id.indexOf("|");
    const agent = id.slice(0, split);
    if (runIds.has(agent) || fold(pathKey(id.slice(split + 1))) !== fold(pathKey(dir))) continue;
    for (const [p, hash] of Object.entries(st.files)) {
      if (!inside(p, dir)) continue;
      const m = slash(relative(dir, p)).match(SKILL_MD);
      if (!m || !names.has(m[2])) continue;
      try { if (sha(readFileSync(p, "utf8")) !== hash) continue; } catch { continue; }
      const r = real(`${m[1]}/${m[2]}`);
      if (r !== null) add(m[2], { at: r, by: agent, kind: "ledger" });
    }
  }
  // Такая же копия вне учёта этой машины в папке, которую читает агент запуска: первый уровень, все файлы совпадают. Место,
  // куда пишет свою копию агент запуска, — не чужая копия (файл miksy без учёта: «забыть», диск вернулся — его возьмёт sync)
  const places = new Set(copies.map((c) => c.real));
  for (const c of copies) {
    for (const d of readsOf(ADAPTERS[c.agent]).dirs) {
      const at = `${d}/${c.skill}`;
      const abs = join(dir, at);
      if (places.has(at) || !existsSync(join(abs, "SKILL.md"))) continue;
      let theirs: string[];
      try { theirs = filesUnder(abs, ""); } catch { continue; }
      if (theirs.some((r) => owned.has(fold(pathKey(abs + r))))) continue;
      if (theirs.length !== c.files.size || !theirs.every((r) => {
        const rel = r.replace(/^\//, "");
        try { return c.files.get(rel) === skillText(rel, readFileSync(abs + r, "utf8")); } catch { return false; }
      })) continue;
      add(c.skill, { at, kind: "disk" });
    }
  }

  // Решение по каждому skill. Убирается своя копия агента, который видит другую оставленную, если все агенты без своей
  // копии по-прежнему что-то видят. Порядок попыток — сначала новые копии (уже записанные остаются: смена набора агентов
  // не гоняет копии между папками), затем те, что видно меньшему числу агентов, затем — по списку адаптеров с конца
  for (const skill of names) {
    const kept = copies.filter((c) => c.skill === skill);
    const fix = fixed.get(skill) ?? [];
    const viewers = (c: Copy) => kept.filter((x) => x.agent !== c.agent && sees(x.agent, c.real)).length;
    const tries = [...kept].sort((a, b) => Number(a.existing) - Number(b.existing) || viewers(a) - viewers(b) || order(b.agent) - order(a.agent));
    const removed = new Map<string, Seen>();
    const pool = (except?: Copy): Seen[] => [...kept.filter((x) => x !== except).map((x) => ({ at: x.real, by: x.agent, kind: "run" as const })), ...fix];
    const seenBy = (agent: string, list: Seen[]) => list.find((s) => s.by !== agent && sees(agent, s.at));
    let changed = true;
    while (changed) {
      changed = false;
      for (const c of tries) {
        if (!kept.includes(c)) continue;
        const rest = pool(c);
        const s = seenBy(c.agent, rest);
        if (!s || ![...removed.keys()].every((a) => seenBy(a, rest))) continue;
        kept.splice(kept.indexOf(c), 1);
        removed.set(c.agent, s);
        for (const a of removed.keys()) removed.set(a, seenBy(a, rest)!);
        changed = true;
      }
    }
    for (const [agent, s] of removed) {
      if (!out.skip.has(agent)) out.skip.set(agent, new Map());
      out.skip.get(agent)!.set(skill, s);
    }
  }
  return out;
}

const title = (id?: string) => (id ? ADAPTERS[id]?.title ?? id : "");

// Рендер агента по плану: файлы skills, которые он уже видит в чужой копии, убираются; справка — когда при этом уходит
// его прежняя копия (sync её удалит) или когда копии, которую он видел раньше, больше нет и он снова получает свою.
// Что агент видит вместо своей копии — в учёт цели (TargetState.skillsSeen), для справки следующего sync
export function applyPlacement(result: RenderResult, agent: string, dir: string, p: Placement, prev?: TargetState): Record<string, string> {
  const skip = p.skip.get(agent) ?? new Map<string, Seen>();
  const who = title(agent);
  const done = new Set(Object.keys(prev?.files ?? {}).map((x) => fold(pathKey(x))));
  const note = (s: string) => { const n = (result.notes ??= []); if (!n.includes(s)) n.push(s); };
  for (const [skill, s] of skip) {
    const own = p.copies.get(`${agent}|${skill}`);
    if (!own) continue;
    result.files = result.files.filter((f) => !(f.base === "project" && f.path.startsWith(own.dir + "/")));
    const had = [own.dir, own.real].some((d) => [...done].some((x) => x.startsWith(fold(pathKey(join(dir, d))) + "/")));
    if (!had) continue;
    const whose = s.kind === "run" ? `её кладёт ${title(s.by)}` : s.kind === "ledger" ? `её положил ${title(s.by)}` : "такая же, записана не с этой машины или вручную";
    note(`skill ${skill}: ${who} видит копию в ${s.at} (${whose}) — свою копию из ${own.dir} убираю`);
  }
  for (const [skill, at] of Object.entries(prev?.skillsSeen ?? {})) {
    if (skip.has(skill)) continue;
    const own = p.copies.get(`${agent}|${skill}`);
    if (own) note(`skill ${skill}: копии в ${at}, которую ${who} видел вместо своей, больше нет или она изменилась — кладу свою в ${own.dir}`);
  }
  return Object.fromEntries([...skip].map(([skill, s]) => [skill, s.at]));
}
