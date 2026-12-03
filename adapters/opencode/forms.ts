// Две формы MCP-серверов в конфиге opencode (круг 12y). opencode 2: mcp.servers.<имя>, выключенный — disabled: true,
// timeout — объект {startup, catalog, execution} (мс), oauth — snake_case (client_id …). Прежняя (opencode 1.x) — mcp.<имя>,
// enabled: false, timeout — число, oauth — camelCase; opencode 2 читает и её, даже рядом с новой в одном mcp. Одно имя в
// обеих формах — opencode 2 запускает новую, прежнюю пропускает; enabled внутри новой формы он не читает (вживую, 2.1.4
// macOS: enabled: false в mcp.servers — сервер запущен)
import { isObj } from "../../src/teamdef";
import { readJsoncText } from "../../src/jsonc";
import { definitionHash } from "../../src/toml";

// Ключи слияния: новая форма и прежняя
export const MCP_V2 = ["mcp", "servers"];
export const MCP_V1 = ["mcp"];

// Запись сервера (а не карта servers или общий timeout новой формы): объект с type
export const isServer = (d: unknown): d is Record<string, unknown> => isObj(d) && typeof d.type === "string";
// mcp.servers — карта серверов новой формы (а не сервер с именем servers в прежней)
export const serversMap = (mcp: unknown): Record<string, unknown> | null => {
  const s = isObj(mcp) ? mcp.servers : undefined;
  return isObj(s) && !isServer(s) ? s : null;
};

// Серверы ключа mcp конфига в обеих формах: имя → запись и форма; новая главнее (как у opencode 2)
export function mcpEntries(mcp: unknown): Record<string, { def: unknown; legacy: boolean }> {
  const out: Record<string, { def: unknown; legacy: boolean }> = {};
  if (!isObj(mcp)) return out;
  const map = serversMap(mcp);
  for (const [n, d] of Object.entries(mcp)) {
    if ((n === "servers" && map) || (n === "timeout" && !isServer(d))) continue;
    out[n] = { def: d, legacy: true };
  }
  for (const [n, d] of Object.entries(map ?? {})) out[n] = { def: d, legacy: false };
  return out;
}

// Включён ли сервер: в прежней форме — enabled, в новой — disabled (enabled там opencode 2 не читает)
export const serverOn = (d: unknown, legacy: boolean): d is Record<string, unknown> => isObj(d) && (legacy ? d.enabled !== false : d.disabled !== true);

// Запись miksy (поля из слоя agents.opencode.raw — в прежней форме) → новая форма: enabled → обратный disabled (enabled
// не пишется никогда: в новой форме opencode его не читает), timeout-число → {catalog, execution} (так переносит
// руководство opencode), oauth — snake_case
const OAUTH: Record<string, string> = { clientId: "client_id", clientSecret: "client_secret", callbackPort: "callback_port", redirectUri: "redirect_uri" };
export function toV2(entry: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entry)) {
    if (k === "enabled") { if (v === false) out.disabled = true; continue; }
    if (k === "timeout" && typeof v === "number") { out.timeout = { catalog: v, execution: v }; continue; }
    if (k === "oauth" && isObj(v)) { out.oauth = Object.fromEntries(Object.entries(v).map(([o, x]) => [OAUTH[o] ?? o, x])); continue; }
    out[k] = v;
  }
  return out;
}

// Свой opencode.json на диске и тот, что miksy запишет сейчас, — одно и то же по смыслу, отличается только форма серверов
// (круг 12y: общая папка двух машин с opencode 1.x и 2.x — каждая пишет свою форму). Тогда это не правка и не конфликт
export function sameMeaning(disk: string, content: string): boolean {
  const norm = (text: string) => {
    const { mcp, ...rest } = readJsoncText(text) as Record<string, unknown>;
    const servers = Object.fromEntries(Object.entries(mcpEntries(mcp)).map(([n, { def, legacy }]) => [n, legacy && isObj(def) ? toV2(def) : def]));
    return definitionHash({ ...rest, servers });
  };
  try { return norm(disk) === norm(content); } catch { return false; }
}
