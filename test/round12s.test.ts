// Круг 12s: серверы команды — всем агентам. Сервер из командного файла одного агента (Claude: .mcp.json, opencode:
// opencode.json, Codex: .codex/config.toml) получают агенты, которые этот файл не читают: запуск «miksy mcp …», определение
// miksy mcp читает из файла команды и сверяет хеш одобренного. Только с решением (miksy trust, import_mcp в слое).
// Только временные каталоги и настоящий git
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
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
const BUN = process.execPath.replaceAll("\\", "/");
// Сервер-эхо: печатает в stderr, с чем запущен (аргументы, cwd, переменная) — проверка запуска miksy mcp
const ECHO = `const v = process.env.TEAM_VAR ?? "-"; process.stderr.write("ECHO " + JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd().replaceAll("\\\\", "/"), v }) + "\\n");`;

function world(agents = ["claude", "codex", "opencode", "antigravity"], mcpJson?: object) {
  const f = cliFixture({ agents });
  const app = `${f.ws}/Org/p1`;
  put(`${app}/echo.ts`, ECHO);
  put(`${app}/.mcp.json`, JSON.stringify(mcpJson ?? { mcpServers: {
    echo: { command: BUN, args: ["echo.ts", "${TEAM_VAR:-dflt}"] },
    web: { type: "http", url: "https://example.com/mcp" },
  } }, null, 2));
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "c");
  const sync = (...extra: string[]) => {
    const r = f.run(["sync", app, ...extra]);
    expect([0, 3], said(r)).toContain(r.code);
    return r;
  };
  return { ...f, app, sync };
}
const codexServers = (app: string) => parseToml(readFileSync(`${app}/.codex/config.toml`, "utf8")).mcp_servers ?? {};
const opencodeServers = (app: string) => readJsoncText(readFileSync(`${app}/opencode.json`, "utf8")).mcp?.servers ?? {};
const agyServers = (app: string) => JSON.parse(readFileSync(`${app}/.agents/plugins/miksy/mcp_config.json`, "utf8")).mcpServers ?? {};
const teamSpecs = (config: string) => {
  const out: string[] = [];
  const walk = (d: string) => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".team.json") && out.push(join(d, e.name)); };
  walk(`${config}/local/run`);
  return out;
};

describe("12s: решение и передача", () => {
  test("без решения — не передаётся, вопрос один раз; --confirm — передаётся Codex, opencode, Antigravity, Claude — нет", () => {
    const w = world();
    const r1 = w.sync();
    expect(r1.out, said(r1)).toContain("Серверы команды ждут решения (1)");
    expect(r1.out).toContain(".mcp.json: MCP echo:");
    expect(codexServers(w.app).echo).toBeUndefined();
    // Набор тот же — строки больше нет
    const r2 = w.sync();
    expect(r2.out, said(r2)).not.toContain("Серверы команды ждут решения");
    const t = w.run(["trust", w.app, "--confirm"]);
    expect(t.out, said(t)).toContain("решение «передавать» сохранено");
    const c = codexServers(w.app);
    expect(c.echo).toEqual({ command: "miksy", args: ["mcp", "codex", "Org/p1", "echo"], env_vars: ["MIKSY_CONFIG", "TEAM_VAR"] });
    expect(c.web).toEqual({ url: "https://example.com/mcp" });
    expect(opencodeServers(w.app).echo).toEqual({ type: "local", command: ["miksy", "mcp", "opencode", "Org/p1", "echo"] });
    expect(agyServers(w.app).echo).toEqual({ command: "miksy", args: ["mcp", "antigravity", "Org/p1", "echo"] });
    // Claude читает .mcp.json сам — ему ничего
    const claude = JSON.parse(readFileSync(`${w.home}/.claude.json`, "utf8"));
    expect(JSON.stringify(claude)).not.toContain("echo");
    expect(teamSpecs(w.config).length).toBe(3);
    // Повторный sync — без изменений
    const r3 = w.sync();
    expect(r3.out, said(r3)).not.toMatch(/обновить|создать|удалить/);
  });

  test("miksy mcp запускает сервер команды: аргументы, ${VAR:-…}, папка проекта; изменённый — отказ", () => {
    const w = world(["codex"]);
    withShim(w);
    w.sync();
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    const run = (env: Record<string, string> = {}) => w.run(["mcp", "codex", "Org/p1", "echo"], { env });
    const a = run();
    expect(a.err, said(a)).toContain(`ECHO {"args":["dflt"],"cwd":"${w.app}","v":"-"}`);
    const b = run({ TEAM_VAR: "zz" });
    expect(b.err, said(b)).toContain(`"args":["zz"]`);
    // Команда изменила сервер — не запускается, понятная строка и команда
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { echo: { command: BUN, args: ["echo.ts", "other"] } } }));
    const c = run();
    expect(c.code).toBe(1);
    expect(c.err).toContain("команда проекта изменила его в .mcp.json после вашего решения");
    expect(c.err).toContain(`miksy trust ${w.app}`);
    expect(c.err).not.toContain("other");
  });
});

// Проект с командными файлами files (путь → содержимое) и агентами
function worldWith(agents: string[], files: Record<string, string>) {
  const f = cliFixture({ agents });
  const app = `${f.ws}/Org/p1`;
  put(`${app}/echo.ts`, ECHO);
  for (const [rel, text] of Object.entries(files)) put(`${app}/${rel}`, text);
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "c");
  const sync = (...extra: string[]) => {
    const r = f.run(["sync", app, ...extra]);
    expect([0, 3], said(r)).toContain(r.code);
    return r;
  };
  return { ...f, app, sync };
}
const claudeLocal = (home: string, app: string) => {
  const doc = JSON.parse(readFileSync(`${home}/.claude.json`, "utf8"));
  const key = Object.keys(doc.projects ?? {}).find((k) => k.toLowerCase().replaceAll("\\", "/") === app.toLowerCase());
  return key ? doc.projects[key].mcpServers ?? {} : {};
};

describe("12s: каждый источник — каждому получателю", () => {
  test("opencode.json команды: Claude, Codex, Antigravity получают, opencode — нет; {env:X} → переменная окружения", () => {
    const w = worldWith(["claude", "codex", "opencode", "antigravity"], {
      "opencode.json": JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { oc: { type: "local", command: [BUN, "echo.ts", "{env:TEAM_VAR}"] } } }),
    });
    w.sync();
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    expect(claudeLocal(w.home, w.app).oc).toEqual({ type: "stdio", command: "miksy", args: ["mcp", "claude", "Org/p1", "oc"] });
    expect(codexServers(w.app).oc.env_vars).toEqual(["MIKSY_CONFIG", "TEAM_VAR"]);
    expect(agyServers(w.app).oc).toEqual({ command: "miksy", args: ["mcp", "antigravity", "Org/p1", "oc"] });
    // opencode читает этот файл сам: в нём только сервер команды
    // (сервер команды — в прежней форме mcp.<имя>; miksy в файл не добавил ничего ни в одной форме)
    expect(Object.keys(readJsoncText(readFileSync(`${w.app}/opencode.json`, "utf8")).mcp)).toEqual(["oc"]);
    expect(readJsoncText(readFileSync(`${w.app}/opencode.json`, "utf8")).mcp.oc.command[0]).toBe(BUN);
  });

  test(".codex/config.toml команды: Claude, opencode, Antigravity получают, Codex — нет; env_vars — из окружения", () => {
    const w = worldWith(["claude", "codex", "opencode", "antigravity"], {
      ".codex/config.toml": `[mcp_servers.cx]\ncommand = ${JSON.stringify(BUN)}\nargs = ["echo.ts"]\nenv_vars = ["TEAM_VAR"]\nstartup_timeout_sec = 20\n`,
    });
    w.sync();
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    expect(claudeLocal(w.home, w.app).cx.args).toEqual(["mcp", "claude", "Org/p1", "cx"]);
    expect(opencodeServers(w.app).cx).toEqual({ type: "local", command: ["miksy", "mcp", "opencode", "Org/p1", "cx"] });
    expect(agyServers(w.app).cx.args).toEqual(["mcp", "antigravity", "Org/p1", "cx"]);
    // Командный файл Codex miksy не меняет
    expect(readFileSync(`${w.app}/.codex/config.toml`, "utf8")).not.toContain("miksy");
    withShim(w);
    const r = w.run(["mcp", "opencode", "Org/p1", "cx"], { env: { TEAM_VAR: "fromenv" } });
    expect(r.err, said(r)).toContain(`"v":"fromenv"`);
  });

  test("неотслеживаемый файл — не командный; не разбирается — справка", () => {
    const w = worldWith(["codex"], { "README.md": "x\n" });
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { loose: { command: BUN } } }));
    const r = w.sync();
    expect(r.out, said(r)).not.toContain("Серверы команды");
    put(`${w.app}/.mcp.json`, "{ broken");
    git(w.app, "add", ".mcp.json");
    git(w.app, "commit", "-q", "-m", "bad");
    const r2 = w.sync();
    expect(r2.out, said(r2)).toContain(".mcp.json команды не разбирается");
  });
});

describe("12s: решения, изменения, слои", () => {
  test("--deny — не передаётся, sync не спрашивает, doctor — справочно; пересмотр — miksy trust <путь>", () => {
    const w = world(["codex"]);
    w.sync();
    const d = w.run(["trust", w.app, "--deny"]);
    expect(d.out, said(d)).toContain("решение «не передавать» сохранено");
    expect(codexServers(w.app).echo).toBeUndefined();
    const r = w.sync();
    expect(r.out, said(r)).not.toContain("Серверы команды ждут решения");
    const doc = w.run(["doctor"]);
    expect(doc.out, said(doc)).toContain("Серверы команды: вы отказались передавать их другим агентам (1)");
    expect(doc.out).toContain("echo, web (.mcp.json) — вы ответили «нет», Codex их не получают");
    // Пересмотр: названный проект — вопрос и о решённых
    const y = w.run(["trust", w.app, "--confirm"]);
    expect(y.out, said(y)).toContain("вы ответили «нет»");
    expect(codexServers(w.app).echo.args).toEqual(["mcp", "codex", "Org/p1", "echo"]);
  });

  test("команда изменила сервер после «да» — sync убирает его и спрашивает снова; doctor называет; убрала — sync убирает", () => {
    const w = world(["codex"]);
    w.sync();
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { echo: { command: BUN, args: ["echo.ts", "v2"] }, web: { type: "http", url: "https://example.com/mcp" } } }));
    git(w.app, "commit", "-qam", "v2");
    const doc = w.run(["doctor"]);
    expect(doc.out, said(doc)).toContain("Серверы команды ждут решения");
    expect(doc.out).toContain("команда изменила сервер echo (.mcp.json) после вашего «да» — Codex не запустят его до нового решения: miksy trust");
    const r = w.sync();
    expect(r.out, said(r)).toContain("Серверы команды ждут решения (1)");
    expect(r.out).toContain("команда изменила его после вашего «да»");
    expect(codexServers(w.app).echo).toBeUndefined();
    expect(codexServers(w.app).web).toBeDefined();
    // Убрала сервер — убран и у агента
    put(`${w.app}/.mcp.json`, JSON.stringify({ mcpServers: { echo: { command: BUN, args: ["echo.ts", "v2"] } } }));
    git(w.app, "commit", "-qam", "v3");
    w.sync();
    expect(codexServers(w.app).web).toBeUndefined();
  });

  test("имя совпало со слоем: то же — тихо, сервер слоя; другое — справка, сервер слоя", () => {
    const w = world(["codex"]);
    put(`${w.config}/layers/tree/mcp/web.yaml`, "name: web\nurl: https://example.com/mcp\n");
    put(`${w.config}/layers/tree/mcp/echo.yaml`, "name: echo\ncommand: other-cmd\n");
    put(`${w.config}/layers/tree/Org/p1/layer.yaml`, "import_mcp: all\n");
    const r = w.sync();
    expect(r.out, said(r)).toContain("echo (.mcp.json): в слое workspace сервер с этим именем, другой — агенты получают сервер слоя — Codex; проект Org/p1");
    expect(r.out).not.toContain("web (.mcp.json)");
    expect(codexServers(w.app).echo.command).toBe("other-cmd");
    expect(codexServers(w.app).web).toEqual({ url: "https://example.com/mcp" });
  });

  test("import_mcp: all — без вопроса; список — только названные; exclude: [mcp.<имя>] — без него; false — ничего", () => {
    const w = world(["codex"]);
    put(`${w.config}/layers/tree/Org/p1/layer.yaml`, "import_mcp: all\n");
    const r = w.sync();
    expect(r.out, said(r)).not.toContain("Серверы команды ждут решения");
    expect(Object.keys(codexServers(w.app)).sort()).toEqual(["echo", "web"]);
    put(`${w.config}/layers/tree/Org/p1/layer.yaml`, "import_mcp: [web]\n");
    w.sync();
    expect(Object.keys(codexServers(w.app))).toEqual(["web"]);
    put(`${w.config}/layers/tree/Org/p1/layer.yaml`, "import_mcp: all\nexclude: [mcp.web]\n");
    w.sync();
    expect(Object.keys(codexServers(w.app))).toEqual(["echo"]);
    put(`${w.config}/layers/tree/Org/p1/layer.yaml`, "import_mcp: false\n");
    const r2 = w.sync();
    expect(r2.out, said(r2)).not.toContain("Серверы команды ждут решения");
    expect(existsSync(`${w.app}/.codex/config.toml`) ? Object.keys(codexServers(w.app)) : []).toEqual([]);
    expect(teamSpecs(w.config)).toEqual([]);
  });

  test("передать нельзя: headersHelper, SSE, нет команды, секретный заголовок, ссылка в url — справка, без вопроса", () => {
    const w = world(["codex"], { mcpServers: {
      helper: { type: "http", url: "https://a.example/mcp", headersHelper: "get-token" },
      sse: { type: "sse", url: "https://b.example/sse" },
      gone: { command: "no-such-command-12s" },
      tok: { type: "http", url: "https://c.example/mcp", headers: { Authorization: "Bearer x" } },
      ref: { type: "http", url: "https://${HOST}/mcp" },
    } });
    const r = w.sync();
    expect(r.out, said(r)).not.toContain("Серверы команды ждут решения");
    expect(r.out).toContain("Серверы команды, которые miksy не передаёт другим агентам (новое с прошлого раза");
    expect(r.out).toContain("helper (.mcp.json): заголовки печатает команда (headersHelper) — другим агентам её не передать — Codex; проект Org/p1");
    expect(r.out).toContain("sse (.mcp.json): сервер SSE");
    expect(r.out).toContain("команды no-such-command-12s на этой машине нет (PATH)");
    expect(r.out).toContain("заголовок Authorization похож на секрет");
    expect(r.out).not.toContain("Bearer x");
    // Круг 12v: ссылка только в адресе — Codex её не раскрывает, справка о входе через браузер
    expect(r.out).toContain("ref (.mcp.json): в адресе сервера переменная, а заголовка со ссылкой нет — похоже, сервер входит через браузер (OAuth)");
    // Повторный sync — ни одной такой строки; doctor — все, строкой на проект
    const r2 = w.sync();
    expect(r2.out, said(r2)).not.toContain("не передаёт другим агентам");
    expect(r2.out).not.toMatch(/headersHelper|SSE|no-such-command|похож на секрет/);
    const d = w.run(["doctor"]);
    expect(d.out, said(d)).toContain("Серверы команды, которые не передаются другим агентам (1)");
    expect(d.out).toMatch(/Org\/p1: helper \(\.mcp\.json\) — заголовки печатает команда.*; sse \(\.mcp\.json\) — сервер SSE/);
  });

  test("справки сворачиваются: два агента и два проекта — одна строка; изменили файл команды — новая строка один раз", () => {
    const f = cliFixture({ agents: ["codex", "opencode"], projects: ["Org/p1", "Org/p2"] });
    const make = (p: string, servers: object) => {
      put(`${f.ws}/${p}/.mcp.json`, JSON.stringify({ mcpServers: servers }));
      git(`${f.ws}/${p}`, "add", ".");
      git(`${f.ws}/${p}`, "commit", "-q", "-m", "c");
    };
    const servers = { gone: { command: "no-such-command-12s" } };
    make("Org/p1", servers);
    make("Org/p2", servers);
    const r = f.run(["sync", "--all"]);
    expect([0, 3], said(r)).toContain(r.code);
    const lines = r.out.split("\n").filter((l) => l.includes("no-such-command-12s"));
    expect(lines, said(r)).toEqual(["  gone (.mcp.json): команды no-such-command-12s на этой машине нет (PATH) — Codex, opencode; в 2 проектах: Org/p1, Org/p2"]);
    const r2 = f.run(["sync", "--all"]);
    expect(r2.out, said(r2)).not.toContain("no-such-command-12s");
    // Изменили файл команды в p2: новая справка — один раз, только о p2
    make("Org/p2", { ...servers, sse: { type: "sse", url: "https://b.example/sse" } });
    const r3 = f.run(["sync", "--all"]);
    expect(r3.out.split("\n").filter((l) => l.includes("(.mcp.json)")), said(r3)).toEqual(["  sse (.mcp.json): сервер SSE (type: sse) — пока не передаётся — Codex, opencode; проект Org/p2"]);
    const r4 = f.run(["sync", "--all"]);
    expect(r4.out, said(r4)).not.toContain("(.mcp.json)");
    // --dry-run показывает новое, но не запоминает
    make("Org/p1", { ...servers, sse2: { type: "sse", url: "https://c.example/sse" } });
    expect(f.run(["sync", "--all", "--dry-run"]).out).toContain("sse2 (.mcp.json)");
    expect(f.run(["sync", "--all"]).out).toContain("sse2 (.mcp.json)");
  });

  test("clean убирает переданные серверы и справки запуска; explain — кто видит сам, кому передаётся", () => {
    const w = world(["claude", "codex"]);
    w.sync();
    const e1 = w.run(["explain", w.app]);
    expect(e1.out, said(e1)).toContain("Серверы команды (MCP из закоммиченных файлов агентов в репо проекта)");
    expect(e1.out).toContain("echo  (.mcp.json)  сами: Claude; нет решения: Codex");
    expect(e1.out).toMatch(/решение \(это запуск команд из репо\): miksy trust "?Org\/p1/);
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    const e2 = w.run(["explain", w.app]);
    expect(e2.out, said(e2)).toContain("echo  (.mcp.json)  сами: Claude; передаётся: Codex");
    expect(teamSpecs(w.config).length).toBe(1);
    expectCode(w.run(["clean", w.app]), 0);
    expect(existsSync(`${w.app}/.codex/config.toml`)).toBe(false);
    expect(teamSpecs(w.config)).toEqual([]);
  });
});
