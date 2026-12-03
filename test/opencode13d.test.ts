// Круг 13d: Windows, opencode 2.1+ — секреты stdio-сервера через {file:} в environment и command, без обёртки .cmd (её
// cmd.exe жил бы всю сессию). Версия opencode в тестах — MIKSY_TEST_OPENCODE_VERSION (песочница: настоящий не смотрится).
// 2.0, 1.x и неизвестная — обёртка; значение с пробелами по краям — обёртка (opencode их обрезает); macOS и Linux —
// обёртка всегда (exec — процесса рядом нет). Пропущенный сервер, записанный с {file:}, без файла секрета — убирается
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { cliFixture, expectCode, put, said } from "./helpers";
import { readJsoncText } from "../src/jsonc";

const win = process.platform === "win32";
const v = (version?: string): { env: Record<string, string> } => ({ env: version ? { MIKSY_TEST_OPENCODE_VERSION: version } : {} });

function world(value = "s3cr3t-value") {
  const f = cliFixture({ agents: ["opencode"], projects: ["Org/p1"] });
  put(`${f.config}/layers/global/mcp/sec.yaml`, `name: sec\ncommand: sec-server\nargs: ["--token=\${SEC_T}", "--x"]\nenv:\n  API_KEY: "\${SEC_T}"\n  MODE: prod\n`);
  put(`${f.config}/local/secrets.env`, `SEC_T=${value}\n`);
  const conf = `${f.home}/.config/opencode/opencode.json`;
  const entry = () => (readJsoncText(readFileSync(conf, "utf8")) as { mcp: { servers: Record<string, any> } }).mcp.servers.sec;
  const wrappers = () => { const d = `${f.config}/local/run/opencode`; return existsSync(d) ? readdirSync(d, { recursive: true }).map(String).filter((p) => /sec-stdio-.*\.(cmd|sh)$/.test(p)) : []; };
  return { ...f, conf, entry, wrappers, secret: `${f.config}/local/secrets/SEC_T` };
}

describe("13d: opencode — секреты stdio через {file:}", () => {
  test.if(win)("Windows, 2.1+: environment и аргумент — {file:<файл секрета>}, обёртки нет; значение в конфиг не попадает", () => {
    const w = world();
    expectCode(w.run(["sync", "--global"], v("2.1.4")), 0);
    const e = w.entry();
    const ref = `{file:${w.secret}}`;
    expect(e).toEqual({ type: "local", command: ["sec-server", `--token=${ref}`, "--x"], environment: { API_KEY: ref, MODE: "prod" } });
    expect(readFileSync(w.secret, "utf8")).toBe("s3cr3t-value\n");
    expect(readFileSync(w.conf, "utf8")).not.toContain("s3cr3t-value");
    expect(w.wrappers()).toEqual([]);
  });

  test.if(win)("Windows: переход с обёртки на {file:} — обёртку sync убирает; 2.0 и неизвестная версия — обёртка", () => {
    const w = world();
    expectCode(w.run(["sync", "--global"], v("2.0.9")), 0);
    expect(w.entry().command).toHaveLength(1);
    expect(w.entry().command[0]).toMatch(/sec-stdio-.*\.cmd$/);
    expect(w.wrappers().length).toBe(1);
    expectCode(w.run(["sync", "--global"]), 0); // версия неизвестна
    expect(w.entry().command[0]).toMatch(/\.cmd$/);
    expectCode(w.run(["sync", "--global"], v("2.1.0")), 0);
    expect(w.entry().environment.API_KEY).toBe(`{file:${w.secret}}`);
    expect(w.wrappers()).toEqual([]);
  });

  test("значение с пробелом по краям — обёртка (opencode обрезал бы его); macOS и Linux — обёртка всегда", () => {
    const w = world("\" padded \"");
    expectCode(w.run(["sync", "--global"], v("2.1.4")), 0);
    expect(w.entry().command[0]).toMatch(/sec-stdio-.*\.(cmd|sh)$/);
    expect(w.entry().environment).toBeUndefined();
    if (!win) {
      const u = world();
      expectCode(u.run(["sync", "--global"], v("2.1.4")), 0);
      expect(u.entry().command[0]).toMatch(/sec-stdio-.*\.sh$/);
    }
  });

  test.if(win)("1.x — обёртка (прежняя форма mcp.<имя>)", () => {
    const w = world();
    expectCode(w.run(["sync", "--global"], { env: { MIKSY_TEST_OPENCODE_MAJOR: "1", MIKSY_TEST_OPENCODE_VERSION: "1.18.19" } }), 0);
    const d = readJsoncText(readFileSync(w.conf, "utf8")) as { mcp: Record<string, any> };
    expect(d.mcp.sec.command[0]).toMatch(/\.cmd$/);
  });

  test.if(win)("секрет пропал (сервер пропущен), в конфиге — запись с {file:}, файла секрета нет — сервер убран с предупреждением", () => {
    const w = world();
    expectCode(w.run(["sync", "--global"], v("2.1.4")), 0);
    put(`${w.config}/local/secrets.env`, "\n");
    rmSync(w.secret, { force: true });
    const r = w.run(["sync", "--global"], v("2.1.4"));
    expect(said(r)).toMatch(/mcp sec: нет файла секрета SEC_T — сервер убран из конфига opencode \(с \{file:\} на отсутствующий файл opencode запустил бы его с пустым значением\)/);
    expect(existsSync(w.conf) ? w.entry() : undefined).toBeUndefined();
  });
});
