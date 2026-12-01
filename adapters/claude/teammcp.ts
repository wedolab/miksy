// Командный .mcp.json Claude (круг 12s; src/teammcp.ts): серверы для агентов, которые его не читают. Claude раскрывает в
// нём ${ИМЯ} и ${ИМЯ:-значение} (command, args, env, url, headers) — это и есть общая форма, строки идут как есть
import type { TeamDef, TeamRead } from "../../src/adapter";
import { extraKey, isObj, isStr, strList, strMap, why } from "../../src/teamdef";

function one(d: unknown): TeamDef | { why: string } {
  if (!isObj(d)) return why("определение — не объект");
  const type = d.type ?? (d.url !== undefined ? "http" : "stdio");
  if (type === "stdio") {
    const k = extraKey(d, ["type", "command", "args", "env"]);
    if (k) return why(`поле ${k} — у других агентов его нет`);
    if (!isStr(d.command) || !d.command) return why("нет command");
    if (d.args !== undefined && !strList(d.args)) return why("args — не список строк");
    if (d.env !== undefined && !strMap(d.env)) return why("env — не словарь строк");
    return { command: d.command, ...(d.args?.length && { args: d.args }), ...(d.env && Object.keys(d.env).length && { env: d.env }) };
  }
  if (type === "http") {
    if (d.headersHelper !== undefined) return why("заголовки печатает команда (headersHelper) — другим агентам её не передать");
    if (d.oauth !== undefined) return why("настройка входа OAuth (oauth) — у других агентов её нет");
    const k = extraKey(d, ["type", "url", "headers"]);
    if (k) return why(`поле ${k} — у других агентов его нет`);
    if (!isStr(d.url) || !d.url) return why("нет url");
    if (d.headers !== undefined && !strMap(d.headers)) return why("headers — не словарь строк");
    return { url: d.url, ...(d.headers && Object.keys(d.headers).length && { headers: d.headers }) };
  }
  return why(type === "sse" ? "сервер SSE (type: sse) — пока не передаётся" : `тип ${String(type)} неизвестен`);
}

export function readMcpJson(text: string): TeamRead {
  const doc = JSON.parse(text);
  if (!isObj(doc)) throw new Error("не объект JSON");
  const servers = doc.mcpServers ?? {};
  if (!isObj(servers)) throw new Error("mcpServers — не объект");
  return Object.fromEntries(Object.entries(servers).map(([n, d]) => [n, one(d)]));
}

// Запись сервера в конфиге агента в общей форму (круг 12t: совпадение по смыслу, повтор под другим именем); null —
// запись не разобрать
// Claude раскрывает ${ИМЯ} и ${ИМЯ:-значение} в url .mcp.json и local scope сам — адрес как есть (круг 12v)
export const teamUrl = (url: string): string | null => url;
// И в заголовках (круг 12x: без моста miksy) — как есть
export const teamHeaders = (headers: Record<string, string>) => ({ headers });

export const entryDef = (d: unknown): TeamDef | null => { const r = one(d); return "why" in r ? null : r; };
