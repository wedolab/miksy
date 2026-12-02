// Круг 12z: miksy move — перенос MCP-сервера или skill между слоями. Вверх и вниз по дереву, вбок; план «получат /
// потеряют / изменится»; одноимённый на новом уровне (тот же — старое убирается, другой — вопрос или --replace с копией
// в local/backups), одноимённый ниже, несколько мест (--from, выбор в терминале), особые слои и встроенный skill —
// справка; skill с файлами и .env (git конфигурации не начинает видеть скрытое), --dry-run и --yes, недопустимые
// уровни; сквозной: sync после переноса даёт те же серверы там, где уровень их покрывает
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cliFixture, expectCode, put, restoreEnv, said } from "./helpers";
import { readJsoncText } from "../src/jsonc";
import { mcpEntries } from "../adapters/opencode/forms";

const DEF = (cmd = "srv") => `name: x\ncommand: ${cmd}\n`;

function world(projects = ["Org/p1", "Org/p2", "Other/p3"]) {
  const f = cliFixture({ agents: ["opencode"], projects });
  return { ...f, L: `${f.config}/layers` };
}
// Снимок файлов конфигурации (кроме local/): путь → содержимое
function snapshot(dir: string, base = dir, out: Record<string, string> = {}) {
  for (const e of readdirSync(dir)) {
    const p = `${dir}/${e}`;
    if (p === `${base}/local`) continue;
    if (statSync(p).isDirectory()) snapshot(p, base, out);
    else out[p.slice(base.length + 1)] = readFileSync(p, "utf8");
  }
  return out;
}
const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};
// Раздел вывода плана: строки после заголовка до следующего заголовка
const section = (out: string, head: string) => {
  const lines = out.split("\n");
  const i = lines.findIndex((l) => l.startsWith(head));
  if (i < 0) return null;
  const rest = lines.slice(i + 1);
  const end = rest.findIndex((l) => !l.startsWith("  "));
  return rest.slice(0, end < 0 ? undefined : end).map((l) => l.trim()).join("\n");
};

describe("12z: вверх, вниз, вбок", () => {
  test("вверх по цепочке проект → организация → workspace → global: файл переезжает, план — кто получит", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF());
    let r = w.run(["move", "x", "--to", "Org", "--yes"]);
    expectCode(r, 0);
    expect(r.out).toContain("План: MCP x — Org/p1 → Org");
    expect(r.out).toContain("перенести  layers/tree/Org/p1/mcp/x.yaml → layers/tree/Org/mcp/x.yaml");
    expect(section(r.out, "Получат")).toBe("Org/p2");
    expect(section(r.out, "Потеряют")).toBeNull();
    expect(r.out).toContain("Агенты: opencode");
    expect(existsSync(`${w.L}/tree/Org/p1/mcp/x.yaml`)).toBe(false);
    expect(existsSync(`${w.L}/tree/Org/p1/mcp`)).toBe(false); // пустая папка mcp/ убрана
    expect(readFileSync(`${w.L}/tree/Org/mcp/x.yaml`, "utf8")).toBe(DEF());
    expect(r.out).toContain("Изменено в конфигурации");
    expect(r.out).toContain("Дальше: miksy sync --all\n");

    r = w.run(["move", "x", "--to", "workspace", "--yes"]);
    expectCode(r, 0);
    expect(section(r.out, "Получат")).toBe("Other/p3");
    expect(existsSync(`${w.L}/tree/mcp/x.yaml`)).toBe(true);

    r = w.run(["move", "x", "--to", "global", "--yes"]);
    expectCode(r, 0);
    // Проекты и так видели сервер (теперь — из домашних настроек): получают только домашние настройки
    expect(section(r.out, "Получат")).toBe("домашние настройки агентов (во всех папках, в том числе вне проектов)");
    expect(section(r.out, "Потеряют")).toBeNull();
    expect(existsSync(`${w.L}/global/mcp/x.yaml`)).toBe(true);
    expect(r.out).toContain("Дальше: miksy sync --all и miksy sync --global");
  });

  test("вниз и вбок: план говорит, кто потеряет", () => {
    const w = world();
    put(`${w.L}/tree/mcp/x.yaml`, DEF());
    let r = w.run(["move", "x", "--to", "Org", "--dry-run"]);
    expectCode(r, 0);
    expect(section(r.out, "Потеряют")).toBe("Other/p3");
    expect(section(r.out, "Получат")).toBeNull();
    put(`${w.L}/tree/mcp/x.yaml`, "");
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF());
    r = w.run(["move", "x", "--to", "Other", "--yes"]);
    expectCode(r, 0);
    expect(section(r.out, "Потеряют")).toBe("Org/p1");
    expect(section(r.out, "Получат")).toBe("Other/p3");
  });

  test("global → workspace: домашние настройки теряют, проекты получают в своих файлах", () => {
    const w = world(["Org/p1"]);
    put(`${w.L}/global/mcp/x.yaml`, DEF());
    const r = w.run(["move", "x", "--to", "workspace", "--dry-run"]);
    expectCode(r, 0);
    expect(section(r.out, "Потеряют")).toBe("домашние настройки агентов (во всех папках, в том числе вне проектов)");
    expect(section(r.out, "Получат")).toBeNull();
    expect(r.out).not.toContain("Дальше");
    const done = w.run(["move", "x", "--to", "workspace", "--yes"]);
    expectCode(done, 0);
    expect(done.out).toContain("Дальше: miksy sync --all и miksy sync --global");
    expect(existsSync(`${w.L}/global/mcp`)).toBe(false);
    expect(existsSync(`${w.L}/global/layer.yaml`)).toBe(true);
  });

  test("длинный список — первые 8 и число остальных", () => {
    const w = world(Array.from({ length: 11 }, (_, i) => `Org/p${String(i).padStart(2, "0")}`));
    put(`${w.L}/tree/Org/p00/mcp/x.yaml`, DEF());
    const r = w.run(["move", "x", "--to", "Org", "--dry-run"]);
    expect(section(r.out, "Получат")).toBe("Org/p01, Org/p02, Org/p03, Org/p04, Org/p05, Org/p06, Org/p07, Org/p08 и ещё 2");
  });
});

describe("12z: одноимённые", () => {
  test("на новом уровне то же определение — старое просто убирается", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF());
    put(`${w.L}/tree/Org/mcp/other-file.yaml`, "command: srv\nname: x\n"); // порядок ключей и имя файла — не важны
    const r = w.run(["move", "x", "--to", "Org", "--yes"]);
    expectCode(r, 0);
    expect(r.out).toContain("на Org уже есть такое же определение (layers/tree/Org/mcp/other-file.yaml) — старое просто убирается");
    expect(r.out).toContain("удалено layers/tree/Org/p1/mcp/x.yaml (то же, что на новом уровне)");
    expect(existsSync(`${w.L}/tree/Org/p1/mcp/x.yaml`)).toBe(false);
    expect(existsSync(`${w.L}/tree/Org/mcp/x.yaml`)).toBe(false);
    expect(existsSync(`${w.L}/tree/Org/mcp/other-file.yaml`)).toBe(true);
  });

  test("другое определение: без терминала — отказ с подсказкой; --replace — замена, копия заменённого в local/backups", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF("new-srv"));
    put(`${w.L}/tree/Org/mcp/x.yaml`, DEF("old-srv"));
    const dry = w.run(["move", "x", "--to", "Org", "--dry-run"]);
    expectCode(dry, 0);
    expect(dry.out).toContain("на Org уже есть другое определение: layers/tree/Org/mcp/x.yaml — переносимое заменит его (копия — в local/backups)");
    expect(section(dry.out, "Определение изменится")).toBe("Org/p2");
    expect(dry.out).toContain("Запуск спросит, заменить ли layers/tree/Org/mcp/x.yaml (без терминала — флаг --replace)");
    const before = snapshot(w.config);
    const no = w.run(["move", "x", "--to", "Org", "--yes"]);
    expectCode(no, 2);
    expect(no.err).toContain("с другим определением");
    expect(no.err).toContain("miksy move x --from Org/p1 --to Org --replace");
    expect(snapshot(w.config)).toEqual(before);

    const yes = w.run(["move", "x", "--to", "Org", "--replace", "--yes"]);
    expectCode(yes, 0);
    expect(readFileSync(`${w.L}/tree/Org/mcp/x.yaml`, "utf8")).toBe(DEF("new-srv"));
    const copy = yes.out.match(/копия заменённого — (.+)/)?.[1];
    expect(copy).toBeTruthy();
    const saved = `${copy}/${`${w.L}/tree/Org/mcp/x.yaml`.replace(/^([A-Za-z]):/, "$1").replace(/^\/+/, "")}`;
    expect(readFileSync(saved, "utf8")).toBe(DEF("old-srv"));
  });

  test("в терминале — вопрос «Заменить…?» (по умолчанию нет); «нет» — ничего не изменено", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF("new-srv"));
    put(`${w.L}/tree/Org/mcp/x.yaml`, DEF("old-srv"));
    const before = snapshot(w.config);
    const { runCommand } = require("../src/commands");
    const saved = { ...process.env };
    Object.assign(process.env, { MIKSY_CONFIG: w.config, HOME: w.home, USERPROFILE: w.home });
    const asked: [string, boolean | undefined][] = [];
    try {
      expect(() => runCommand("move", ["x", "--to", "Org"], { ask: { yes: (q: string, d?: boolean) => { asked.push([q, d]); return false; }, choose: () => null, line: () => null } })).toThrow("Отменено");
    } finally { restoreEnv(saved); }
    expect(asked).toEqual([["Заменить layers/tree/Org/mcp/x.yaml на Org переносимым?", false]]);
    expect(snapshot(w.config)).toEqual(before);
  });

  test("ниже нового уровня свой одноимённый — в плане; там ничего не меняется", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF());
    put(`${w.L}/tree/Org/p2/mcp/x.yaml`, DEF("p2-srv"));
    const r = w.run(["move", "x", "--from", "Org/p1", "--to", "workspace", "--dry-run"]);
    expectCode(r, 0);
    expect(r.out).toContain("ниже нового уровня своё определение: layers/tree/Org/p2/mcp/x.yaml — в Org/p2 действует оно, а не перенесённое");
    expect(section(r.out, "Получат")).toBe("Other/p3");
  });

  test("несколько мест без --from: без терминала — список с готовыми командами; в терминале — выбор", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF());
    put(`${w.L}/tree/Other/mcp/x.yaml`, DEF("o"));
    const r = w.run(["move", "x", "--to", "global", "--yes"]);
    expectCode(r, 2);
    expect(r.err).toContain("есть на нескольких уровнях");
    expect(r.err).toContain("miksy move x --from Org/p1 --to global");
    expect(r.err).toContain("miksy move x --from Other --to global");

    const { runCommand } = require("../src/commands");
    const saved = { ...process.env };
    Object.assign(process.env, { MIKSY_CONFIG: w.config, HOME: w.home, USERPROFILE: w.home });
    const options: string[] = [];
    try {
      const code = runCommand("move", ["x", "--to", "global"], { ask: { yes: () => true, choose: (_q: string, o: { key: string; label: string }[]) => { options.push(...o.map((x) => x.label)); return "2"; }, line: () => null } });
      expect(code).toBe(0);
    } finally { restoreEnv(saved); }
    expect(options).toEqual(["Org/p1 (layers/tree/Org/p1/mcp/x.yaml)", "Other (layers/tree/Other/mcp/x.yaml)"]);
    expect(readFileSync(`${w.L}/global/mcp/x.yaml`, "utf8")).toBe(DEF("o"));
    expect(existsSync(`${w.L}/tree/Org/p1/mcp/x.yaml`)).toBe(true);

    // --from, которого нет среди мест, — список мест
    const miss = w.run(["move", "x", "--from", "Org", "--to", "workspace", "--yes"]);
    expectCode(miss, 1);
    expect(miss.err).toContain("на уровне Org его нет");
  });

  test("особый слой (env-<os> из map.yaml) и встроенный skill — только справка", () => {
    const w = world(["Org/p1"]);
    put(`${w.config}/map.yaml`, "global:\n  - { use: global }\n  - { use: env-test, os: windows }\nlayers: []\n");
    put(`${w.L}/env-test/mcp/x.yaml`, DEF());
    let r = w.run(["move", "x", "--to", "global", "--yes"]);
    expectCode(r, 1);
    expect(r.err).toContain("есть только в особом слое");
    expect(r.err).toContain("layers/env-test — особый слой (подключается map.yaml: global (os: windows)): переносится только вручную");
    // Есть и в обычном слое — переносится он, особый — заметкой
    put(`${w.L}/tree/Org/mcp/x.yaml`, DEF());
    r = w.run(["move", "x", "--to", "workspace", "--dry-run"]);
    expectCode(r, 0);
    expect(r.out).toContain("layers/env-test — особый слой");
    r = w.run(["move", "miksy", "--to", "workspace", "--yes"]);
    expectCode(r, 1);
    expect(r.err).toContain("встроен в движок miksy");
  });

  test("MCP и skill с одним именем — отказ, как у adopt", () => {
    const w = world(["Org/p1"]);
    put(`${w.L}/tree/Org/mcp/x.yaml`, DEF());
    put(`${w.L}/tree/Org/skills/x/SKILL.md`, "---\nname: x\ndescription: d\n---\n");
    const r = w.run(["move", "x", "--to", "workspace", "--yes"]);
    expectCode(r, 1);
    expect(r.err).toContain("и MCP, и skill");
  });
});

describe("12z: что зависит от уровня", () => {
  test("exclude между уровнями, относительный путь — в заметках плана", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, "name: x\ncommand: ./bin/srv\nargs: [\"--dir=../data\", \"@scope/pkg\"]\n");
    put(`${w.L}/tree/Org/p2/layer.yaml`, "exclude: [mcp.x]\n");
    const r = w.run(["move", "x", "--to", "Org", "--dry-run"]);
    expectCode(r, 0);
    expect(r.out).toContain("layers/tree/Org/p2/layer.yaml: exclude mcp.x будет его исключать — в Org/p2 и ниже перенесённого не будет");
    expect(r.out).toContain("путь «./bin/srv»");
    expect(r.out).toContain("путь «../data»");
    expect(r.out).not.toContain("@scope/pkg");
    expect(section(r.out, "Получат")).toBeNull(); // p2 исключает
    const back = w.run(["move", "x", "--to", "Org", "--yes"]);
    expectCode(back, 0);
    const down = w.run(["move", "x", "--to", "Org/p2", "--dry-run"]);
    expect(down.out).toContain("exclude mcp.x больше не будет его исключать (новый уровень не выше Org/p2)");
  });

  test("ссылки на переменные и секреты не трогаются — файл переезжает байт в байт", () => {
    const w = world(["Org/p1"]);
    const text = "# мой сервер\nname: x\ncommand: \"${WORKSPACE}/tools/srv\"\nenv:\n  TOKEN: \"${X_TOKEN}\"\n";
    put(`${w.L}/tree/Org/mcp/x.yaml`, text);
    expectCode(w.run(["move", "x", "--to", "global", "--yes"]), 0);
    expect(readFileSync(`${w.L}/global/mcp/x.yaml`, "utf8")).toBe(text);
  });
});

describe("12z: skills", () => {
  const skill = (dir: string) => {
    put(`${dir}/SKILL.md`, "---\nname: tool\ndescription: d\n---\nКлюч — miksy secret ACME_KEY\n");
    put(`${dir}/scripts/run.sh`, "#!/bin/sh\necho hi\n");
    put(`${dir}/.env`, "A=1\n");
  };

  test("папка целиком, с .env; git конфигурации не начинает видеть скрытое; skill_secrets — в плане", () => {
    const w = world();
    skill(`${w.L}/tree/Org/skills/tool`);
    put(`${w.L}/tree/Org/layer.yaml`, "skill_secrets: [ACME_KEY, OTHER]\n");
    git(w.config, "init", "-q");
    // .gitignore скрывает .env только на старом месте — перенос отказан
    put(`${w.config}/.gitignore`, "local/\nlayers/tree/Org/skills/tool/.env\n");
    const before = snapshot(w.config);
    let r = w.run(["move", "tool", "--to", "workspace", "--yes"]);
    expectCode(r, 1);
    expect(r.out).toContain("НЕЛЬЗЯ: git конфигурации перестанет скрывать: layers/tree/skills/tool/.env");
    expect(snapshot(w.config)).toEqual(before);
    // Скрывает везде — переезжает с папкой
    put(`${w.config}/.gitignore`, "local/\n.env\n");
    r = w.run(["move", "tool", "--to", "workspace", "--yes"]);
    expectCode(r, 0);
    expect(r.out).toContain("перенести  layers/tree/Org/skills/tool → layers/tree/skills/tool");
    expect(r.out).toContain("вместе с папкой переезжают: .env");
    expect(r.out).toContain("layers/tree/Org/layer.yaml: skill_secrets ACME_KEY — skill их упоминает; вне Org miksy secret их не выдаст");
    expect(r.out).not.toContain("OTHER");
    expect(section(r.out, "Получат")).toBe("Other/p3");
    for (const f of ["SKILL.md", "scripts/run.sh", ".env"]) expect(existsSync(`${w.L}/tree/skills/tool/${f}`)).toBe(true);
    expect(existsSync(`${w.L}/tree/Org/skills`)).toBe(false);
    expect(existsSync(`${w.L}/tree/Org/layer.yaml`)).toBe(true);
  });

  test("тот же skill на новом уровне — старый убирается; другой с .env — замена отказана (.env не в бэкапе)", () => {
    const w = world();
    skill(`${w.L}/tree/Org/skills/tool`);
    skill(`${w.L}/tree/skills/tool`);
    let r = w.run(["move", "tool", "--to", "workspace", "--yes"]);
    expectCode(r, 0);
    expect(r.out).toContain("старое просто убирается");
    expect(existsSync(`${w.L}/tree/Org/skills/tool`)).toBe(false);
    skill(`${w.L}/tree/Org/skills/tool`);
    put(`${w.L}/tree/Org/skills/tool/SKILL.md`, "---\nname: tool\ndescription: другой\n---\n");
    r = w.run(["move", "tool", "--to", "workspace", "--replace", "--yes"]);
    expectCode(r, 1);
    expect(r.out).toContain("НЕЛЬЗЯ: в заменяемом layers/tree/skills/tool есть файлы, которые miksy не копирует в бэкап: layers/tree/skills/tool/.env");
  });
});

describe("12z: --dry-run, --yes, уровни", () => {
  test("--dry-run ничего не пишет; без терминала и без --yes — отказ", () => {
    const w = world();
    put(`${w.L}/tree/Org/p1/mcp/x.yaml`, DEF());
    const before = snapshot(w.config);
    const dry = w.run(["move", "x", "--to", "global", "--dry-run"]);
    expectCode(dry, 0);
    expect(dry.out).toContain("--dry-run: ничего не записано.");
    expect(snapshot(w.config)).toEqual(before);
    const no = w.run(["move", "x", "--to", "global"]);
    expectCode(no, 2);
    expect(no.err).toContain("--yes");
    expect(snapshot(w.config)).toEqual(before);
  });

  test("недопустимые уровни — как у adopt; --to без значения, --from = --to", () => {
    const w = world(["Org/p1"]);
    put(`${w.L}/tree/Org/mcp/x.yaml`, DEF());
    for (const [lv, text] of [["../x", "недопустимый уровень"], ["C:/x", "не путь на диске"], ["/abs", "не путь на диске"], ["Org/mcp", "зарезервированы"], ["Org\\p1", "не путь на диске"]]) {
      const r = w.run(["move", "x", "--to", lv, "--yes"]);
      expect([lv, r.code !== 0, said(r).includes(text)]).toEqual([lv, true, true]);
    }
    expectCode(w.run(["move", "x"]), 2);
    const same = w.run(["move", "x", "--from", "Org", "--to", "org", "--yes"]);
    expectCode(same, 2);
    expect(same.err).toContain("один и тот же уровень");
    const already = w.run(["move", "x", "--to", "Org", "--yes"]);
    expectCode(already, 1);
    expect(already.err).toContain("уже на уровне Org");
    expect(w.run(["move", "nope", "--to", "global", "--yes"]).err).toContain("нет в слоях конфигурации");
  });
});

describe("12z: сквозной — sync после переноса", () => {
  const names = (file: string) => existsSync(file) ? Object.keys(mcpEntries((readJsoncText(readFileSync(file, "utf8")) as Record<string, unknown>).mcp)).sort() : [];

  test("перенос вверх: там, где уровень покрывает, — тот же набор серверов; новые места получают", () => {
    const w = world();
    put(`${w.L}/tree/Org/mcp/x.yaml`, DEF());
    put(`${w.L}/tree/mcp/y.yaml`, "name: y\ncommand: ysrv\n");
    expectCode(w.run(["sync", "--all"]), 0);
    const file = (p: string) => join(w.ws, p, "opencode.json");
    expect([names(file("Org/p1")), names(file("Org/p2")), names(file("Other/p3"))]).toEqual([["x", "y"], ["x", "y"], ["y"]]);
    expectCode(w.run(["move", "x", "--to", "workspace", "--yes"]), 0);
    expectCode(w.run(["sync", "--all"]), 0);
    expect([names(file("Org/p1")), names(file("Org/p2")), names(file("Other/p3"))]).toEqual([["x", "y"], ["x", "y"], ["x", "y"]]);
    // И обратно вниз — Other/p3 теряет, остальные — как были
    expectCode(w.run(["move", "x", "--to", "Org", "--yes"]), 0);
    expectCode(w.run(["sync", "--all"]), 0);
    expect([names(file("Org/p1")), names(file("Org/p2")), names(file("Other/p3"))]).toEqual([["x", "y"], ["x", "y"], ["y"]]);
  });
});
