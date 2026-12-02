// Круг 12y: opencode — форма mcp.servers.<имя> (opencode 2). Запись во всех трёх местах (конфиг машины, свой
// opencode.json проекта, чужой корневой), raw слоя — к новой форме (enabled → disabled, никогда enabled), 1.x — прежняя
// форма, перенос своих прежних записей без дублей, записи пользователя в прежней форме — по правилам 12t, справка doctor,
// файлы команды обеих форм, clean после перехода, общая папка с другой формой. Версия opencode в тестах — из
// MIKSY_TEST_OPENCODE_MAJOR (песочница тестов: настоящий opencode не смотрится)
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { cliFixture, expectCode, put, said } from "./helpers";
import { readJsoncText } from "../src/jsonc";
import { parseToml } from "../src/toml";
import { mcpEntries, sameMeaning, toV2 } from "../adapters/opencode/forms";

const V1 = { env: { MIKSY_TEST_OPENCODE_MAJOR: "1" } };
const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};
const doc = (p: string) => readJsoncText(readFileSync(p, "utf8")) as Record<string, any>;
const TOK = { type: "local", command: ["tok-server"] };

function world(agents = ["opencode"]) {
  const f = cliFixture({ agents, projects: ["Org/p1"] });
  put(`${f.config}/layers/global/mcp/tok.yaml`, "name: tok\ncommand: tok-server\n");
  const glob = `${f.home}/.config/opencode/opencode.json`;
  const app = `${f.ws}/Org/p1`;
  put(`${f.config}/layers/tree/mcp/ptok.yaml`, "name: ptok\ncommand: ptok-server\n");
  return { ...f, glob, app };
}

describe("12y: запись в новой форме", () => {
  test("конфиг машины, свой opencode.json проекта, чужой корневой — mcp.servers.<имя>; в прежнем месте ничего", () => {
    const w = world();
    put(w.glob, '{\n  "model": "x"\n}\n');
    expectCode(w.run(["sync", "--global"]), 0);
    expect(doc(w.glob)).toEqual({ model: "x", mcp: { servers: { tok: TOK } } });
    expectCode(w.run(["sync", w.app]), 0);
    expect(doc(`${w.app}/opencode.json`).mcp).toEqual({ servers: { ptok: { type: "local", command: ["ptok-server"] } } });
    // Чужой корневой конфиг проекта
    const b = world();
    put(`${b.app}/opencode.json`, '{ "theme": "dark" }\n');
    expectCode(b.run(["sync", b.app]), 0);
    expect(doc(`${b.app}/opencode.json`)).toEqual({ theme: "dark", mcp: { servers: { ptok: { type: "local", command: ["ptok-server"] } } } });
  }, 90000);

  test("raw слоя — к новой форме: enabled: false → disabled: true, timeout-число → {catalog, execution}, oauth — snake_case; enabled не пишется никогда", () => {
    const w = world();
    put(`${w.config}/layers/global/mcp/web.yaml`, ["name: web", "url: https://example.com/mcp", "agents:", "  opencode:",
      "    raw: { enabled: false, timeout: 5000, oauth: { clientId: c1, callbackPort: 19000, scope: s } }", ""].join("\n"));
    put(`${w.config}/layers/global/mcp/on.yaml`, ["name: on", "command: on-server", "agents:", "  opencode:", "    raw: { enabled: true }", ""].join("\n"));
    expectCode(w.run(["sync", "--global"]), 0);
    const s = doc(w.glob).mcp.servers;
    expect(s.web).toEqual({ type: "remote", url: "https://example.com/mcp", disabled: true, timeout: { catalog: 5000, execution: 5000 }, oauth: { client_id: "c1", callback_port: 19000, scope: "s" } });
    expect(s.on).toEqual({ type: "local", command: ["on-server"] });
    expect(readFileSync(w.glob, "utf8")).not.toContain('"enabled"');
    // И в своём файле проекта
    expectCode(w.run(["sync", w.app]), 0);
    expect(readFileSync(`${w.app}/opencode.json`, "utf8")).not.toContain('"enabled"');
    expect(toV2({ type: "local", command: ["x"], enabled: false })).toEqual({ type: "local", command: ["x"], disabled: true });
  }, 90000);

  test("opencode 1.x на этой машине — прежняя форма mcp.<имя>, raw как есть; справка doctor говорит почему", () => {
    const w = world();
    put(`${w.config}/layers/global/mcp/web.yaml`, ["name: web", "url: https://example.com/mcp", "agents:", "  opencode:", "    raw: { enabled: false }", ""].join("\n"));
    expectCode(w.run(["sync", "--global"], V1), 0);
    expect(doc(w.glob).mcp).toEqual({ tok: TOK, web: { type: "remote", url: "https://example.com/mcp", enabled: false } });
    expectCode(w.run(["sync", w.app], V1), 0);
    expect(doc(`${w.app}/opencode.json`).mcp).toEqual({ ptok: { type: "local", command: ["ptok-server"] } });
  }, 90000);
});

describe("12y: переход с прежней формы", () => {
  test("свои прежние записи переносятся без дублей во всех трёх местах; повторный sync — без изменений; clean — как было", () => {
    const w = world();
    put(w.glob, '{\n  "model": "x"\n}\n');
    put(`${w.app}/opencode.json`, '{ "theme": "dark" }\n');
    for (const a of [["sync", "--global"], ["sync", w.app]]) expectCode(w.run(a, V1), 0);
    expect(doc(w.glob).mcp).toEqual({ tok: TOK });
    for (const a of [["sync", "--global"], ["sync", w.app]]) {
      const r = w.run(a);
      expect({ code: r.code, conflict: /КОНФЛИКТ/.test(r.out) }, said(r)).toEqual({ code: 0, conflict: false });
    }
    expect(doc(w.glob)).toEqual({ model: "x", mcp: { servers: { tok: TOK } } });
    expect(doc(`${w.app}/opencode.json`)).toEqual({ theme: "dark", mcp: { servers: { ptok: { type: "local", command: ["ptok-server"] } } } });
    const again = w.run(["sync", "--global"]);
    expect(again.out, said(again)).toContain("изменений нет");
    expectCode(w.run(["clean", "--global"]), 0);
    expect(readFileSync(w.glob, "utf8")).toBe('{\n  "model": "x"\n}\n');
  }, 120000);

  test("свой opencode.json проекта: прежняя форма → новая (own целиком)", () => {
    const w = world();
    expectCode(w.run(["sync", w.app], V1), 0);
    expect(doc(`${w.app}/opencode.json`).mcp).toEqual({ ptok: { type: "local", command: ["ptok-server"] } });
    const r = w.run(["sync", w.app]);
    expectCode(r, 0);
    expect(doc(`${w.app}/opencode.json`).mcp).toEqual({ servers: { ptok: { type: "local", command: ["ptok-server"] } } });
  }, 90000);

  test("своя прежняя запись, изменённая после sync, — остаётся пользователя, своя не пишется, справка --take; --take переносит", () => {
    const w = world();
    expectCode(w.run(["sync", "--global"], V1), 0);
    const d = doc(w.glob);
    d.mcp.tok.command = ["my-tok"];
    writeFileSync(w.glob, JSON.stringify(d, null, 2));
    const r = w.run(["sync", "--global"]);
    expect({ old: doc(w.glob).mcp.tok.command, now: doc(w.glob).mcp.servers?.tok }, said(r)).toEqual({ old: ["my-tok"], now: undefined });
    expect(r.out).toMatch(/opencode: у вас свой tok в .*--take tok/);
    expect(r.out).not.toContain("КОНФЛИКТ");
    const t = w.run(["sync", "--global", "--take", "tok"]);
    expectCode(t, 0);
    expect(doc(w.glob).mcp, said(t)).toEqual({ servers: { tok: TOK } });
  }, 120000);

  test("записи пользователя в прежней форме: то же имя и смысл — переносится; другое — остаётся (справка); прочие — не тронуты, справка doctor", () => {
    const w = world();
    put(`${w.config}/layers/global/mcp/same.yaml`, "name: same\ncommand: same-server\n");
    put(w.glob, JSON.stringify({ mcp: {
      same: { command: ["same-server"], type: "local" },
      tok: { type: "local", command: ["their-tok"] },
      mine: { type: "local", command: ["mine-server"] },
    } }, null, 2));
    const r = w.run(["sync", "--global"]);
    expectCode(r, 0);
    const m = doc(w.glob).mcp;
    expect({ same: m.same, newSame: m.servers.same, tok: m.tok, newTok: m.servers.tok, mine: m.mine }, said(r)).toEqual({
      same: undefined, newSame: { type: "local", command: ["same-server"] }, tok: { type: "local", command: ["their-tok"] }, newTok: undefined, mine: { type: "local", command: ["mine-server"] },
    });
    expect(r.out).toMatch(/opencode: у вас свой tok в .*--take tok/);
    const d = w.run(["doctor"]);
    expect(d.out, said(d)).toMatch(/ваши записи в прежней форме opencode \(mcp\.<имя>\): mine — opencode 2 их читает; новая форма — mcp\.servers\.<имя>/);
    // sync эту справку не печатает
    expect(r.out).not.toContain("в прежней форме opencode");
  }, 120000);

  test("повтор сервера miksy под другим именем в прежней форме — справка --drop; --drop его убирает", () => {
    const w = world();
    put(w.glob, JSON.stringify({ mcp: { copy: { type: "local", command: ["tok-server"] } } }, null, 2));
    const r = w.run(["sync", "--global"]);
    expect(r.out, said(r)).toMatch(/ваша запись copy .*--drop copy/);
    expectCode(w.run(["sync", "--global", "--drop", "copy"]), 0);
    expect(doc(w.glob).mcp).toEqual({ servers: { tok: TOK } });
  }, 120000);

  test("сервер с именем servers в прежней форме — файл в прежней форме, со справкой; ничего не испорчено", () => {
    const w = world();
    put(w.glob, JSON.stringify({ mcp: { servers: { type: "local", command: ["srv"] } } }, null, 2));
    const r = w.run(["sync", "--global"]);
    expectCode(r, 0);
    expect(doc(w.glob).mcp).toEqual({ servers: { type: "local", command: ["srv"] }, tok: TOK });
    expect(r.out).toContain("есть сервер с именем servers в прежней форме");
  }, 90000);

  test("свой opencode.json, переписанный в другой форме (общая папка с машиной другой версии opencode), — не конфликт", () => {
    const w = world();
    expectCode(w.run(["sync", w.app], V1), 0);
    const file = `${w.app}/opencode.json`;
    const d = doc(file);
    // Другая машина (opencode 2) записала те же серверы в новой форме
    writeFileSync(file, JSON.stringify({ ...d, mcp: { servers: d.mcp } }, null, 2) + "\n");
    const r = w.run(["sync", w.app], V1);
    expect({ code: r.code, conflict: /КОНФЛИКТ/.test(r.out), why: r.out.includes("форма другой машины") }, said(r)).toEqual({ code: 0, conflict: false, why: true });
    expect(doc(file).mcp).toEqual({ ptok: { type: "local", command: ["ptok-server"] } });
    expect(sameMeaning(JSON.stringify({ mcp: { a: { type: "local", command: ["x"], enabled: false } } }), JSON.stringify({ mcp: { servers: { a: { type: "local", command: ["x"], disabled: true } } } }))).toBe(true);
    expect(sameMeaning(JSON.stringify({ mcp: { a: { type: "local", command: ["x"] } } }), JSON.stringify({ mcp: { servers: { a: { type: "local", command: ["y"] } } } }))).toBe(false);
  }, 90000);
});

describe("12y: чтение обеих форм", () => {
  test("одно имя в обеих формах — новая (как у opencode 2); disabled и enabled: false — выключен", () => {
    const e = mcpEntries({ dup: { type: "local", command: ["old"] }, servers: { dup: { type: "local", command: ["new"] } }, timeout: { catalog: 1 } });
    expect(e).toEqual({ dup: { def: { type: "local", command: ["new"] }, legacy: false } });
  });

  test("файл команды opencode: новая форма (cwd), прежняя, disabled — другим агентам передаются включённые", () => {
    const f = cliFixture({ agents: ["codex", "opencode"], projects: ["Org/p1"] });
    const app = `${f.ws}/Org/p1`;
    put(`${app}/.opencode/opencode.json`, JSON.stringify({ mcp: {
      b: { type: "local", command: ["git", "--version"] },
      servers: { a: { type: "local", command: ["git", "--version"], cwd: "sub", codemode: false }, c: { type: "local", command: ["git", "--version"], disabled: true } },
    } }, null, 2));
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "team");
    put(`${f.config}/layers/tree/layer.yaml`, "import_mcp: all\n");
    const r = f.run(["sync", app]);
    expect([0, 3], said(r)).toContain(r.code);
    const codex = parseToml(readFileSync(`${app}/.codex/config.toml`, "utf8")).mcp_servers ?? {};
    expect(Object.keys(codex).sort(), said(r)).toEqual(["a", "b"]);
    expect(r.out).toContain("c (.opencode/opencode.json): выключен в файле команды (disabled: true)");
  }, 90000);
});
