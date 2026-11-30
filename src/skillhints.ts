// Подсказка о похожих skills (круг 12q): skill слоя доставлен в проект, где у команды есть skills, которые этот агент
// видит, — простое сравнение слов имени и description (без модели). Пары — кандидаты, решает человек (с агентом: skill
// miksy сравнивает описания по смыслу). Строка в конце вывода sync — один раз на пару «skill слоя — проект» и на
// изменение набора кандидатов; что показано — local/state/skill-hints.json (не учёт: удалить можно)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./manifest";

// Служебные слова описаний skills (en/ru) — не говорят, что skill делает
const STOP = new Set((
  "the and for with when use used using user users this that from into your you are any all not can will how what also its " +
  "skill skills asks ask asked mentions mention wants want need needs needed about such via each other only after before " +
  "should must may like more most than then them they their there these those which while where who why work works " +
  "для при или это как что когда чтобы если его она они оно под над без все всё так уже ещё только после перед через " +
  "использовать используй используйте нужно нужен нужна просит пользователь пользователя какой какие также этот эта эти"
).split(" "));

// Слова: буквы и цифры любого алфавита, нижний регистр, без служебных и коротких; грубая основа — первые 5 букв
export function hintWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(w.length > 5 ? w.slice(0, 5) : w);
  }
  return out;
}

// Порог подобран на реальных данных (круг 12q): общих слов — не меньше MIN_SHARED, и их доля в меньшем наборе — не
// меньше MIN_SHARE
export const MIN_SHARED = 4;
export const MIN_SHARE = 0.5;

export type HintSkill = { name: string; description?: string };

// name и description skill слоя из его SKILL.md (каталог или готовые файлы); не прочитать — только имя
export function layerSkill(item: { name: string; dir: string; files?: { rel: string; content: string }[] }): HintSkill {
  try {
    const text = item.files?.find((f) => f.rel === "SKILL.md")?.content ?? readFileSync(join(item.dir, "SKILL.md"), "utf8");
    const m = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
    const y = m ? (Bun.YAML.parse(m[1]) as Record<string, unknown> | null) : null;
    return { name: item.name, ...(typeof y?.description === "string" && { description: y.description }) };
  } catch { return { name: item.name }; }
}
const wordsOf = (s: HintSkill) => hintWords(`${s.name.replace(/[-_]/g, " ")} ${s.description ?? ""}`);

export function similarity(a: HintSkill, b: HintSkill): { shared: number; share: number } {
  const wa = wordsOf(a), wb = wordsOf(b);
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  const min = Math.min(wa.size, wb.size);
  return { shared, share: min ? shared / min : 0 };
}

export const alike = (a: HintSkill, b: HintSkill) => {
  const s = similarity(a, b);
  return s.shared >= MIN_SHARED && s.share >= MIN_SHARE;
};

// Кандидаты для skill слоя среди командных (имена по убыванию сходства); тот же skill под тем же именем — не пара
export function candidates(mine: HintSkill, team: HintSkill[]): string[] {
  return team.filter((t) => t.name !== mine.name && alike(mine, t))
    .map((t) => ({ t, s: similarity(mine, t) })).sort((x, y) => y.s.share - x.s.share || y.s.shared - x.s.shared || x.t.name.localeCompare(y.t.name))
    .map((x) => x.t.name);
}

// Что уже показано: «проект|skill» → отпечаток набора кандидатов
const statePath = (config: string) => join(config, "local", "state", "skill-hints.json");
const print = (names: string[]) => createHash("sha256").update([...names].sort().join("\n")).digest("hex").slice(0, 12);

export type HintPair = { project: string; skill: string; team: string[] };

// Новые пары (не показанные или с другим набором кандидатов); save — запомнить показанное (не в dry-run)
export function newHints(config: string, pairs: HintPair[], save: boolean): HintPair[] {
  let seen: Record<string, string> = {};
  try { seen = JSON.parse(readFileSync(statePath(config), "utf8")) ?? {}; } catch { /* нет файла — ничего не показано */ }
  const fresh = pairs.filter((p) => p.team.length && seen[`${p.project}|${p.skill}`] !== print(p.team));
  if (save && fresh.length && existsSync(join(config, "local"))) {
    for (const p of fresh) seen[`${p.project}|${p.skill}`] = print(p.team);
    try {
      mkdirSync(join(config, "local", "state"), { recursive: true });
      writeAtomic(statePath(config), JSON.stringify(seen, null, 2) + "\n");
    } catch { /* не записать — покажем в следующий раз */ }
  }
  return fresh;
}

// Строка для человека (агент пересказывает её; skill miksy — «Похожие skills у команды»)
export function hintText(pairs: HintPair[]): string {
  const list = pairs.map((p) => `  ${p.project}: ваш ${p.skill} ≈ ${p.team.slice(0, 3).join(", ")}${p.team.length > 3 ? ` и ещё ${p.team.length - 3}` : ""}`);
  return [
    "Похоже, у команды проекта уже есть skills, похожие на ваши (сравнение по словам имени и описания — проверьте по смыслу):",
    ...list,
    "Если skill команды делает то же самое, ваш можно отключить в этом проекте: в слое проекта (layers/tree/<организация>/<проект>/layer.yaml) — exclude: [skill.<имя>], затем miksy sync.",
  ].join("\n");
}
