// Заглушка пустого MCP-сервера для живой проверки круга 13c (запуск: bun empty13c.mjs <режим> <журнал>).
// Режимы: stay — отвечает пустыми списками и живёт (как emptyServer сейчас); init — отвечает на initialize, после
// notifications/initialized закрывает stdout и выходит (код 0); tools — то же после первого tools/list; refuse — на
// initialize — ошибка JSON-RPC с текстом «на этой машине не используется» и выход. Журнал — строки JSON: start, req, exit
import { appendFileSync } from "node:fs";

const [mode, log] = process.argv.slice(2);
const note = (o) => { try { appendFileSync(log, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + "\n"); } catch {} };
note({ ev: "start", mode });
let done = false;
const out = (o) => { if (!done) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n"); };
const bye = (why) => { if (done) return; note({ ev: "exit", why }); done = true; process.stdout.end?.(); setTimeout(() => process.exit(0), 50); };
const empty = { "tools/list": { tools: [] }, "resources/list": { resources: [] }, "resources/templates/list": { resourceTemplates: [] }, "prompts/list": { prompts: [] }, ping: {} };
let buf = "";
process.stdin.on("data", (c) => {
  buf += c.toString();
  let i;
  while (!done && (i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    note({ ev: "req", method: m.method });
    if (m.method === "initialize") {
      if (mode === "refuse") { out({ id: m.id, error: { code: -32000, message: "miksy: этот MCP-сервер на этой машине не используется (задан для другой ОС)" } }); return bye("refuse"); }
      out({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: "miksy", version: "0" } } });
    } else if (m.method === "notifications/initialized") { if (mode === "init") return bye("initialized"); }
    else if (m.id !== undefined && m.method in empty) { out({ id: m.id, result: empty[m.method] }); if (mode === "tools" && m.method === "tools/list") return bye("tools"); }
    else if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: "не поддерживается" } });
  }
});
process.stdin.on("end", () => note({ ev: "stdin-end" }));
