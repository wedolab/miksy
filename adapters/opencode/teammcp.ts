// Командный конфиг opencode в проекте (круг 12s; src/teammcp.ts): серверы для агентов, которые его не читают. opencode
// подставляет {env:ИМЯ} (в общей форме — ${ИМЯ}) и {file:путь}; ${…} не раскрывает — такую строку другие агенты поняли бы иначе
import type { TeamDef, TeamRead } from "../../src/adapter";
import { readJsoncText } from "../../src/jsonc";
import { extraKey, isObj, isStr, strList, strMap, why } from "../../src/teamdef";
import { mcpEntries } from "./forms";

// Поля, которые на запуск у других агентов не влияют (сроки ожидания; codemode, pool, protocol — настройки самого opencode 2)
const QUIET = ["enabled", "disabled", "timeout", "codemode", "pool", "protocol"];

class Skip extends Error {}
const conv = (s: string) => {
  if (s.includes("${")) throw new Skip("строка с ${…} — opencode её не раскрывает, а другие агенты раскрыли бы");
  if (/\{file:[^}]*\}/.test(s)) throw new Skip("значение из файла ({file:…}) — пока не передаётся");
  return s.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, n: string) => `\${${n}}`);
};
const convMap = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, conv(v)]));

function one(d: unknown): TeamDef | { why: string } {
  if (!isObj(d)) return why("определение — не объект");
  // Обе формы (круг 12y): прежняя — enabled: false, новая — disabled: true
  if (d.enabled === false) return why("выключен в файле команды (enabled: false)");
  if (d.disabled === true) return why("выключен в файле команды (disabled: true)");
  if (d.oauth !== undefined && d.oauth !== false) return why("настройка входа OAuth (oauth) — у других агентов её нет");
  try {
    if (d.type === "local") {
      const k = extraKey(d, ["type", "command", "environment", "cwd", ...QUIET]);
      if (k) return why(`поле ${k} — у других агентов его нет`);
      if (!strList(d.command) || !d.command.length || !d.command[0]) return why("command — не список строк");
      if (d.environment !== undefined && !strMap(d.environment)) return why("environment — не словарь строк");
      if (d.cwd !== undefined && !isStr(d.cwd)) return why("cwd — не строка");
      const [command, ...args] = d.command.map(conv);
      // cwd: относительный — от папки проекта (у opencode — от workspace, она же папка проекта)
      return { command, ...(args.length && { args }), ...(d.environment && Object.keys(d.environment).length && { env: convMap(d.environment) }), ...(d.cwd && { cwd: conv(d.cwd) }) };
    }
    if (d.type === "remote") {
      const k = extraKey(d, ["type", "url", "headers", "oauth", ...QUIET]);
      if (k) return why(`поле ${k} — у других агентов его нет`);
      if (!isStr(d.url) || !d.url) return why("нет url");
      if (d.headers !== undefined && !strMap(d.headers)) return why("headers — не словарь строк");
      return { url: conv(d.url), ...(d.headers && Object.keys(d.headers).length && { headers: convMap(d.headers) }) };
    }
  } catch (e) {
    if (e instanceof Skip) return why(e.message);
    throw e;
  }
  return why(`тип ${String(d.type)} неизвестен`);
}

export function readOpencodeConfig(text: string): TeamRead {
  const doc = readJsoncText(text);
  if (!isObj(doc)) throw new Error("не объект JSON");
  const servers = doc.mcp ?? {};
  if (!isObj(servers)) throw new Error("mcp — не объект");
  // Обе формы (круг 12y): mcp.servers.<имя> и прежняя mcp.<имя>; одно имя в обеих — новая (как у opencode 2)
  return Object.fromEntries(Object.entries(mcpEntries(servers)).map(([n, { def }]) => [n, one(def)]));
}

// Запись сервера в конфиге агента в общей форму (круг 12t: совпадение по смыслу, повтор под другим именем); null —
// запись не разобрать
// opencode раскрывает {env:ИМЯ} в любой строке конфига; значения по умолчанию (${ИМЯ:-…}) у него нет (круг 12v)
export const teamUrl = (url: string): string | null =>
  /\$\{[A-Za-z_][A-Za-z0-9_]*:-/.test(url) ? null : url.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, n: string) => `{env:${n}}`);

export const entryDef = (d: unknown): TeamDef | null => { const r = one(d); return "why" in r ? null : r; };

// Заголовки HTTP-сервера команды со ссылками — {env:ИМЯ} (круг 12x, без моста: opencode раскрывает их в любой строке
// конфига); значение по умолчанию — null (мост)
export function teamHeaders(h: Record<string, string>): { headers: Record<string, string> } | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) { const x = teamUrl(v); if (x === null) return null; out[k] = x; }
  return { headers: out };
}
