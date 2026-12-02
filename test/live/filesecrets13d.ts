// Живая проверка круга 13d: как opencode раскрывает {file:путь} у stdio-сервера — в environment и в command (аргументы).
// Песочница во временном каталоге (дом, XDG — свои). Значения — ненастоящие; заглушка печатает в журнал только длину и
// отпечаток значения. Случаи: путь с пробелом и кириллицей, перевод строки в конце файла, " и \ в значении, {file:} в
// аргументе, отсутствующий файл (ломает ли он весь конфиг или только сервер). Итог — таблица. Не входит в bun test.
//   bun test/live/filesecrets13d.ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BUN = process.execPath.replaceAll("\\", "/");
mkdirSync(join(tmpdir(), "q13d"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q13d")), "box").replaceAll("\\", "/");
if (!root.includes("/q13d/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, logs = `${root}/logs`, p1 = `${root}/work/p1`, secrets = `${root}/секреты miksy`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.config`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, p1, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`]) mkdirSync(d, { recursive: true });
Bun.spawnSync(["git", "init", "-q", p1]);
const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+|XDG_\w+|SEC_V)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache` };
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

// Заглушка: журнал — длина и отпечаток SEC_V и аргументов, родитель; MCP — initialize и пустой tools/list
const STUB = `${root}/stub13d.mjs`;
put(STUB, `import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const [log, ...rest] = process.argv.slice(2);
const v = process.env.SEC_V;
appendFileSync(log, JSON.stringify({ ev: "start", env: v === undefined ? null : { len: [...v].length, sha: sha(v) }, args: rest.map((a) => ({ len: [...a].length, sha: sha(a), braces: a.includes("{file:") })), ppid: process.ppid }) + "\\n");
let buf = "";
process.stdin.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "s", version: "0" } } }) + "\\n");
  else if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [] } : {} }) + "\\n"); } });
`);

// Значения и файлы (ненастоящие)
const cases: Record<string, { value: string; file: string; text: string }> = {
  plain: { value: "abc123", file: `${secrets}/plain.txt`, text: "abc123" },
  newline: { value: "abc123", file: `${secrets}/с переводом.txt`, text: "abc123\n" },
  crlf: { value: "abc123", file: `${secrets}/crlf.txt`, text: "abc123\r\n" },
  quote: { value: 'a"b\\c', file: `${secrets}/quote.txt`, text: 'a"b\\c' },
};
for (const c of Object.values(cases)) put(c.file, c.text);
const ref = (p: string) => `{file:${p}}`;
const servers: Record<string, unknown> = {};
for (const [n, c] of Object.entries(cases)) servers[`env_${n}`] = { type: "local", command: [BUN, STUB, `${logs}/env_${n}.jsonl`], environment: { SEC_V: ref(c.file) } };
servers.arg_plain = { type: "local", command: [BUN, STUB, `${logs}/arg_plain.jsonl`, `--token=${ref(cases.plain.file)}`] };
servers.ok = { type: "local", command: [BUN, STUB, `${logs}/ok.jsonl`] };
const events = (n: string) => existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const strip = (t: string) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
// Служба opencode 2 подключает серверы не сразу: первый ответ — pending; повторять, пока не будет итога
const list = () => { let t = ""; for (let i = 0; i < 6 && (!/\bok\b/.test(t) || /pending/.test(t)); i++) { if (i) Bun.sleepSync(3000); const r = Bun.spawnSync(["opencode", "mcp", "list"], { cwd: p1, env: { ...env(), PWD: p1 }, stdout: "pipe", stderr: "pipe", timeout: 240000 }); t = strip(r.stdout.toString() + r.stderr.toString()); } return t; };
const line = (t: string, n: string) => t.split("\n").find((l) => new RegExp(`\\b${n}\\b`).test(l))?.trim().replace(/\s+/g, " ").slice(0, 100) ?? "нет";
const write = (s: Record<string, unknown>) => put(`${home}/.config/opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { servers: s } }, null, 2));
const table: Record<string, Record<string, string>> = {};

const ver = strip(Bun.spawnSync(["opencode", "--version"], { cwd: p1, env: env(), stdout: "pipe", stderr: "pipe" }).stdout.toString()).trim();
console.log(`opencode ${ver}`);
write(servers);
const t1 = list();
for (const [n, c] of Object.entries(cases)) {
  const e = events(`env_${n}`).find((x) => x.ev === "start");
  table[`environment: ${n}`] = { "mcp list": line(t1, `env_${n}`), "значение дошло": e ? (e.env?.sha === sha(c.value) ? "да, как есть" : e.env ? `нет: длина ${e.env.len}${e.env.sha === sha(c.text) ? " (с переводом строки)" : ""}` : "переменной нет") : "сервер не запускался" };
}
const a = events("arg_plain").find((x) => x.ev === "start");
table["command: --token={file:}"] = { "mcp list": line(t1, "arg_plain"), "значение дошло": a ? (a.args[0]?.sha === sha(`--token=${cases.plain.value}`) ? "да, раскрыто" : a.args[0]?.braces ? "нет: {file:} как есть" : `нет: длина ${a.args[0]?.len}`) : "сервер не запускался" };
table["ok (для сравнения)"] = { "mcp list": line(t1, "ok"), "значение дошло": "—" };
writeFileSync(`${logs}/list1.txt`, t1);

// Отсутствующий файл: только он и ok (служба opencode 2 держит прежний конфиг — остановить)
Bun.spawnSync(["opencode", "service", "stop"], { cwd: p1, env: env(), stdout: "pipe", stderr: "pipe" });
write({ env_missing: { type: "local", command: [BUN, STUB, `${logs}/env_missing.jsonl`], environment: { SEC_V: ref(`${secrets}/нет такого.txt`) } }, ok: servers.ok });
const t2 = list();
writeFileSync(`${logs}/list2.txt`, t2);
table["отсутствующий файл"] = { "mcp list": line(t2, "env_missing"), "значение дошло": `ok: ${line(t2, "ok")}; ${/error|ошибк|invalid|failed to load/i.test(t2) && !/\bok\b/.test(t2) ? "конфиг сломан целиком" : "остальные работают"}` };
Bun.spawnSync(["opencode", "service", "stop"], { cwd: p1, env: env(), stdout: "pipe", stderr: "pipe" });
console.table(table);
console.log(`логи: ${logs}`);
