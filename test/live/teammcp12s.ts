// Живая проверка круга 12s: серверы команды — другим агентам. Песочница во временном каталоге (дом, папки настроек
// агентов, XDG, APPDATA, конфигурация miksy, команда miksy — своя), настоящие miksy sync / trust --confirm, затем сами
// агенты: Codex (app-server, mcpServerStatus/list — без модели), opencode (mcp list), Claude (mcp list), Antigravity
// (mcp list). Настоящие конфиги агентов и miksy не читаются и не меняются. Не входит в bun test.
//   bun test/live/teammcp12s.ts [claude,codex,opencode,antigravity]
// Проекты: p1 — .mcp.json (t_stub с ${TEAM_V:-from-default}, t_bash — bash scripts/mcp/stub.sh) и .opencode/opencode.json
// (o_stub); p2 — .codex/config.toml (c_stub). Под конец команда меняет t_stub без sync — Codex должен показать отказ
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { shimFiles } from "../../src/shim";

const win = process.platform === "win32";
const ENGINE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const CLI = `${ENGINE}/src/cli.ts`;
const STUB = `${ENGINE}/test/live/stub.mjs`;
const BUN = process.execPath.replaceAll("\\", "/");
const agents = (process.argv[2] ?? "claude,codex,opencode,antigravity").split(",");
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);

mkdirSync(join(tmpdir(), "q12s"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q12s")), "box").replaceAll("\\", "/");
if (!root.includes("/q12s/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`, logs = `${root}/logs`, bin = `${root}/bin`;
const p1 = `${ws}/Org/p1`, p2 = `${ws}/Org/p2`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.codex`, `${home}/.claude`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, logs, `${root}/xdg/data`, `${root}/xdg/state`, `${root}/xdg/cache`, `${home}/.config`]) mkdirSync(d, { recursive: true });

const env = (extra: Record<string, string> = {}): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|TEAM_V)$/i.test(k)) delete e[k];
  const pathKey = Object.keys(e).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const path = `${win ? bin.replaceAll("/", "\\") : bin}${win ? ";" : ":"}${e[pathKey] ?? ""}`;
  delete e[pathKey];
  return { ...e, PATH: path, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`,
    CODEX_HOME: `${home}/.codex`, CLAUDE_CONFIG_DIR: `${home}/.claude`, MIKSY_CONFIG: config,
    XDG_CONFIG_HOME: `${home}/.config`, XDG_DATA_HOME: `${root}/xdg/data`, XDG_STATE_HOME: `${root}/xdg/state`, XDG_CACHE_HOME: `${root}/xdg/cache`, ...extra };
};
const run = (args: string[], cwd = root, timeout = 240000, extra: Record<string, string> = {}) => {
  const r = Bun.spawnSync(args, { cwd, env: { ...env(extra), PWD: cwd }, stdout: "pipe", stderr: "pipe", timeout, stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const results: { item: string; ok: boolean | null; detail: unknown }[] = [];
const record = (item: string, ok: boolean | null, detail: unknown = "") => {
  results.push({ item, ok, detail });
  console.log(`${ok === null ? "❓" : ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const git = (dir: string, ...args: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { stdout: "pipe", stderr: "pipe" });
const readLog = (n: string): any[] => existsSync(`${logs}/${n}.jsonl`) ? readFileSync(`${logs}/${n}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const stub = (n: string, extra: string[] = []) => [STUB, "--name", n, "--log", `${logs}/${n}.jsonl`, "--vars", "TEAM_V", ...extra];

// Команда miksy песочницы (как setup) — на этот движок
for (const s of shimFiles(win ? "windows" : process.platform === "darwin" ? "macos" : "linux", BUN, CLI)) put(`${bin}/${s.name}`, s.text);
if (!win) Bun.spawnSync(["chmod", "755", `${bin}/miksy`]);

put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/layers/tree/instructions/00.md`, "# workspace\n");
// Папка настроек Claude песочницы — явно (на Windows miksy берёт переменную из постоянных, не из окружения запуска)
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [${agents.join(", ")}]\nagent_dirs: { claude: ${home}/.claude, codex: ${home}/.codex }\n`);
for (const p of [p1, p2]) { mkdirSync(p, { recursive: true }); git(p, "init", "-q"); }
put(`${p1}/.mcp.json`, JSON.stringify({ mcpServers: {
  t_stub: { command: BUN, args: stub("t_stub"), env: { TEAM_V: "${TEAM_V:-from-default}" } },
  t_bash: { command: "bash", args: ["scripts/mcp/stub.sh"] },
} }, null, 2));
put(`${p1}/scripts/mcp/stub.sh`, `#!/bin/sh\nexec "${BUN}" ${stub("t_bash").map((a) => `"${a}"`).join(" ")}\n`);
put(`${p1}/.opencode/opencode.json`, JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { o_stub: { type: "local", command: [BUN, ...stub("o_stub")] } } }, null, 2));
put(`${p2}/.codex/config.toml`, `[mcp_servers.c_stub]\ncommand = ${JSON.stringify(BUN)}\nargs = ${JSON.stringify(stub("c_stub"))}\n`);
for (const p of [p1, p2]) { git(p, "add", "."); git(p, "commit", "-q", "-m", "team"); }

for (const args of [["sync", p1], ["sync", p2], ["trust", p1, "--confirm"], ["trust", p2, "--confirm"]]) {
  const r = run([BUN, CLI, ...args]);
  writeFileSync(`${logs}/miksy-${args[0]}-${args[1].slice(-2)}.log`, r.out + r.err);
  record(`miksy ${args.join(" ").replace(ws, "<ws>")}`, r.code === 0 || r.code === 3, r.code === 0 ? "" : (r.out + r.err).slice(-600));
}

const started = (n: string) => readLog(n).filter((e) => e.ev === "start");
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

// Codex app-server: thread/start в проекте + mcpServerStatus/list — без модели
async function codexStatus(project: string) {
  const p = Bun.spawn(["codex", "app-server"], { cwd: project, env: { ...env(), PWD: project }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const pending = new Map<number, (v: any) => void>();
  let id = 0;
  const send = (method: string, params: unknown) => new Promise<any>((res) => {
    const i = ++id; pending.set(i, res);
    p.stdin.write(JSON.stringify({ id: i, method, params }) + "\n"); p.stdin.flush();
  });
  (async () => {
    let buf = "";
    for await (const chunk of p.stdout) {
      buf += new TextDecoder().decode(chunk);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
      }
    }
    // app-server завершился (или убит по сроку) — ответов больше не будет
    for (const [k, res] of pending) { res({ error: "app-server завершился" }); pending.delete(k); }
  })();
  const errText = new Response(p.stderr).text();
  const timer = setTimeout(() => p.kill(), 120000);
  try {
    await send("initialize", { clientInfo: { name: "q12s", version: "1.0.0" } });
    p.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const thread = await send("thread/start", { cwd: project, ephemeral: true });
    await Bun.sleep(12000);
    const list = await send("mcpServerStatus/list", { detail: "full", threadId: thread.result?.thread?.id });
    if (!list.result) console.log("   codex app-server:", JSON.stringify(list).slice(0, 300), (await Promise.race([errText, Bun.sleep(2000).then(() => "")])).slice(-600));
    return (list.result?.data ?? []) as any[];
  } finally { clearTimeout(timer); p.stdin.end(); p.kill(); await p.exited; }
}

if (agents.includes("codex")) {
  const list = await codexStatus(p1);
  const by = Object.fromEntries(list.map((s) => [s.name, s]));
  writeFileSync(`${logs}/codex-status.json`, JSON.stringify(list, null, 2));
  for (const n of ["t_stub", "t_bash", "o_stub"])
    record(`Codex p1: ${n} — инструмент probe`, Object.keys(by[n]?.tools ?? {}).includes("probe"), by[n] ? { status: by[n].runtimeStatus ?? by[n].status, err: by[n].toolsError } : "absent");
  const s = started("t_stub").at(-1);
  record("t_stub: ${TEAM_V:-from-default} раскрыт (Codex очищает окружение — значение по умолчанию)", s?.vars?.TEAM_V?.sha === sha("from-default"), s?.vars);
  const b = started("t_bash").at(-1);
  record("t_bash: bash scripts/mcp/stub.sh из папки проекта", !!b && String(b.cwd).replaceAll("\\", "/").toLowerCase() === p1.toLowerCase(), b?.cwd);
}

if (agents.includes("opencode")) {
  let text = "";
  for (const p of [p1, p2]) {
    const want = p === p1 ? /t_stub/ : /c_stub/;
    try {
      let one = "";
      for (let i = 0; i < 3 && !want.test(one); i++) {
        const r = run(["opencode", "mcp", "list"], p, 240000);
        one = strip(r.out + r.err);
        if (!want.test(one)) await Bun.sleep(3000);
      }
      text += one;
    } finally { run(["opencode", "service", "stop"], p, 60000); }
  }
  writeFileSync(`${logs}/opencode-mcp-list.txt`, text);
  const line = (n: string) => text.split("\n").find((l) => new RegExp(`\\b${n}\\b`).test(l))?.trim() ?? "absent";
  for (const n of ["t_stub", "t_bash", "c_stub"]) record(`opencode: ${n} connected`, /connected/i.test(line(n)) && !/fail|error|disconnected/i.test(line(n)), line(n));
}

if (agents.includes("claude")) {
  let text = "";
  for (const p of [p1, p2]) text += strip(run(["claude", "mcp", "list"], p, 240000).out);
  writeFileSync(`${logs}/claude-mcp-list.txt`, text);
  const line = (n: string) => text.split("\n").find((l) => l.startsWith(n))?.trim() ?? "absent";
  for (const n of ["o_stub", "c_stub"]) record(`Claude: ${n} Connected`, /Connected/i.test(line(n)) && !/Failed/i.test(line(n)), line(n));
}

if (agents.includes("antigravity")) {
  const r = run(["agy", "mcp", "list"], p1, 180000);
  const text = strip(r.out + r.err);
  writeFileSync(`${logs}/agy-mcp-list.txt`, text);
  // agy в песочнице без входа плагин проекта не грузит (круги 3б, 11z) — «не проверено», а не провал
  if (r.code === null || /not found|not recognized|Authentication required|No MCP servers configured/i.test(text)) record("Antigravity: agy mcp list", null, text.slice(0, 300));
  else for (const n of ["t_stub", "t_bash", "o_stub"]) record(`Antigravity: ${n} в списке`, new RegExp(n).test(text) && !new RegExp(`${n}.*(fail|error)`, "i").test(text), text.split("\n").find((l) => l.includes(n)) ?? "absent");
}

// Команда изменила t_stub без sync: miksy mcp не запускает изменённый, Codex показывает причину
if (agents.includes("codex")) {
  const doc = JSON.parse(readFileSync(`${p1}/.mcp.json`, "utf8"));
  doc.mcpServers.t_stub.args = [...doc.mcpServers.t_stub.args, "--changed"];
  put(`${p1}/.mcp.json`, JSON.stringify(doc, null, 2));
  git(p1, "commit", "-qam", "changed");
  const before = started("t_stub").length;
  const list = await codexStatus(p1);
  const t = list.find((s) => s.name === "t_stub");
  record("Codex: изменённый командой t_stub не запущен, причина видна", started("t_stub").length === before && /изменила его/.test(JSON.stringify(t ?? {})), t ? { status: t.runtimeStatus ?? t.status, err: t.toolsError } : "absent");
}

const bad = results.filter((r) => r.ok === false).length;
console.log(`\nИтог: ${results.filter((r) => r.ok).length} ✅, ${bad} ❌, ${results.filter((r) => r.ok === null).length} ❓ — логи: ${logs}`);
process.exit(bad ? 1 : 0);
