// Записи пользователя в файлах агента (круг 12t): файл настроек агента, который сделал пользователь (не miksy и не в
// git), — не конфликт, а слияние по имени. Здесь — общее для слияния JSON и TOML (src/apply.ts): совпадение записи
// пользователя с записью miksy по смыслу, повтор сервера miksy под другим именем, команды замены и удаления
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Target, TeamDef, UserEntry } from "./adapter";
import { ADAPTERS } from "./agents";
import { sameValue } from "./jsonc";
import { writeAtomic } from "./manifest";
import { pathKey, quoteArg } from "./paths";

// Определение без пустых частей и порядка ключей — для сравнения по смыслу
const norm = (d: TeamDef): TeamDef => ({
  ...(d.command !== undefined && { command: d.command }), ...(d.args?.length && { args: d.args }),
  ...(d.env && Object.keys(d.env).length && { env: d.env }), ...(d.url !== undefined && { url: d.url }),
  ...(d.headers && Object.keys(d.headers).length && { headers: d.headers }), ...(d.cwd && { cwd: d.cwd }),
  ...(d.pass?.length && { pass: [...d.pass].sort() }),
});

// Запись в форме агента → общая форма (адаптер: entryDef); не разобрать — null
export const entryOf = (agent: string, entry: unknown): TeamDef | null => ADAPTERS[agent]?.entryDef?.(entry) ?? null;

// Записи совпадают по смыслу: одинаковы как есть или после разбора адаптером (порядок ключей, пустые args, форма записи)
export function sameEntry(agent: string, a: unknown, b: unknown): boolean {
  if (sameValue(a, b)) return true;
  const x = entryOf(agent, a), y = entryOf(agent, b);
  return !!x && !!y && sameValue(norm(x), norm(y));
}

// Поля записи пользователя, которых нет у записи miksy (круг 12t): при переписывании формой miksy они пропали бы
// (Codex startup_timeout_sec, enabled_tools и т. п.) — тогда запись не берётся под учёт, а остаётся его (п. 2)
export const lostKeys = (user: unknown, ours: unknown): string[] =>
  user && typeof user === "object" && !Array.isArray(user) ? Object.keys(user).filter((k) => !(ours && typeof ours === "object" && k in ours)) : [];

// Та же по смыслу и при переписывании формой miksy ничего не пропадёт
export const adoptable = (agent: string, user: unknown, ours: unknown) => sameEntry(agent, user, ours) && !lostKeys(user, ours).length;

// Запускают одно и то же: тот же адрес или та же команда с теми же аргументами (env не сравнивается: в нём секреты и
// мелочи окружения)
export function sameRun(a: TeamDef, b: TeamDef): boolean {
  if (a.url !== undefined || b.url !== undefined) return a.url !== undefined && a.url === b.url;
  return !!a.command && a.command === b.command && sameValue(a.args ?? [], b.args ?? []);
}

// Какой сервер miksy повторяет запись пользователя: runDefs — что запускают серверы miksy этого агента (имя → варианты),
// data — их записи в форме агента. null — не повторяет
export function dupeOf(agent: string, entry: unknown, runDefs: Record<string, TeamDef[]>, data: Record<string, unknown>): string | null {
  for (const [name, value] of Object.entries(data)) if (sameEntry(agent, entry, value)) return name;
  const mine = entryOf(agent, entry);
  if (!mine) return null;
  for (const [name, defs] of Object.entries(runDefs)) if (name in data && defs.some((d) => sameRun(mine, d))) return name;
  return null;
}

// Полная команда замены (--take) или удаления (--drop) записи пользователя: с путём проекта, её можно скопировать
export const userCmd = (target: Target, agent: string, flag: "take" | "drop", name: string) =>
  `miksy sync ${target.scope === "project" ? quoteArg(target.dir) : "--global"} --agent ${agent} --${flag} ${/^[A-Za-z0-9_.@+-]+$/.test(name) ? name : quoteArg(name)}`;

// Текст справки для человека: что за запись, что miksy с ней делает и команда целиком
export function userText(e: UserEntry): string {
  const who = ADAPTERS[e.agent]?.title ?? e.agent;
  const from = e.origin ? `сервер ${e.origin}` : "сервер miksy";
  if (e.kind === "field") return `${who}: у вас свои ${e.title ?? e.name} в ${e.file} — правила слоёв в них не попадут; заменить на правила miksy: ${e.cmd}`;
  if (e.kind === "dupe") return `${who}: ваша запись ${e.name} в ${e.file} повторяет ${e.of} (${from}), который miksy уже даёт ${who} — убрать её: ${e.cmd}`;
  if (e.extra?.length) return `${who}: у вас свой ${e.name} в ${e.file} — у него есть поля, которых нет у ${e.origin ? `сервера ${e.origin}` : "сервера miksy"}: ${e.extra.join(", ")}; оставляю ваш, заменить на вариант miksy: ${e.cmd}`;
  return e.same
    ? `${who}: у вас свой ${e.name} в ${e.file} — запускает то же, что ${from}, но записан по-своему; оставляю ваш, заменить на вариант miksy: ${e.cmd}`
    : `${who}: у вас свой ${e.name} в ${e.file}, он отличается от ${e.origin ? `сервера ${e.origin}` : "сервера miksy"}${e.fields?.length ? ` (поля: ${e.fields.join(", ")})` : ""} — оставляю ваш; заменить на вариант miksy: ${e.cmd}`;
}

// Что уже показано (local/state/agent-files.json: отпечаток справки → shown | no — ответ «нет» на вопрос «убрать?»).
// Справка пропала — забывается: вернётся — снова новая. Не учёт: удалить можно
const statePath = (config: string) => join(config, "local", "state", "agent-files.json");
const entryId = (e: UserEntry) => createHash("sha256").update(JSON.stringify([e.kind, e.file, e.name, e.of ?? "", e.origin ?? "", !!e.same, e.title ?? ""])).digest("hex").slice(0, 16);
export type UserSeen = { fresh: UserEntry[]; answer(e: UserEntry, a: "shown" | "no"): void; save(): void };
// entries — все справки этого запуска; done — файлы, которые обошёл запуск (справки других файлов не забываются)
export function userSeen(config: string, entries: UserEntry[], done: Set<string>): UserSeen {
  let seen: Record<string, { file: string; v: string }> = {};
  try { seen = JSON.parse(readFileSync(statePath(config), "utf8")) ?? {}; } catch { /* ничего не показано */ }
  const ids = new Map(entries.map((e) => [entryId(e), e]));
  const fresh = [...ids].filter(([id]) => !seen[id]).map(([, e]) => e);
  const next: Record<string, { file: string; v: string }> = {};
  for (const [id, x] of Object.entries(seen)) if (!done.has(pathKey(x.file)) || ids.has(id)) next[id] = x;
  for (const [id, e] of ids) next[id] ??= { file: e.file, v: "shown" };
  return {
    fresh,
    answer: (e, a) => { next[entryId(e)] = { file: e.file, v: a }; },
    save: () => {
      if (JSON.stringify(next) === JSON.stringify(seen) || !existsSync(join(config, "local"))) return;
      try {
        mkdirSync(join(config, "local", "state"), { recursive: true });
        writeAtomic(statePath(config), JSON.stringify(next, null, 2) + "\n");
      } catch { /* не записали — покажем ещё раз */ }
    },
  };
}
