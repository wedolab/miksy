// Круг 12k: ручная правка MCP-сервера, которым управляет miksy, в общих файлах агентов (~/.claude.json, конфиги
// opencode и Antigravity — слияние ключей; ~/.codex/config.toml — таблицы) не перезаписывается молча: отпечаток
// записанного значения в учёте (mergeValues), сравнение по смыслу. Только временные каталоги и выдуманные значения
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliFixture, expectCode, put, said } from "./helpers";
import { plan, setSecretValues } from "../src/apply";
import { emptyState } from "../src/manifest";

const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const edit = (p: string, fn: (doc: any) => void) => { const d = json(p); fn(d); writeFileSync(p, JSON.stringify(d, null, 2) + "\n"); };
const ledgerOf = (f: { config: string }) => json(`${f.config}/local/state/manifest.json`);
const conflicts = (out: string) => out.split("\n").filter((l) => l.includes("КОНФЛИКТ")).join("\n");

function world(agents: string[]) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\nargs: [--port, \"7\"]\nenv:\n  MODE: dev\n");
  return f;
}

describe("12k: Claude, ~/.claude.json (дом)", () => {
  test("правка поля и удаление поля — конфликт, файл не тронут; --force перезаписывает; doctor — «Правлено вручную»", () => {
    const f = world(["claude"]);
    const cj = `${f.home}/.claude.json`;
    expectCode(f.run(["sync", "--global"]), 0);
    expect(json(cj).mcpServers.g1.args).toEqual(["--port", "7"]);
    expect(Object.values(ledgerOf(f).targets["claude|global"].mergeValues ?? {}).length).toBe(1);
    edit(cj, (d) => { d.mcpServers.g1.args = ["--port", "8"]; });
    const r = f.run(["sync", "--global"]);
    expectCode(r, 3);
    expect(conflicts(r.out), said(r)).toContain("сервер g1 изменён вручную после последнего sync — не перезаписываю");
    expect(json(cj).mcpServers.g1.args).toEqual(["--port", "8"]);
    const d = f.run(["doctor"]);
    expect(d.out.slice(d.out.indexOf("Правлено вручную"))).toContain("g1");
    edit(cj, (doc) => { doc.mcpServers.g1.args = ["--port", "7"]; delete doc.mcpServers.g1.env; });
    expectCode(f.run(["sync", "--global"]), 3);
    expect(json(cj).mcpServers.g1.env).toBeUndefined();
    expectCode(f.run(["sync", "--global", "--force"]), 0);
    expect(json(cj).mcpServers.g1).toEqual({ type: "stdio", command: "g1-server", args: ["--port", "7"], env: { MODE: "dev" } });
    expectCode(f.run(["sync", "--global"]), 0);
  }, 90000);

  test("правка совпала с новым значением слоя — принято молча; перестановка полей — не правка", () => {
    const f = world(["claude"]);
    const cj = `${f.home}/.claude.json`;
    expectCode(f.run(["sync", "--global"]), 0);
    put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\nargs: [--port, \"9\"]\nenv:\n  MODE: dev\n");
    edit(cj, (d) => { d.mcpServers.g1 = { env: { MODE: "dev" }, args: ["--port", "9"], command: "g1-server", type: "stdio" }; });
    const r = f.run(["sync", "--global"]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("изменений нет");
    expect(conflicts(r.out)).toBe("");
  }, 90000);

  test("сервер удалён целиком — записан снова, одной строкой; clean изменённого — конфликт, с --force — убран", () => {
    const f = world(["claude"]);
    const cj = `${f.home}/.claude.json`;
    expectCode(f.run(["sync", "--global"]), 0);
    edit(cj, (d) => { delete d.mcpServers.g1; });
    const r = f.run(["sync", "--global"]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain(`сервер g1 пропал из ${cj} — записан снова; не нужен на этой машине — miksy mcp off g1`);
    expect(json(cj).mcpServers.g1.command).toBe("g1-server");
    edit(cj, (d) => { d.mcpServers.g1.command = "my-server"; });
    const c = f.run(["clean", "--global"]);
    expectCode(c, 3);
    expect(conflicts(c.out), said(c)).toContain("сервер g1 больше не нужен, но изменён вручную после последнего sync — не удаляю");
    expect(json(cj).mcpServers.g1.command).toBe("my-server");
    expectCode(f.run(["clean", "--global", "--force"]), 0);
    // Файл создал miksy и в нём осталось только пустое — удалён целиком (круг 11v)
    expect(existsSync(cj) ? json(cj).mcpServers?.g1 : undefined).toBeUndefined();
  }, 90000);

  test("учёт до 12k (без отпечатков): первый sync без конфликтов — правка перезаписана, как раньше, отпечатки записаны", () => {
    const f = world(["claude"]);
    const cj = `${f.home}/.claude.json`;
    expectCode(f.run(["sync", "--global"]), 0);
    const ledger = `${f.config}/local/state/manifest.json`;
    const strip = () => { const m = json(ledger); for (const st of Object.values<any>(m.targets)) delete st.mergeValues; writeFileSync(ledger, JSON.stringify(m, null, 2)); };
    // Без изменений: «изменений нет», отпечатки записываются тихо
    strip();
    const quiet = f.run(["sync", "--global"]);
    expectCode(quiet, 0);
    expect(quiet.out).toContain("изменений нет");
    expect(ledgerOf(f).targets["claude|global"].mergeValues).toBeDefined();
    // С правкой: перезаписана без конфликта (как до 12k)
    strip();
    edit(cj, (d) => { d.mcpServers.g1.args = ["--port", "8"]; });
    const r = f.run(["sync", "--global"]);
    expectCode(r, 0);
    expect(conflicts(r.out)).toBe("");
    expect(json(cj).mcpServers.g1.args).toEqual(["--port", "7"]);
    expect(ledgerOf(f).targets["claude|global"].mergeValues).toBeDefined();
  }, 90000);

  test("проектный ключ projects[папка].mcpServers — правка тоже конфликт", () => {
    const f = cliFixture({ agents: ["claude"], projects: ["Org/p1"] });
    put(`${f.config}/layers/tree/mcp/t1.yaml`, "name: t1\ncommand: t1-server\n");
    const app = `${f.ws}/Org/p1`;
    expectCode(f.run(["sync", app]), 0);
    const cj = `${f.home}/.claude.json`;
    edit(cj, (d) => { const k = Object.keys(d.projects).find((x) => /Org[\\/]p1$/i.test(x))!; d.projects[k].mcpServers.t1.command = "mine"; });
    const r = f.run(["sync", app]);
    expectCode(r, 3);
    expect(conflicts(r.out), said(r)).toContain("сервер t1 изменён вручную после последнего sync");
  }, 90000);
});

describe("12k: opencode (JSONC), Antigravity, Codex (TOML)", () => {
  test("opencode: глобальный JSONC с комментариями — переформатирование не правка, правка поля — конфликт", () => {
    const f = world(["opencode"]);
    const file = `${f.home}/.config/opencode/opencode.jsonc`;
    put(file, "{\n  // мой конфиг\n  \"$schema\": \"https://opencode.ai/config.json\"\n}\n");
    expectCode(f.run(["sync", "--global"]), 0);
    const text = readFileSync(file, "utf8");
    expect(text).toContain("// мой конфиг");
    // Другие отступы и порядок полей — не правка
    const entry = text.match(/"g1": \{[\s\S]*?\n {6}\}/)![0];
    const g1 = JSON.parse(`{${entry}}`).g1;
    const reordered = `"g1": {"environment": ${JSON.stringify(g1.environment)}, "command": ${JSON.stringify(g1.command)}, "type": "local"}`;
    writeFileSync(file, text.replace(entry, reordered));
    const r = f.run(["sync", "--global"]);
    expectCode(r, 0);
    expect(r.out, said(r)).toContain("изменений нет");
    writeFileSync(file, readFileSync(file, "utf8").replace('"g1-server"', '"my-server"'));
    const e = f.run(["sync", "--global"]);
    expectCode(e, 3);
    expect(conflicts(e.out), said(e)).toContain("сервер g1 изменён вручную после последнего sync");
  }, 90000);

  test("opencode: чужой opencode.json проекта — текст «вручную или другой машиной (общая папка)»", () => {
    const f = cliFixture({ agents: ["opencode"], projects: ["Org/p1"] });
    put(`${f.config}/layers/tree/mcp/t1.yaml`, "name: t1\ncommand: t1-server\n");
    const app = `${f.ws}/Org/p1`;
    put(`${app}/opencode.json`, "{\n  \"$schema\": \"https://opencode.ai/config.json\"\n}\n");
    expectCode(f.run(["sync", app]), 0);
    edit(`${app}/opencode.json`, (d) => { d.mcp.servers.t1.command = ["mine"]; });
    const r = f.run(["sync", app]);
    expectCode(r, 3);
    expect(conflicts(r.out), said(r)).toContain("сервер t1 изменён вручную или другой машиной (общая папка) после последнего sync");
  }, 90000);

  test("Antigravity: ~/.gemini/config/mcp_config.json — правка поля — конфликт", () => {
    const f = world(["antigravity"]);
    expectCode(f.run(["sync", "--global"]), 0);
    const file = `${f.home}/.gemini/config/mcp_config.json`;
    edit(file, (d) => { d.mcpServers.g1.args = ["x"]; });
    const r = f.run(["sync", "--global"]);
    expectCode(r, 3);
    expect(conflicts(r.out), said(r)).toContain("сервер g1 изменён вручную после последнего sync");
  }, 90000);

  test("Codex TOML: таблица совпала с новым определением слоя — принята молча; правка — конфликт, как раньше", () => {
    const f = world(["codex"]);
    expectCode(f.run(["sync", "--global"]), 0);
    const file = `${f.home}/.codex/config.toml`;
    put(`${f.config}/layers/global/mcp/g1.yaml`, "name: g1\ncommand: g1-server\nargs: [--port, \"9\"]\nenv:\n  MODE: dev\n");
    writeFileSync(file, readFileSync(file, "utf8").replace('"7"', '"9"'));
    const ok = f.run(["sync", "--global"]);
    expectCode(ok, 0);
    expect(conflicts(ok.out), said(ok)).toBe("");
    writeFileSync(file, readFileSync(file, "utf8").replace('"9"', '"10"'));
    const r = f.run(["sync", "--global"]);
    expectCode(r, 3);
    expect(conflicts(r.out)).toContain("TOML: таблица изменена или удалена вручную");
  }, 90000);
});

describe("12k: секреты и исходники", () => {
  test("значение секрета не попадает ни в файл агента, ни в учёт; сторож: значение с секретом — без отпечатка", () => {
    const f = cliFixture({ agents: ["claude"], projects: ["Org/p1"] });
    put(`${f.config}/local/secrets.env`, "FAKE_TOKEN=fake-12k-secret-value\n");
    put(`${f.config}/layers/global/mcp/gs.yaml`, "name: gs\ncommand: gs-server\nenv:\n  TOKEN: ${FAKE_TOKEN}\n");
    expectCode(f.run(["sync", "--global"]), 0);
    expect(readFileSync(`${f.home}/.claude.json`, "utf8")).not.toContain("fake-12k-secret-value");
    expect(readFileSync(`${f.config}/local/state/manifest.json`, "utf8")).not.toContain("fake-12k-secret-value");
    // Сторож: если в значение слияния попал секрет (сейчас так не бывает) — отпечатка нет
    const home = f.home.replaceAll("\\", "/");
    const result = { warnings: [], files: [{ base: "home", path: ".claude.json", mode: "merge", format: "json", key: ["mcpServers"], data: { lit: { command: "x", env: { T: "fake-12k-secret-value" } }, ok: { command: "y" } } }] } as any;
    setSecretValues(["fake-12k-secret-value"]);
    try { plan(result, { scope: "global" }, { workspace: f.ws, os: process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux", home, vars: {} } as any, emptyState(), false); }
    finally { setSecretValues([]); }
    const values = Object.values(result.mergeValues ?? {}).flatMap((keys: any) => Object.values(keys).flatMap((byName: any) => Object.keys(byName)));
    expect(values).toEqual(["ok"]);
  }, 90000);

  test("в исходниках нет нулевых байтов (git и grep не считают файл бинарным)", () => {
    const root = join(import.meta.dir, "..");
    const bad: string[] = [];
    for (const d of ["src", "adapters", "test"]) for (const f of readdirSync(join(root, d), { recursive: true }) as string[])
      if (/\.ts$/.test(f) && readFileSync(join(root, d, f)).includes(0)) bad.push(`${d}/${f}`);
    expect(bad).toEqual([]);
  });
});
