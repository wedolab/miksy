// Запись сервера в mcp_config.json Antigravity в общей форме (круг 12t): command/args/env или url (serverUrl)/headers.
// Подстановок у Antigravity нет — строки как есть
import type { TeamDef } from "../../src/adapter";
import { isObj, isStr, strList, strMap } from "../../src/teamdef";

export function entryDef(d: unknown): TeamDef | null {
  if (!isObj(d)) return null;
  const url = d.serverUrl ?? d.url;
  if (url !== undefined) {
    if (!isStr(url) || (d.headers !== undefined && !strMap(d.headers))) return null;
    return { url, ...(d.headers && Object.keys(d.headers).length && { headers: d.headers }) };
  }
  if (!isStr(d.command) || (d.args !== undefined && !strList(d.args)) || (d.env !== undefined && !strMap(d.env))) return null;
  return { command: d.command, ...(d.args?.length && { args: d.args }), ...(d.env && Object.keys(d.env).length && { env: d.env }) };
}
