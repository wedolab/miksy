// Командный .codex/config.toml Codex (круг 12s; src/teammcp.ts): серверы для агентов, которые его не читают. Codex строки
// не раскрывает; переменные окружения сервер получает списком env_vars (как есть) — в общей форме это pass
import type { TeamDef, TeamRead } from "../../src/adapter";
import { parseToml } from "../../src/toml";
import { extraKey, hasRef, isObj, isStr, strList, strMap, why } from "../../src/teamdef";

// Поля, которые на запуск у других агентов не влияют (сроки ожидания; required — Codex не стартует без сервера)
const QUIET = ["startup_timeout_sec", "startup_timeout_ms", "tool_timeout_sec", "required", "enabled"];

function one(d: unknown): TeamDef | { why: string } {
  if (!isObj(d)) return why("определение — не таблица");
  if (d.enabled === false) return why("выключен в файле команды (enabled = false)");
  for (const k of ["bearer_token_env_var", "env_http_headers"]) if (d[k] !== undefined) return why(`заголовок из переменной окружения (${k}) — пока не передаётся`);
  if (d.enabled_tools !== undefined || d.disabled_tools !== undefined) return why("список инструментов (enabled_tools, disabled_tools) — у других агентов его нет");
  const k = extraKey(d, ["command", "args", "env", "env_vars", "cwd", "url", "http_headers", ...QUIET]);
  if (k) return why(`поле ${k} — у других агентов его нет`);
  const all = [d.command, d.url, d.cwd, ...(Array.isArray(d.args) ? d.args : []), ...Object.values(isObj(d.env) ? d.env : {}), ...Object.values(isObj(d.http_headers) ? d.http_headers : {})];
  if (all.some((s) => isStr(s) && hasRef(s))) return why("в определении есть ${…} — Codex его не раскрывает, а другие агенты раскрыли бы");
  if (d.url !== undefined) {
    if (!isStr(d.url) || !d.url) return why("url — не строка");
    if (d.http_headers !== undefined && !strMap(d.http_headers)) return why("http_headers — не таблица строк");
    return { url: d.url, ...(d.http_headers && Object.keys(d.http_headers).length && { headers: d.http_headers }) };
  }
  if (!isStr(d.command) || !d.command) return why("нет command");
  if (d.args !== undefined && !strList(d.args)) return why("args — не список строк");
  if (d.env !== undefined && !strMap(d.env)) return why("env — не таблица строк");
  if (d.env_vars !== undefined && !strList(d.env_vars)) return why("env_vars — не список имён");
  if (d.cwd !== undefined && !isStr(d.cwd)) return why("cwd — не строка");
  return {
    command: d.command, ...(d.args?.length && { args: d.args }), ...(d.env && Object.keys(d.env).length && { env: d.env }),
    ...(d.env_vars?.length && { pass: d.env_vars }), ...(d.cwd && { cwd: d.cwd }),
  };
}

export function readCodexToml(text: string): TeamRead {
  const doc = parseToml(text);
  const servers = doc.mcp_servers ?? {};
  if (!isObj(servers)) throw new Error("mcp_servers — не таблица");
  return Object.fromEntries(Object.entries(servers).map(([n, d]) => [n, one(d)]));
}

// Запись сервера в конфиге агента в общей форму (круг 12t: совпадение по смыслу, повтор под другим именем); null —
// запись не разобрать
export const entryDef = (d: unknown): TeamDef | null => { const r = one(d); return "why" in r ? null : r; };

// Заголовки HTTP-сервера команды со ссылками — родной формой Codex (круг 12x, без моста): Authorization: Bearer ${X} —
// bearer_token_env_var (Codex сам добавляет «Bearer »), заголовок целиком из переменной — env_http_headers, без ссылок —
// http_headers. Codex берёт значения из своего окружения; значений по умолчанию (${X:-…}) и ссылки внутри текста у него
// нет — null (мост)
const WHOLE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
const BEARER = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
export function teamHeaders(h: Record<string, string>): { headers: Record<string, string>; raw: Record<string, unknown> } | null {
  const headers: Record<string, string> = {}, env: Record<string, string> = {};
  let bearer: string | undefined;
  for (const [k, v] of Object.entries(h)) {
    const b = k.toLowerCase() === "authorization" ? v.match(BEARER) : null;
    const w = v.match(WHOLE);
    if (!hasRef(v)) headers[k] = v;
    else if (b && bearer === undefined) bearer = b[1];
    else if (w) env[k] = w[1];
    else return null;
  }
  return { headers, raw: { ...(bearer && { bearer_token_env_var: bearer }), ...(Object.keys(env).length && { env_http_headers: env }) } };
}
