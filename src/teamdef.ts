// Общее для разбора командных файлов MCP-серверов (круг 12s): проверки формы и ссылки ${ИМЯ} в определении. Разбор
// файла каждого агента — в его адаптере (teamMcp.read), здесь — то, что одинаково для всех
import type { TeamDef } from "./adapter";

export const why = (w: string) => ({ why: w });
export const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
export const isStr = (v: unknown): v is string => typeof v === "string";
export const strList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
export const strMap = (v: unknown): v is Record<string, string> => isObj(v) && Object.values(v).every(isStr);
// Первое поле определения не из списка (у других агентов аналога нет)
export const extraKey = (d: Record<string, unknown>, allowed: string[]) => Object.keys(d).find((k) => !allowed.includes(k));

// Ссылки как у Claude: ${ИМЯ} и ${ИМЯ:-значение по умолчанию}
export const TEAM_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

const strings = (d: TeamDef) => [d.command, d.url, d.cwd, ...(d.args ?? []), ...Object.values(d.env ?? {}), ...Object.values(d.headers ?? {})].filter(isStr);

// Имена переменных, на которые ссылается определение (и переданные как есть)
export function teamVars(d: TeamDef): string[] {
  const out = new Set<string>(d.pass ?? []);
  for (const s of strings(d)) for (const m of s.matchAll(TEAM_REF)) out.add(m[1]);
  return [...out].sort();
}
// Переменные, без которых сервер не запустится: ссылки без значения по умолчанию (круг 12v: doctor)
export function requiredVars(d: TeamDef): string[] {
  const out = new Set<string>();
  for (const s of strings(d)) for (const m of s.matchAll(TEAM_REF)) if (m[2] === undefined) out.add(m[1]);
  return [...out].sort();
}
// Есть ли ссылки в строке
export const hasRef = (s: string | undefined) => !!s && /\$\{[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/.test(s);

// Раскрыть ссылки строки из окружения; нет переменной и значения по умолчанию — её имя в missing
export function expandRefs(s: string, env: Record<string, string | undefined>, missing: Set<string>): string {
  return s.replace(TEAM_REF, (_m, name: string, def: string | undefined) => {
    const v = env[name];
    if (v !== undefined && v !== "") return v;
    if (def !== undefined) return def;
    if (v === undefined) missing.add(name);
    return "";
  });
}

// Определение с раскрытыми ссылками (запуск miksy mcp)
export function expandDef(d: TeamDef, env: Record<string, string | undefined>): { def: TeamDef; missing: string[] } {
  const missing = new Set<string>();
  const x = (s: string) => expandRefs(s, env, missing);
  const map = (m?: Record<string, string>) => m && Object.fromEntries(Object.entries(m).map(([k, v]) => [k, x(v)]));
  const def: TeamDef = {
    ...(d.command !== undefined && { command: x(d.command) }),
    ...(d.args && { args: d.args.map(x) }),
    ...(d.env && { env: map(d.env) }),
    ...(d.url !== undefined && { url: x(d.url) }),
    ...(d.headers && { headers: map(d.headers) }),
    ...(d.cwd !== undefined && { cwd: x(d.cwd) }),
    ...(d.pass && { pass: d.pass }),
  };
  return { def, missing: [...missing].sort() };
}
