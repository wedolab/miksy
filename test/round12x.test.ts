// Круг 12x: меньше процессов-прослоек. miksy mcp не ждёт сервер, а уступает ему место: macOS и Linux — execve (тот же
// процесс становится обёрткой и сервером), Windows — шим miksy.cmd спрашивает путь скрытой командой miksy mcp-path и
// выполняет обёртку сам (call в том же cmd.exe). Серверы команды — так же (Windows — обёртка .team.cmd из одобренного
// определения). HTTP команды с токеном — родной формой агента, кто умеет (Codex, opencode, Claude). Только временные
// каталоги, локальные заглушки
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { cliFixture, expectCode, isOwn, put, said, withShim } from "./helpers";
import { createLauncher, DeliveryError, scriptName, teamCmd } from "../src/launch";
import { shimState, shimText } from "../src/shim";
import { parseToml } from "../src/toml";
import { readJsoncText } from "../src/jsonc";
import type { McpServer } from "../src/types";

const win = process.platform === "win32";
const CLI = join(import.meta.dir, "..", "src", "cli.ts");
const BUN = process.execPath.replaceAll("\\", "/");
const NL = "\n";
const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};

// Заглушка stdio-сервера (Bun): на первую строку stdin — JSON: pid, родитель, строка, окружение (имена и TOKEN, TV),
// каталог, аргументы; конец stdin — выход с кодом 3
const STUB = [
  "let buf = '', done = false;",
  "process.stdin.on('data', (d) => { buf += d; const i = buf.indexOf('\\n'); if (i < 0 || done) return; done = true;",
  "  process.stdout.write(JSON.stringify({ pid: process.pid, ppid: process.ppid, line: buf.slice(0, i), names: Object.keys(process.env), token: process.env.TOKEN ?? null, tv: process.env.TV ?? null, cwd: process.cwd().replaceAll('\\\\', '/'), argv: process.argv.slice(2) }) + '\\n'); });",
  "process.stdin.on('end', () => process.exit(3));",
  "",
].join(NL);
// Заглушка на sh (macOS, Linux): игнор SIGPIPE, если он перешёл бы от Bun, видно только не у Bun-сервера
const SH_STUB = [
  "#!/bin/sh",
  "IFS= read -r line",
  `pipe=$(perl -e 'print defined $SIG{PIPE} ? $SIG{PIPE} : "default"')`,
  `printf 'pid=%s\\nline=%s\\npipe=%s\\nnames=%s\\n' "$$" "$line" "$pipe" "$(env | sed 's/=.*//' | sort | tr '\\n' ' ')"`,
  "cat >/dev/null",
  "exit 3",
  "",
].join(NL);

const INIT = JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });

// Машина: проект Org/p1, у проекта — сервер слоя с секретом (обёртка): echo (Bun-заглушка) и shecho (sh, кроме Windows)
function machine(o: { config?: string } = {}) {
  const f = cliFixture({ agents: ["codex"], projects: ["Org/p1"] });
  if (o.config) { mkdirSync(dirname(o.config), { recursive: true }); renameSync(f.config, o.config); f.config = o.config; }
  const L = `${f.config}/layers/tree/Org/p1`;
  put(`${f.dir}/tools/stub.cjs`, STUB);
  put(`${f.dir}/tools/stub.sh`, SH_STUB);
  put(`${f.config}/local/machine.yaml`, [`workspace: ${f.ws}`, "agents: [codex]", "vars:", `  BUN: "${BUN}"`, `  TOOLS: "${f.dir}/tools"`, ""].join(NL));
  put(`${f.config}/local/secrets.env`, "TOKEN=artificial-token-12x" + NL);
  put(`${L}/mcp/echo.yaml`, ["name: echo", "command: ${BUN}", 'args: ["${TOOLS}/stub.cjs"]', "env:", "  TOKEN: ${TOKEN}", ""].join(NL));
  if (!win) put(`${L}/mcp/shecho.yaml`, ["name: shecho", "command: sh", 'args: ["${TOOLS}/stub.sh"]', "env:", "  TOKEN: ${TOKEN}", ""].join(NL));
  put(`${f.home}/.miksy`, f.config + NL);
  return f;
}

// Окружение, какое Codex даёт stdio-серверу: базовый список (Windows — без HOME)
function agentEnv(home: string): Record<string, string> {
  const pick = (k: string) => (process.env[k] !== undefined ? { [k]: process.env[k]! } : {});
  return win
    ? { ...pick("PATH"), ...pick("PATHEXT"), ...pick("SYSTEMROOT"), ...pick("ComSpec"), ...pick("TEMP"), ...pick("TMP"), USERPROFILE: home }
    : { ...pick("PATH"), HOME: home };
}

// Агент запускает «miksy …» шимом: Windows — cmd.exe /d /s /c "…" (как Node и Rust запускают .cmd), иначе — сам шим.
// Первое сообщение пишется сразу после запуска; ответ — первая строка stdout; затем конец stdin и код выхода
async function agentRun(shim: string, args: string[], env: Record<string, string>, cwd: string) {
  const argv = win
    ? ["cmd.exe", "/d", "/s", "/c", `""${shim.replaceAll("/", "\\")}" ${args.map((a) => (/[\s,=;]/.test(a) ? `"${a}"` : a)).join(" ")}"`]
    : [shim, ...args];
  const p = Bun.spawn(argv, { cwd, env, stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true, ...(win && { windowsVerbatimArguments: true }) } as Parameters<typeof Bun.spawn>[1]);
  (p.stdin as import("bun").FileSink).write(INIT + "\n");
  (p.stdin as import("bun").FileSink).flush();
  const timer = setTimeout(() => p.kill(), 30000);
  let out = "";
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  while (!/\n/.test(out) || (out.startsWith("pid=") && out.split("\n").length < 5)) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
  reader.releaseLock();
  (p.stdin as import("bun").FileSink).end();
  const code = await p.exited;
  clearTimeout(timer);
  const err = await new Response(p.stderr as ReadableStream).text();
  return { pid: p.pid, out, code, err };
}
const json = (s: string) => JSON.parse(s.slice(0, s.indexOf("\n")));

describe("12x: miksy mcp уступает место обёртке", () => {
  test("сервер слоя: рядом с сервером нет Bun miksy; первое сообщение целым; окружение — как у агента и обёртки; код выхода сервера", async () => {
    const f = machine();
    expectCode(f.run(["sync", `${f.ws}/Org/p1`]), 0);
    const shim = withShim(f);
    const env = agentEnv(f.home);
    const r = await agentRun(shim, ["mcp", "codex", "Org/p1", "echo"], env, `${f.ws}/Org/p1`);
    const s = json(r.out);
    expect(s.line).toBe(INIT);
    expect(s.token).toBe("artificial-token-12x");
    // macOS, Linux: тот же процесс (шим → Bun → execve обёртки → exec сервера); Windows: сервер — ребёнок cmd.exe шима
    if (win) expect({ ppid: s.ppid }).toEqual({ ppid: r.pid });
    else expect({ pid: s.pid }).toEqual({ pid: r.pid });
    expect(s.names.filter((n: string) => /^miksy|^BUN_/i.test(n))).toEqual([]);
    if (!win) expect(s.names.filter((n: string) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(n)).sort()).toEqual([...Object.keys(env), "TOKEN"].sort());
    expect(r.code).toBe(3);
  }, 60000);

  test.skipIf(win)("macOS, Linux: сервер не наследует от Bun игнор SIGPIPE", async () => {
    const f = machine();
    expectCode(f.run(["sync", `${f.ws}/Org/p1`]), 0);
    const r = await agentRun(withShim(f), ["mcp", "codex", "Org/p1", "shecho"], agentEnv(f.home), `${f.ws}/Org/p1`);
    const v = Object.fromEntries(r.out.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    expect({ pid: Number(v.pid), line: v.line, pipe: v.pipe }).toEqual({ pid: r.pid, line: INIT, pipe: "default" });
    expect(r.code).toBe(3);
  }, 60000);

  test("нет обёртки — прежний ответ miksy mcp", async () => {
    const f = machine();
    expectCode(f.run(["sync", `${f.ws}/Org/p1`]), 0);
    const r = await agentRun(withShim(f), ["mcp", "codex", "Org/p1", "nope"], agentEnv(f.home), `${f.ws}/Org/p1`);
    expect(r.out).toContain("на этой машине не записан запуск MCP-сервера nope");
    expect(r.code).toBe(1);
  }, 60000);
});

describe.skipIf(!win)("12x: шим Windows", () => {
  test("конфигурация в пути с пробелом, кириллицей, & и ! — быстрый путь; с % или ^ — прежний (Bun ждёт), ответ тот же", async () => {
    for (const [name, fast] of [["конф & !x", true], ["c %OS% y", false], ["c ^ y", false]] as const) {
      const base = cliFixture({ agents: ["codex"] });
      const f = machine({ config: `${base.dir}/${name}/cfg` });
      expectCode(f.run(["sync", `${f.ws}/Org/p1`], { env: { MIKSY_CONFIG: f.config } }), 0);
      const r = await agentRun(withShim(f), ["mcp", "codex", "Org/p1", "echo"], agentEnv(f.home), `${f.ws}/Org/p1`);
      if (!r.out.includes(String.fromCharCode(10))) throw new Error(`${name}: ${r.err}`);
      const s = json(r.out);
      expect({ name, line: s.line, token: s.token, fast: s.ppid === r.pid }).toEqual({ name, line: INIT, token: "artificial-token-12x", fast });
    }
  }, 120000);

  test("MIKSY_CONFIG задан (без ~/.miksy) — быстрый путь", async () => {
    const f = machine();
    expectCode(f.run(["sync", `${f.ws}/Org/p1`]), 0);
    rmSync(`${f.home}/.miksy`);
    const r = await agentRun(withShim(f), ["mcp", "codex", "Org/p1", "echo"], { ...agentEnv(f.home), MIKSY_CONFIG: f.config }, `${f.ws}/Org/p1`);
    expect(json(r.out).ppid).toBe(r.pid);
  }, 60000);

  test("новый шим и старый движок (без mcp-path): прежний запуск, в stderr агента ничего от mcp-path", async () => {
    const f = machine();
    expectCode(f.run(["sync", `${f.ws}/Org/p1`]), 0);
    const old = `${f.dir}/old-engine/src/cli.ts`;
    put(old, [`if (process.argv[2] === "mcp-path") { console.error("Ошибка: неизвестная команда «mcp-path»"); process.exit(2); }`,
      `process.argv.splice(1, 1, ${JSON.stringify(CLI)});`, `await import(${JSON.stringify(CLI.replaceAll("\\", "/"))});`, ""].join(NL));
    put(`${f.dir}/old-engine/src/bridge.bunfig.toml`, "");
    const shim = `${f.dir}/bin/miksy.cmd`;
    put(shim, shimText("windows", BUN, old.replaceAll("\\", "/")));
    expect(readFileSync(shim, "utf8")).toContain("mcp-path");
    const r = await agentRun(shim, ["mcp", "codex", "Org/p1", "echo"], agentEnv(f.home), `${f.ws}/Org/p1`);
    const s = json(r.out);
    expect({ line: s.line, token: s.token, fast: s.ppid === r.pid }).toEqual({ line: INIT, token: "artificial-token-12x", fast: false });
    expect(r.err).not.toContain("mcp-path");
  }, 60000);

  test("шим: путь Bun или движка с & ( ) — без быстрого пути; прежний вид узнаётся (plain), doctor советует обновить", () => {
    expect(shimText("windows", "C:/b/bun.exe", "D:/e (x86)/src/cli.ts")).not.toContain("mcp-path");
    expect(shimText("windows", "C:/b/bun.exe", "D:/e & f/src/cli.ts")).not.toContain("mcp-path");
    expect(shimText("windows", "C:/b/bun.exe", "D:/движок/src/cli.ts")).toContain("mcp-path");
    const f = cliFixture({ agents: ["codex"] });
    for (const [form, state] of [[false, "current"], ["plain", "plain"], [true, "legacy"]] as const) {
      put(`${f.dir}/s/miksy.cmd`, shimText("windows", "C:/b/bun.exe", "D:/e/src/cli.ts", form));
      expect({ form, state: shimState(`${f.dir}/s/miksy.cmd`) }).toEqual({ form, state });
    }
  });
});

// Проект с командным .mcp.json; import_mcp: all (без вопроса)
function teamWorld(servers: object, agents = ["codex"]) {
  const f = cliFixture({ agents });
  const app = `${f.ws}/Org/p1`;
  put(`${app}/tstub.cjs`, STUB);
  put(`${app}/.mcp.json`, JSON.stringify({ mcpServers: servers }, null, 2));
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "c");
  put(`${f.config}/layers/tree/layer.yaml`, "import_mcp: all\n");
  put(`${f.home}/.miksy`, f.config + NL);
  const sync = () => { const r = f.run(["sync", app]); expect([0, 3], said(r)).toContain(r.code); return r; };
  return { ...f, app, sync };
}

describe("12x: сервер команды без Bun рядом", () => {
  const T = { t1: { command: BUN, args: ["tstub.cjs", "${TEAM_A}", "x${TEAM_B:-dflt}y", "50% & !z"], env: { TV: "${TEAM_A}-${TEAM_B:-d2}" } } };

  test("ссылки раскрыты из окружения агента, папка проекта; Windows — обёртка .team.cmd, шим выполняет её сам", async () => {
    const w = teamWorld(T);
    w.sync();
    const shim = withShim(w);
    const env = { ...agentEnv(w.home), TEAM_A: "a & b!c%PATH%" };
    const r = await agentRun(shim, ["mcp", "codex", "Org/p1", "t1"], env, w.app);
    const s = json(r.out);
    expect({ argv: s.argv, tv: s.tv, cwd: s.cwd, line: s.line }).toEqual({ argv: ["a & b!c%PATH%", "xdflty", "50% & !z"], tv: "a & b!c%PATH%-d2", cwd: w.app, line: INIT });
    if (win) expect(s.ppid).toBe(r.pid); else expect(s.pid).toBe(r.pid);
    expect(s.names.filter((n: string) => /^miksy/i.test(n))).toEqual([]);
    expect(r.code).toBe(3);
  }, 60000);

  test.skipIf(!win)("Windows: значение с \" — прежний запуск (Bun ждёт), значение то же; нет переменной и изменённый командой — прежние отказы", async () => {
    const w = teamWorld(T);
    w.sync();
    const shim = withShim(w);
    const r = await agentRun(shim, ["mcp", "codex", "Org/p1", "t1"], { ...agentEnv(w.home), TEAM_A: 'q"x' }, w.app);
    const s = json(r.out);
    expect({ a: s.argv[0], fast: s.ppid === r.pid }).toEqual({ a: 'q"x', fast: false });
    const none = await agentRun(shim, ["mcp", "codex", "Org/p1", "t1"], agentEnv(w.home), w.app);
    expect(none.out).toContain("не задана переменная окружения TEAM_A");
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { t1: { ...T.t1, args: ["tstub.cjs", "other"] } } }));
    const changed = await agentRun(shim, ["mcp", "codex", "Org/p1", "t1"], { ...agentEnv(w.home), TEAM_A: "a" }, w.app);
    expect(changed.out).toContain("команда проекта изменила его в .mcp.json после вашего решения");
  }, 60000);

  test("обёртка .team.cmd: временные из исходного окружения, % удваивается, кавычка в тексте — запуск через Bun с заметкой", () => {
    const def = { command: "node", args: ["s.js", "${A}", "p${B:-x y}q", "50%"], env: { A: "${B}", K: "v" } };
    const t = { source: "D:/w/app/.mcp.json", reader: "claude", hash: "t1:abc", dir: "D:/w/app", env: ["A", "B"], def, exe: "C:/n/node.exe" };
    const text = teamCmd("t1", t, { bun: "C:/b/bun.exe", engine: "D:/e", runDir: "D:\\c\\local\\run\\codex\\p" });
    expect(text.split("\r\n")).toEqual([
      "@chcp 65001 >nul", "@echo off", "setlocal DisableDelayedExpansion",
      "rem Сгенерировано miksy: сервер команды t1. Не править - miksy sync перезапишет.", "rem miksy-team t1:abc",
      'set "miksy.r0=%B%"', 'set "miksy.r1=%A%"', 'set "miksy.r2=x y"', 'if defined B set "miksy.r2=%B%"',
      'set "A=%miksy.r0%"', 'set "K=v"', 'cd /d "D:\\w\\app" || exit /b 1',
      'set "miksy.r0=" & set "miksy.r1=" & set "miksy.r2=" & "C:\\n\\node.exe" "s.js" "%miksy.r1%" "p%miksy.r2%q" "50%%"',
      "exit /b", "",
    ]);
    expect(() => teamCmd("t1", { ...t, def: { ...def, args: ['a"b'] } }, { bun: "C:/b/bun.exe", engine: "D:/e", runDir: "D:\\c" })).toThrow(DeliveryError);
    // Launcher: обёртка — только на Windows; не выразить — заметка, справка .team.json без exe
    const target = { scope: "project" as const, dir: "D:/w/app", rel: "Org/app", git: true };
    for (const os of ["windows", "macos"] as const) {
      const l = createLauncher({ os, local: "D:/c/local", agent: "codex", target: target as never, bun: "C:/b/bun.exe", engine: "D:/e", place: "Org/app" });
      l.team({ name: "t1", team: t } as McpServer);
      l.team({ name: "t2", team: { ...t, def: { ...def, args: ['a"b'] } } } as McpServer);
      const files = l.files().map((x) => x.path.slice(x.path.lastIndexOf("/") + 1)).sort();
      const cmd = scriptName("t1", "stdio");
      expect({ os, files }).toEqual({ os, files: os === "windows" ? [`${cmd}.team.cmd`, `${cmd}.team.json`, `${scriptName("t2", "stdio")}.team.json`].sort() : [`${cmd}.team.json`, `${scriptName("t2", "stdio")}.team.json`].sort() });
      expect(l.notes.some((n) => n.includes("mcp t2: сервер команды на Windows запускается через Bun miksy"))).toBe(os === "windows");
      if (os === "windows") expect(JSON.parse(l.files().filter(isOwn).find((x) => x.path.endsWith(`${cmd}.team.json`))!.content).exe).toBe("C:\\n\\node.exe");
    }
  });
});

describe("12x: HTTP команды с токеном — родной формой агента", () => {
  const URL = "http://127.0.0.1:9/mcp";
  const codex = (app: string) => parseToml(readFileSync(`${app}/.codex/config.toml`, "utf8")).mcp_servers ?? {};
  const opencode = (app: string) => readJsoncText(readFileSync(`${app}/opencode.json`, "utf8")).mcp?.servers ?? {};

  test("Codex: env_http_headers и http_headers; Token ${X} — мост у Codex, {env:X} у opencode; ${X:-d} в заголовке — мост у обоих", () => {
    const w = teamWorld({
      a: { type: "http", url: URL, headers: { "X-Key": "${TEAM_KEY}", "X-Org": "acme" } },
      b: { type: "http", url: URL, headers: { Authorization: "Token ${TEAM_KEY}" } },
      c: { type: "http", url: URL, headers: { Authorization: "Bearer ${TEAM_KEY:-none}" } },
    }, ["codex", "opencode"]);
    w.sync();
    const c = codex(w.app), o = opencode(w.app);
    expect(c.a).toEqual({ url: URL, http_headers: { "X-Org": "acme" }, env_http_headers: { "X-Key": "TEAM_KEY" } });
    expect(c.b).toEqual({ command: "miksy", args: ["mcp", "codex", "Org/p1", "b"], env_vars: ["MIKSY_CONFIG", "TEAM_KEY"] });
    expect(o.b).toEqual({ type: "remote", url: URL, headers: { Authorization: "Token {env:TEAM_KEY}" } });
    expect(c.c.command).toBe("miksy");
    expect(o.c).toEqual({ type: "local", command: ["miksy", "mcp", "opencode", "Org/p1", "c"] });
  }, 120000);

  test("команда изменила заголовок после «да» — в конфиг агента не попадает, пока нет нового решения", () => {
    const w = teamWorld({ a: { type: "http", url: URL, headers: { Authorization: "Bearer ${TEAM_KEY}" } } }, ["codex"]);
    rmSync(`${w.config}/layers/tree/layer.yaml`);
    w.sync();
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    expect(codex(w.app).a).toEqual({ url: URL, bearer_token_env_var: "TEAM_KEY" });
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { a: { type: "http", url: URL, headers: { Authorization: "Bearer ${OTHER_KEY}" } } } }));
    const r = w.sync();
    expect(r.out, said(r)).toContain("после вашего «да»");
    expect(JSON.stringify(codex(w.app))).not.toContain("OTHER_KEY");
  }, 120000);
});

