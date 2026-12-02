// Круг 12v: HTTP-серверы команды со ссылками ${…}. Заголовок со ссылкой — мост miksy (miksy mcp при запуске читает
// определение из файла команды, сверяет хеш одобрения, раскрывает ссылки из окружения агента); ссылка только в адресе —
// родной формой агента, который её раскрывает (вход OAuth — у агента), остальным — справка. Только временные каталоги,
// настоящий git и локальная HTTP-заглушка
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cliFixture, expectCode, put, said, withShim } from "./helpers";
import { parseToml } from "../src/toml";
import { readJsoncText } from "../src/jsonc";

const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
const TOKEN = "tok-12v-abcdefgh";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);
const PORT = 47300 + Math.floor(Math.random() * 500);
const stub = Bun.spawn([process.execPath, join(import.meta.dir, "live", "stub-http.ts"), "--port", String(PORT), "--expect-sha", sha(`Bearer ${TOKEN}`)], { stdout: "pipe", stderr: "ignore" });
afterAll(() => stub.kill());

function world(agents: string[], servers: object, file = ".mcp.json") {
  const f = cliFixture({ agents });
  const app = `${f.ws}/Org/p1`;
  put(`${app}/${file}`, JSON.stringify(file === ".mcp.json" ? { mcpServers: servers } : { mcp: servers }, null, 2));
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "c");
  put(`${f.config}/layers/tree/layer.yaml`, "import_mcp: all\n");
  const sync = () => { const r = f.run(["sync", app]); expect([0, 3], said(r)).toContain(r.code); return r; };
  return { ...f, app, sync };
}
const codex = (app: string) => parseToml(readFileSync(`${app}/.codex/config.toml`, "utf8")).mcp_servers ?? {};
const opencode = (app: string) => readJsoncText(readFileSync(`${app}/opencode.json`, "utf8")).mcp?.servers ?? {};
const agy = (app: string) => JSON.parse(readFileSync(`${app}/.agents/plugins/miksy/mcp_config.json`, "utf8")).mcpServers ?? {};
const claudeLocal = (home: string, app: string) => {
  const doc = JSON.parse(readFileSync(`${home}/.claude.json`, "utf8"));
  const k = Object.keys(doc.projects ?? {}).find((x) => x.toLowerCase().replaceAll("\\", "/") === app.toLowerCase());
  return k ? doc.projects[k].mcpServers ?? {} : {};
};
const INIT = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }) + "\n";
// miksy mcp как агент: initialize в stdin, ответ из stdout (async — заглушка в другом процессе)
async function launch(f: { run: unknown; config: string; home: string; dir: string }, agent: string, server: string, env: Record<string, string>) {
  const CLI = join(import.meta.dir, "..", "src", "cli.ts");
  const p = Bun.spawn([process.execPath, CLI, "mcp", agent, "Org/p1", server], {
    cwd: f.dir, env: { ...process.env, MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home, ...env }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  p.stdin.write(INIT);
  p.stdin.flush();
  const timer = setTimeout(() => p.kill(), 20000);
  let out = "";
  const reader = p.stdout.getReader();
  while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
  p.stdin.end();
  clearTimeout(timer);
  p.kill();
  const err = await new Response(p.stderr).text();
  return { out, err };
}

describe("12v: заголовок со ссылкой — родной формой, кто умеет (12x), иначе мост miksy", () => {
  const API = { api: { type: "http", url: `http://127.0.0.1:${PORT}/mcp`, headers: { Authorization: "Bearer ${TEAM_TOKEN}" } } };

  test("запись: Codex — bearer_token_env_var, opencode — {env:X}, Claude — как есть (12x); Antigravity — miksy mcp", () => {
    const w = world(["claude", "codex", "opencode", "antigravity"], API);
    w.sync();
    expect(codex(w.app).api).toEqual({ url: API.api.url, bearer_token_env_var: "TEAM_TOKEN" });
    expect(opencode(w.app).api).toEqual({ type: "remote", url: API.api.url, headers: { Authorization: "Bearer {env:TEAM_TOKEN}" } });
    expect(agy(w.app).api).toEqual({ command: "miksy", args: ["mcp", "antigravity", "Org/p1", "api"] });
    expect(JSON.stringify(readFileSync(`${w.app}/.codex/config.toml`, "utf8"))).not.toContain("Bearer");
    const o = world(["claude"], { api: { type: "remote", url: `http://127.0.0.1:${PORT}/mcp`, headers: { Authorization: "Bearer {env:TEAM_TOKEN}" } } }, "opencode.json");
    o.sync();
    expect(claudeLocal(o.home, o.app).api).toEqual({ type: "http", url: API.api.url, headers: { Authorization: "Bearer ${TEAM_TOKEN}" } });
  }, 120000);

  test("запуск: токен из окружения доходит до сервера; нет переменной — отказ; изменённый командой — отказ", async () => {
    const w = world(["antigravity"], API);
    withShim(w);
    w.sync();
    const ok = await launch(w, "antigravity", "api", { TEAM_TOKEN: TOKEN });
    expect(ok.out, ok.err).toContain('"serverInfo":{"name":"live-http"');
    expect(ok.err).not.toContain(TOKEN);
    const bad = await launch(w, "antigravity", "api", { TEAM_TOKEN: "wrong-token-123" });
    expect(bad.out).toContain("HTTP 401");
    expect(bad.out).toContain("проверьте значения переменных окружения TEAM_TOKEN (их берёт сервер команды из .mcp.json)");
    expect(bad.out + bad.err).not.toContain("wrong-token-123");
    const env = { ...process.env } as Record<string, string>;
    delete env.TEAM_TOKEN;
    const none = await launch(w, "antigravity", "api", {});
    expect(none.out + none.err).toContain("не задана переменная окружения TEAM_TOKEN");
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { api: { ...API.api, headers: { Authorization: "Token ${TEAM_TOKEN}" } } } }));
    const changed = await launch(w, "antigravity", "api", { TEAM_TOKEN: TOKEN });
    expect(changed.out + changed.err).toContain("команда проекта изменила его в .mcp.json после вашего решения");
  }, 120000);

  test("${X:-d} в адресе с заголовком-ссылкой — мост раскрывает значение по умолчанию", async () => {
    const w = world(["codex"], { api: { type: "http", url: `http://\${API_HOST:-127.0.0.1}:${PORT}/mcp`, headers: { Authorization: "Bearer ${TEAM_TOKEN}" } } });
    withShim(w);
    w.sync();
    expect(codex(w.app).api.env_vars).toEqual(["MIKSY_CONFIG", "API_HOST", "TEAM_TOKEN"]);
    const ok = await launch(w, "codex", "api", { TEAM_TOKEN: TOKEN });
    expect(ok.out, ok.err).toContain('"serverInfo":{"name":"live-http"');
  }, 120000);
});

describe("12v: ссылка только в адресе — родной формой (OAuth агента), остальным — справка", () => {
  const SB = { sb: { type: "http", url: "https://mcp.example.com/mcp?project_ref=${SB_REF}" } };

  test("opencode — {env:X}, Claude (из файла Codex) — ${X}; Codex и Antigravity — справка с выходом", () => {
    const w = world(["codex", "opencode", "antigravity"], SB);
    const r = w.sync();
    expect(opencode(w.app).sb).toEqual({ type: "remote", url: "https://mcp.example.com/mcp?project_ref={env:SB_REF}" });
    expect(codex(w.app).sb).toBeUndefined();
    expect(r.out, said(r)).toContain("sb (.mcp.json): в адресе сервера переменная, а заголовка со ссылкой нет — похоже, сервер входит через браузер (OAuth). Этот агент такие переменные в адресе не раскрывает, а мост miksy входить через браузер не умеет. Если у сервера есть вход токеном, команда может передать токен заголовком (например, Authorization: Bearer ${ТОКЕН}) — тогда miksy передаст сервер и сюда — Codex, Antigravity");
    // Claude-получатель — из файла opencode ({env:X} → ${X}); в файле Codex ссылка в адресе невозможна (Codex не раскрывает ${…})
    const o = world(["claude"], { sb: { type: "remote", url: "https://mcp.example.com/mcp?project_ref={env:SB_REF}" } }, "opencode.json");
    o.sync();
    expect(claudeLocal(o.home, o.app).sb).toEqual({ type: "http", url: "https://mcp.example.com/mcp?project_ref=${SB_REF}" });
  }, 120000);

  test("${X:-d} в адресе: opencode такое не раскрывает — справка; заголовок-секрет без ссылки — по-прежнему нет", () => {
    const w = world(["opencode"], {
      sb: { type: "http", url: "https://${SB_HOST:-mcp.example.com}/mcp" },
      lit: { type: "http", url: "https://c.example/mcp", headers: { Authorization: "Bearer literal-123" } },
    });
    const r = w.sync();
    expect(opencode(w.app).sb).toBeUndefined();
    expect(r.out).toContain("sb (.mcp.json): в адресе сервера переменная");
    expect(r.out).toContain("lit (.mcp.json): заголовок Authorization похож на секрет, а значение записано прямо в файле команды");
    expect(r.out).not.toContain("literal-123");
  }, 120000);

  test("осознанное «да»: вопрос и doctor называют переменные, которые уйдут на адрес (только имена)", () => {
    const f = cliFixture({ agents: ["codex"] });
    const app = `${f.ws}/Org/p1`;
    put(`${app}/.mcp.json`, JSON.stringify({ mcpServers: {
      gh: { type: "http", url: "https://api.example.com/mcp", headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } },
      loc: { command: process.execPath, args: ["x.ts", "${A_VAR:-1}"], env: { B: "${B_VAR}" } },
    } }));
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "c");
    const env = { GITHUB_TOKEN: "ghp-secret-value-12v" };
    const r = f.run(["sync", app], { env });
    expect(r.out, said(r)).toContain(".mcp.json: MCP gh: HTTP https://api.example.com/mcp; заголовки: Authorization; отправит на api.example.com: значения переменных GITHUB_TOKEN");
    expect(r.out).toMatch(/\.mcp\.json: MCP loc: .*; env: B; из окружения: A_VAR, B_VAR/);
    const d = f.run(["doctor"], { env });
    expect(d.out, said(d)).toContain("нужно решение: miksy trust");
    expect(d.out).toContain("gh отправит на api.example.com: значения переменных GITHUB_TOKEN; loc из окружения: A_VAR, B_VAR");
    expect(r.out + d.out).not.toContain("ghp-secret-value-12v");
  }, 120000);

  test("doctor: переменной нет в окружении этого терминала — строка в «Справочно»", () => {
    const w = world(["codex"], { api: { type: "http", url: `http://127.0.0.1:${PORT}/mcp`, headers: { Authorization: "Bearer ${TEAM_TOKEN_12V_UNSET}" } } });
    w.sync();
    const d = w.run(["doctor"]);
    expect(d.out, said(d)).toContain("Переменные окружения для серверов команды (1) — в окружении этого терминала их нет");
    expect(d.out).toContain("TEAM_TOKEN_12V_UNSET: api (Org/p1, .mcp.json)");
  }, 120000);
});
