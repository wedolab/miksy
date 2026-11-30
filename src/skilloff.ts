// miksy skill off <имя> [<путь>] и miksy skill on <имя> [<путь>] (круг 12r): отключить skill в проекте — строка
// exclude: [skill.<имя>] в layer.yaml слоя проекта (layers/tree/<место>); включить — убрать её. Слоя проекта нет —
// файл создаётся с одной этой строкой; после включения в нём ничего не осталось — удаляется (и пустые папки слоя).
// Правка строками: остальное в файле не меняется, проверка разбором (как у miksy target)
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { configRoot, parseYaml } from "./load";
import { restOf, rewriteList } from "./machinefile";
import { slash } from "./paths";
import { layerPath, type MarkPlan } from "./target";
import { safeName, type TeamSkill } from "./teamskills";
import type { Layer, Resolved } from "./types";

export type SkillSwitch = MarkPlan & { lines: string[]; error?: string };

// rel — место проекта в дереве слоёв; cfg — слои проекта (exclude уже применён); layers — слои дерева проекта сверху
// вниз; team — командные skills репо (импорт); titles — названия агентов по id
export function skillSwitch(name: string, off: boolean, rel: string, cfg: Resolved, layers: Layer[], team: TeamSkill[], titles: (id: string) => string): SkillSwitch {
  const dir = layerPath(rel);
  const file = join(dir, "layer.yaml");
  const shown = slash(relative(configRoot(), file));
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  const parse = (t: string) => {
    try { return (parseYaml(t) ?? {}) as Record<string, unknown>; }
    catch (e) { throw new Error(`${shown}: YAML не разбирается — исправьте файл (${(e as Error).message})`); }
  };
  const doc = before === null ? {} : parse(before);
  if (typeof doc !== "object" || Array.isArray(doc)) throw new Error(`${shown}: не словарь ключей`);
  const list = Array.isArray(doc.exclude) ? (doc.exclude as unknown[]).map(String) : [];
  const own = (l: Layer) => l.name.toLowerCase() === rel.toLowerCase();
  const same = { file, before, after: before };
  // Командный skill: имя в репо или имя копии (a-z, 0-9, «-»), под которым его получают агенты
  const teamHit = team.find((s) => s.name === name || safeName(s.name) === name);
  const key = `skill.${teamHit && !cfg.skills.some((s) => s.item.name === name) ? teamHit.name : name}`;

  if (off) {
    if (list.includes(key)) return { ...same, lines: [`skill ${name} уже отключён в проекте ${rel} (${shown}: exclude ${key}) — ничего не изменилось`] };
    const layer = cfg.skills.find((s) => s.item.name === name);
    if (layer && layers.some((l) => own(l) && l.name === layer.layer))
      return { ...same, lines: [], error: `skill ${name} лежит в слое самого проекта (${slash(relative(configRoot(), join(dir, "skills", name)))}) — exclude того же слоя его не убирает; не нужен — удалите или переименуйте его папку в слое` };
    if (!layer && !teamHit) {
      const mine = cfg.skills.map((s) => s.item.name);
      return { ...same, lines: [], error: `skill ${name} проекту ${rel} не приходит. Из слоёв: ${mine.join(", ") || "—"}; от команды (репо): ${team.map((s) => s.name).join(", ") || "—"}` };
    }
  } else if (!list.includes(key)) {
    const where = layers.filter((l) => l.exclude.includes(key) || l.exclude.includes(`skill.${name}`)).map((l) => l.name);
    if (where.length) return { ...same, lines: [], error: `skill ${name} отключён не в проекте, а слоем ${where.join(", ")} (exclude ${key} в его layer.yaml) — включить можно только там` };
    return { ...same, lines: [`skill ${name} в проекте ${rel} не отключён — ничего не изменилось`] };
  }

  const items = off ? [...list, key] : list.filter((x) => x !== key);
  let after: string | null;
  try { after = rewriteList(before ?? "", "exclude", items); }
  catch { throw new Error(`${shown}: exclude не изменить строками — ${off ? `допишите ${key} в exclude` : `уберите ${key} из exclude`} вручную`); }
  if (!after.trim()) after = null;
  const next = after === null ? {} : parse(after);
  if (restOf(next, "exclude") !== restOf(doc, "exclude") || JSON.stringify(next.exclude ?? []) !== JSON.stringify(items))
    throw new Error(`${shown}: exclude не изменить строками — ${off ? `допишите ${key} в exclude` : `уберите ${key} из exclude`} вручную`);

  const lines = [`skill ${name} — ${off ? "отключить" : "включить"} в проекте ${rel}: ${shown}: ${
    before === null ? `создать с exclude: [${key}]` : after === null ? "удалить (в нём ничего не останется)" : off ? `exclude + ${key}` : `exclude − ${key}`}`];
  // Агенты, которые находят командный skill в папке команды сами: exclude не уберёт его у них (это файл репо)
  if (off && teamHit && teamHit.seenBy.length)
    lines.push(`справка: ${teamHit.seenBy.map(titles).join(", ")} находят этот skill в папке команды (${teamHit.source.path}) сами — у них он останется; miksy перестанет класть копию остальным`);
  return { file, before, after, lines };
}
