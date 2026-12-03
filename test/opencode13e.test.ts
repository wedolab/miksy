// Круг 13e: ограничения .cmd-обёртки Windows (" в аргументе и составной переменной, \ в конце аргумента, длина больше
// 1023 байт) — только когда stdio-сервер действительно идёт через обёртку. Агент, который читает файл секрета сам
// (Adapter.stdioFile: opencode 2.1+ на Windows, не переносимая цель), получает такое значение через {file:} — вживую
// проверено test/live/filesecrets13e.ts. Неизвестная версия opencode, другие агенты, переносимый файл — пропуск, как раньше
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { cliFixture, expectCode, put } from "./helpers";
import { readJsoncText } from "../src/jsonc";
import { substitute } from "../src/vars";

const win = process.platform === "win32";
const v = (version?: string): { env: Record<string, string> } => ({ env: version ? { MIKSY_TEST_OPENCODE_VERSION: version } : {} });

describe("13e: правила .cmd-обёртки — только для обёртки", () => {
  const machine = (os: "windows" | "macos") => ({ home: "/h", workspace: "/w", os, vars: {} });
  const cfg = (item: any) => ({ layers: [], instructions: [], skills: [], notes: [], mcp: [{ layer: "l", item }] });
  const stdio = { name: "s", command: "x", args: ["--token=${TOK}"], env: { T: "${TOK}", P: "pre-${TOK}" } };
  const run = (value: string, stdioFile: boolean, os: "windows" | "macos" = "windows", item: any = stdio) =>
    substitute(cfg(item) as any, machine(os), { TOK: value }, { agent: "opencode", http: "file", stdioFile });
  const long = "x".repeat(1500);

  test("\", \\ в конце, длина — пропуск у обёртки, у агента с чтением файла — сервер остаётся (fileSecrets)", () => {
    for (const value of ['ab"cd', "abc\\", long, 'a"b\\']) {
      expect(run(value, false).skipped).toHaveLength(1);
      const r = run(value, true);
      expect(r.skipped).toEqual([]);
      expect(r.resolved.mcp[0].item.fileSecrets).toBe(true);
      expect(r.secretServers).toEqual(["s"]);
    }
    expect(run('ab"cd', false).skipped[0].why).toMatch(/содержит " — в аргументах и составных переменных \.cmd-обёртки Windows не передаётся/);
  });

  test("условие fileSecrets не ослаблено: пробел по краям или пустое значение — правила обёртки действуют", () => {
    expect(run(' ab"cd', true).skipped).toHaveLength(1);
    expect(run('ab"cd ', true).skipped).toHaveLength(1);
    // Второй секрет того же сервера с пробелом по краям — весь сервер через обёртку
    const two = { ...stdio, env: { T: "${TOK}", U: "${PAD}" } };
    expect(substitute(cfg(two) as any, machine("windows"), { TOK: 'ab"cd', PAD: " p " }, { agent: "opencode", http: "file", stdioFile: true }).skipped).toHaveLength(1);
  });

  test("многострочное значение и секрет в command — пропуск и при чтении файла", () => {
    expect(run("a\nb", true).skipped[0].why).toMatch(/многострочное/);
    expect(run("ok", true, "windows", { name: "s", command: "x-${TOK}" }).skipped[0].why).toMatch(/в command не поддерживается/);
  });

  test("HTTP-сервер: правила helper и моста не меняются", () => {
    const http = { name: "h", url: "https://mcp.example/mcp", headers: { Authorization: "Bearer ${TOK}" } };
    expect(substitute(cfg(http) as any, machine("windows"), { TOK: 'ab"cd' }, { agent: "claude", http: "helper", stdioFile: true }).skipped).toHaveLength(1);
    const bridgeEnv = { name: "b", url: "https://mcp.example/mcp?k=${TOK}", env: { HTTPS_PROXY: "http://u:${TOK}@p" } };
    expect(substitute(cfg(bridgeEnv) as any, machine("windows"), { TOK: 'ab"cd' }, { agent: "opencode", http: "file", stdioFile: true }).skipped).toHaveLength(1);
  });

  test("macOS и Linux — ограничений обёртки нет при любом признаке", () => {
    expect(run('ab"cd\\', false, "macos").skipped).toEqual([]);
    expect(run(long, false, "macos").skipped).toEqual([]);
  });
});

function world(value: string, agents = ["opencode"]) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  put(`${f.config}/layers/global/mcp/sec.yaml`, `name: sec\ncommand: sec-server\nargs: ["--token=\${SEC_T}"]\nenv:\n  API_KEY: "\${SEC_T}"\n  PART: "pre-\${SEC_T}"\n`);
  put(`${f.config}/local/secrets.env`, `SEC_T="${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"\n`);
  const conf = `${f.home}/.config/opencode/opencode.json`;
  const entry = () => existsSync(conf) ? (readJsoncText(readFileSync(conf, "utf8")) as { mcp?: { servers?: Record<string, any> } }).mcp?.servers?.sec : undefined;
  return { ...f, conf, entry, secret: `${f.config}/local/secrets/SEC_T` };
}

describe("13e: sync — opencode 2.1+ на Windows пишет сервер с \" и \\ в конце через {file:}", () => {
  const VALUE = 'ab"cd\\';

  test.if(win)("2.1+: записан через {file:}, файл секрета — значение байт в байт", () => {
    const w = world(VALUE);
    const r = w.run(["sync", "--global"], v("2.1.4"));
    expectCode(r, 0);
    const ref = `{file:${w.secret}}`;
    expect(w.entry()).toEqual({ type: "local", command: ["sec-server", `--token=${ref}`], environment: { API_KEY: ref, PART: `pre-${ref}` } });
    expect(readFileSync(w.secret, "utf8")).toBe(`${VALUE}\n`);
    expect(r.out).not.toMatch(/пропущен сервер sec/);
  });

  test.if(win)("неизвестная версия и 2.0 — пропуск с прежней причиной", () => {
    for (const version of [undefined, "2.0.9"]) {
      const w = world(VALUE);
      const r = w.run(["sync", "--global"], v(version));
      expect(r.out).toMatch(/пропущен сервер sec/);
      expect(r.out).toMatch(/содержит " — в аргументах и составных переменных \.cmd-обёртки Windows не передаётся/);
      expect(w.entry()).toBeUndefined();
    }
  });

  test.if(win)("другой агент (Claude) — пропуск, как раньше, при opencode 2.1+ рядом", () => {
    const w = world(VALUE, ["claude", "opencode"]);
    const r = w.run(["sync", "--global"], v("2.1.4"));
    expect(r.out).toMatch(/claude[\s\S]*пропущен сервер sec|пропущен сервер sec[\s\S]*claude/);
    expect(w.entry()?.environment?.API_KEY).toBe(`{file:${w.secret}}`);
    const claude = `${w.home}/.claude.json`;
    expect(existsSync(claude) ? JSON.parse(readFileSync(claude, "utf8")).mcpServers?.sec : undefined).toBeUndefined();
  });

  test.if(win)("переносимый файл проекта (opencode.json в папке проекта) — как раньше: miksy mcp с причиной", () => {
    const w = world(VALUE);
    put(`${w.config}/layers/tree/Org/p1/mcp/psec.yaml`, `name: psec\ncommand: sec-server\nargs: ["--token=\${SEC_T}"]\n`);
    expectCode(w.run(["sync", "--all", "--yes"], v("2.1.4")), 0);
    const project = readJsoncText(readFileSync(`${w.ws}/Org/p1/opencode.json`, "utf8")) as { mcp: { servers: Record<string, any> } };
    const psec = JSON.stringify(project.mcp.servers.psec);
    expect(psec).toContain("mcp");
    expect(psec).not.toContain("{file:");
    const why = w.run(["mcp", "opencode", "Org/p1", "psec"], v("2.1.4"));
    expect(why.out + why.err).toMatch(/содержит "/);
  });
});
