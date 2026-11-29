// Круг 12m (продолжение): папка настроек агента — доверие проектам при переезде, недоступная прежняя папка, clean и
// agent remove, откат на 0.10.0 (предупреждение downgrade), правка agent_dirs в machine.yaml. Только временные каталоги
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliFixture, expectCode, put, said } from "./helpers";
import { rewriteDirs } from "../src/machinefile";
import { downgrade } from "../src/downgrade";
import { canonical } from "../src/paths";
import { anyHomePath } from "../src/agentdirs";
import { copyAgentSettings } from "../src/setup";
import { applyRestore, planRestore } from "../src/restore";

const win = process.platform === "win32";
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const ledgerOf = (f: { config: string }) => json(`${f.config}/local/state/manifest.json`);
const persistent = (vars: Record<string, string>): Record<string, string> => (win ? { MIKSY_TEST_REGISTRY: JSON.stringify(vars) } : vars);

function world(agents: string[]) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\n");
  return f;
}

describe("12m: доверие проектам при переезде папки", () => {
  test("Claude: своё доверие miksy снимается из прежнего .claude.json, доверие пользователя другому проекту — нет", () => {
    const f = world(["claude"]);
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    const cj = `${f.home}/.claude.json`;
    const p1 = Object.keys(json(cj).projects).find((k) => k.endsWith("/Org/p1"))!;
    expect(json(cj).projects[p1].hasTrustDialogAccepted).toBe(true);
    // Доверие, которое пользователь дал сам другому проекту
    const doc = json(cj);
    doc.projects["D:/mine"] = { hasTrustDialogAccepted: true };
    writeFileSync(cj, JSON.stringify(doc, null, 2));
    const alt = `${f.dir}/claudehome`;
    mkdirSync(alt);
    const env = persistent({ CLAUDE_CONFIG_DIR: alt });
    const r = f.run(["sync", "--all", "--yes"], { env });
    expectCode(r, 0);
    expect(r.out, said(r)).toContain(`Claude читает настройки из ${alt}`);
    const old = json(cj);
    expect(old.projects[p1]?.hasTrustDialogAccepted).not.toBe(true);
    expect(old.projects["D:/mine"].hasTrustDialogAccepted).toBe(true);
    const now = json(`${alt}/.claude.json`);
    expect(Object.entries<any>(now.projects).some(([k, v]) => k.endsWith("/Org/p1") && v.hasTrustDialogAccepted === true)).toBe(true);
    const st = ledgerOf(f).targets[Object.keys(ledgerOf(f).targets).find((k) => k.startsWith("claude|") && k.endsWith("/Org/p1"))!];
    expect(Object.keys(st.trust ?? {}).every((id) => JSON.parse(id)[0].startsWith(alt))).toBe(true);
  }, 120000);

  test("Codex: своё [projects] trust_level снимается из прежнего config.toml, чужое остаётся", () => {
    const f = world(["codex"]);
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    const toml = `${f.home}/.codex/config.toml`;
    expect(readFileSync(toml, "utf8")).toContain("trust_level = \"trusted\"");
    writeFileSync(toml, readFileSync(toml, "utf8") + "\n[projects.\"D:/mine\"]\ntrust_level = \"trusted\"\n");
    const alt = `${f.dir}/codexhome`;
    mkdirSync(alt);
    const r = f.run(["sync", "--all", "--yes"], { env: persistent({ CODEX_HOME: alt }) });
    expectCode(r, 0);
    const old = readFileSync(toml, "utf8");
    expect(old, said(r)).toContain("[projects.\"D:/mine\"]");
    expect(old.match(/trust_level = "trusted"/g)?.length).toBe(1);
    expect(readFileSync(`${alt}/config.toml`, "utf8")).toContain("trust_level = \"trusted\"");
  }, 120000);
});

describe("12m: прежняя папка недоступна, clean и agent remove", () => {
  test("папку из учёта отключили — sync пишет в новое место без ошибки; вернулась — снимается", () => {
    const f = world(["codex"]);
    const alt = `${f.dir}/codexhome`;
    mkdirSync(alt);
    expectCode(f.run(["sync", "--global"], { env: persistent({ CODEX_HOME: alt }) }), 0);
    renameSync(alt, `${alt}-away`);
    const r = f.run(["sync", "--global"]);
    expect(r.out, said(r)).toContain(`Codex снова читает настройки из стандартной ~/.codex — прежняя папка ${alt} недоступна: записанное туда miksy уберёт, когда она вернётся`);
    expectCode(r, 0);
    expect(existsSync(`${f.home}/.codex/AGENTS.md`)).toBe(true);
    expect(ledgerOf(f).agentDirsWas).toEqual({ codex: [alt] });
    expectCode(f.run(["sync", "--global"]), 0);
    // Папка вернулась — своё из неё снимается, учёт её забывает
    renameSync(`${alt}-away`, alt);
    const back = f.run(["sync", "--global"]);
    expectCode(back, 0);
    // config.toml создал miksy, кроме его серверов в нём ничего — убран целиком
    expect(existsSync(`${alt}/config.toml`), said(back)).toBe(false);
    expect(existsSync(`${alt}/AGENTS.md`)).toBe(false);
    expect(ledgerOf(f).agentDirsWas).toBeUndefined();
  }, 120000);

  test("clean --global и agent remove убирают записанное в папке агента", () => {
    const f = world(["claude", "codex"]);
    const alt = `${f.dir}/codexhome`;
    mkdirSync(alt);
    const env = persistent({ CODEX_HOME: alt });
    expectCode(f.run(["sync", "--global"], { env }), 0);
    expect(existsSync(`${alt}/AGENTS.md`)).toBe(true);
    const c = f.run(["clean", "--global", "--agent", "codex"], { env });
    expectCode(c, 0);
    expect(existsSync(`${alt}/AGENTS.md`)).toBe(false);
    expect(existsSync(`${alt}/config.toml`)).toBe(false);
    expectCode(f.run(["sync", "--global"], { env }), 0);
    const r = f.run(["agent", "remove", "codex", "--yes"], { env });
    expectCode(r, 0);
    expect(existsSync(`${alt}/AGENTS.md`), said(r)).toBe(false);
    expect(existsSync(alt)).toBe(true); // саму папку агента miksy не создавал — не удаляет
  }, 120000);
});

describe("12m: копия «до miksy» и restore — из папки агента и в неё", () => {
  test("copyAgentSettings берёт файлы из папки агента, planRestore/applyRestore возвращают туда", () => {
    const dir = canonical(mkdtempSync(join(tmpdir(), "r12m-copy-")));
    const home = `${dir}/home`, alt = `${dir}/codexhome`, dest = `${dir}/copy`;
    put(`${alt}/config.toml`, "model = \"x\"\n");
    put(`${home}/.codex/config.toml`, "model = \"не тот\"\n");
    const m = { home, agentDirs: { codex: { dir: alt, env: "CODEX_HOME", from: "env" as const, parts: { ".codex": "" } } } };
    const place = (r: string) => anyHomePath(m, r);
    const r = copyAgentSettings(home, [".codex/config.toml"], dest, place);
    expect(r.files).toBe(1);
    expect(readFileSync(`${dest}/.codex/config.toml`, "utf8")).toBe("model = \"x\"\n");
    writeFileSync(`${alt}/config.toml`, "model = \"y\"\n");
    const plan = planRestore(dest, home, place);
    expect(plan.overwrite.map((i) => i.rel)).toEqual([".codex/config.toml"]);
    applyRestore(plan, home, () => undefined, undefined, place);
    expect(readFileSync(`${alt}/config.toml`, "utf8")).toBe("model = \"x\"\n");
    expect(readFileSync(`${home}/.codex/config.toml`, "utf8")).toBe("model = \"не тот\"\n");
  });
});

describe("12m: правка agent_dirs строками", () => {
  test("дописать, заменить с комментарием ключа, убрать; BOM и CRLF сохраняются", () => {
    const src = "\uFEFFworkspace: /ws\r\nagents: [codex] # мои\r\n";
    const a = rewriteDirs(src, { codex: "D:/x/codex" });
    expect(a).toBe("\uFEFFworkspace: /ws\r\nagents: [codex] # мои\r\nagent_dirs:\r\n  codex: \"D:/x/codex\"\r\n");
    const b = rewriteDirs("agent_dirs: { codex: /a } # папки\nvars: {}\n", { codex: "/b", claude: "standard" });
    expect(b).toBe("agent_dirs: # папки\n  codex: \"/b\"\n  claude: \"standard\"\nvars: {}\n");
    expect(rewriteDirs(b, {})).toBe("vars: {}\n");
  });
});

describe("12m: откат на 0.10.0", () => {
  test("downgrade --dry-run предупреждает: 0.10.0 не знает папок агентов", () => {
    const dir = canonical(mkdtempSync(join(tmpdir(), "downgrade12m-")));
    const ID = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", `${dir}/e`, ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...ID } }); if (r.exitCode !== 0) throw new Error(r.stderr.toString()); return r.stdout.toString(); };
    put(`${dir}/e/package.json`, JSON.stringify({ name: "miksy", version: "0.10.0" }) + "\n");
    put(`${dir}/e/CHANGELOG.md`, "# Изменения miksy\n\n## 0.10.0 — 2026-11-28\n\n### Новое\n\n- x\n");
    git("init", "-q");
    git("symbolic-ref", "HEAD", "refs/heads/stable");
    git("add", "-A"); git("commit", "-q", "-m", "0.10.0"); git("tag", "v0.10.0");
    put(`${dir}/e/package.json`, JSON.stringify({ name: "miksy", version: "0.11.0" }) + "\n");
    put(`${dir}/e/CHANGELOG.md`, "# Изменения miksy\n\n## 0.11.0 — 2026-11-30\n\n### Новое\n\n- папки агентов\n\n## 0.10.0 — 2026-11-28\n\n### Новое\n\n- x\n");
    git("add", "-A"); git("commit", "-q", "-m", "0.11.0"); git("tag", "v0.11.0");
    const config = `${dir}/config`;
    put(`${config}/local/machine.yaml`, "workspace: /ws\nagents: [codex]\n");
    put(`${config}/local/state/manifest.json`, JSON.stringify({ version: 1, targets: {}, agentDirs: { codex: "D:/x/codex" } }));
    const out: string[] = [];
    const code = downgrade({ engine: `${dir}/e`, config, version: "0.10.0", ask: null, yes: false, dryRun: true, log: (s = "") => out.push(s) });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("Версии 0.10.0 и раньше не знают папок настроек агентов: настройки codex они запишут в стандартное место, а агент с переменной папки (CODEX_HOME и т. п.) читает D:/x/codex");
  }, 60000);
});
