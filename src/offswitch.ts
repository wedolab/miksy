// miksy skill|mcp off <имя> <путь> и on (круги 12r, 12u): отключить skill или MCP-сервер в проекте — строка
// exclude: [<вид>.<имя>] в layer.yaml слоя проекта (layers/tree/<место>); включить — убрать её. Слоя проекта нет — файл
// создаётся с одной этой строкой; после включения в нём ничего не осталось — удаляется (и пустые папки слоя).
// Правка строками: остальное в файле не меняется, проверка разбором (как у miksy target). Без пути — на этой машине
// (local/machine.yaml: skill_off, mcp_off) — в src/commands.ts
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { configRoot, parseYaml } from "./load";
import { restOf, rewriteList } from "./machinefile";
import { slash } from "./paths";
import { layerPath, type MarkPlan } from "./target";
import type { Layer } from "./types";

export type OffKind = "skill" | "mcp";
export type OffSwitch = MarkPlan & { lines: string[]; error?: string };
// Что проекту приходит: из слоёв (имя и слой) и от команды (key — имя в exclude, если не то же; seen — справка при
// отключении: кто видит его сам и у кого он останется)
export type OffItems = { layer: { name: string; layer: string }[]; team: { name: string; key?: string; seen?: string }[] };

const noun = (kind: OffKind) => (kind === "skill" ? "skill" : "сервер");
const where = (kind: OffKind) => (kind === "skill" ? "skills" : "mcp");
const offWord = (kind: OffKind) => (kind === "skill" ? "отключён" : "выключен");

// rel — место проекта в дереве слоёв; items — что проекту приходит (после exclude); layers — слои дерева проекта
// сверху вниз
export function projectSwitch(kind: OffKind, name: string, off: boolean, rel: string, items: OffItems, layers: Layer[]): OffSwitch {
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
  const layer = items.layer.find((s) => s.name === name);
  const teamHit = items.team.find((s) => s.name === name || s.key === name);
  const key = `${kind}.${teamHit && !layer ? teamHit.key ?? teamHit.name : name}`;
  const N = `${noun(kind)} ${name}`;

  if (off) {
    if (list.includes(key)) return { ...same, lines: [`${N} уже ${offWord(kind)} в проекте ${rel} (${shown}: exclude ${key}) — ничего не изменилось`] };
    if (layer && layers.some((l) => own(l) && l.name === layer.layer))
      return { ...same, lines: [], error: `${N} лежит в слое самого проекта (${slash(relative(configRoot(), join(dir, where(kind), kind === "skill" ? name : `${name}.yaml`)))}) — exclude того же слоя его не убирает; не нужен — удалите или переименуйте его ${kind === "skill" ? "папку" : "файл"} в слое` };
    if (!layer && !teamHit)
      return { ...same, lines: [], error: `${N} проекту ${rel} не приходит. Из слоёв: ${items.layer.map((s) => s.name).join(", ") || "—"}; от команды (репо): ${items.team.map((s) => s.name).join(", ") || "—"}` };
  } else if (!list.includes(key)) {
    const by = layers.filter((l) => l.exclude.includes(key) || l.exclude.includes(`${kind}.${name}`)).map((l) => l.name);
    if (by.length) return { ...same, lines: [], error: `${N} ${offWord(kind)} не в проекте, а слоем ${by.join(", ")} (exclude ${key} в его layer.yaml) — включить можно только там` };
    return { ...same, lines: [`${N} в проекте ${rel} не ${offWord(kind)} — ничего не изменилось`] };
  }

  const next = off ? [...list, key] : list.filter((x) => x !== key);
  let after: string | null;
  try { after = rewriteList(before ?? "", "exclude", next); }
  catch { throw new Error(`${shown}: exclude не изменить строками — ${off ? `допишите ${key} в exclude` : `уберите ${key} из exclude`} вручную`); }
  if (!after.trim()) after = null;
  const parsed = after === null ? {} : parse(after);
  if (restOf(parsed, "exclude") !== restOf(doc, "exclude") || JSON.stringify(parsed.exclude ?? []) !== JSON.stringify(next))
    throw new Error(`${shown}: exclude не изменить строками — ${off ? `допишите ${key} в exclude` : `уберите ${key} из exclude`} вручную`);

  const lines = [`${N} — ${off ? (kind === "skill" ? "отключить" : "выключить") : "включить"} в проекте ${rel}: ${shown}: ${
    before === null ? `создать с exclude: [${key}]` : after === null ? "удалить (в нём ничего не останется)" : off ? `exclude + ${key}` : `exclude − ${key}`}`];
  // Агенты, которые находят командный skill или читают файл серверов команды сами: exclude не уберёт его у них
  if (off && teamHit?.seen) lines.push(`справка: ${teamHit.seen}`);
  return { file, before, after, lines };
}
