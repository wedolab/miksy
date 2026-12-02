// Круг 13a: добавки агентов становятся общими одним «да». miksy adopt --all: всё найденное у агентов — на уровень, где
// найдено (глобальное — global, из проекта — слой проекта); одна запись в форматах разных агентов — одно определение;
// разные — без терминала не переносятся (команда с --agent); секреты — в local/secrets.env и ссылкой; домашние skills
// агентов (кроме встроенных, от установщика наборов skills, с .env, тех, что даёт слой); оставленные в мастере — нет.
// После переноса sync заменяет исходные записи агентов записью miksy (отметка с отпечатком), правленые — нет; doctor чист
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cliFixture, expectCode, put, said } from "./helpers";
import { readJsoncText } from "../src/jsonc";
import { parseToml } from "../src/toml";
import { mcpEntries } from "../adapters/opencode/forms";
import { ADOPTED_DAYS, type Manifest } from "../src/manifest";
import { pruneAdopted } from "../src/adoptall";

// Значение, похожее на настоящий токен, — по частям: в исходнике теста целого нет
const TOKEN = ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");

function world() {
  const f = cliFixture({ agents: ["claude", "codex", "opencode"], projects: ["Org/p1", "Org/p2"] });
  const p1 = `${f.ws}/Org/p1`;
  const claudeJson = `${f.home}/.claude.json`;
  const codexToml = `${f.home}/.codex/config.toml`;
  const ocJson = `${f.home}/.config/opencode/opencode.json`;
  return { ...f, p1, claudeJson, codexToml, ocJson };
}
type W = ReturnType<typeof world>;
// Ручные серверы агентов: g — у всех троих (одно и то же в трёх форматах, с токеном), solo — только Claude, p — в проекте
function manual(w: W, opts: { codexDiffers?: boolean } = {}) {
  put(w.claudeJson, JSON.stringify({
    mcpServers: { g: { type: "stdio", command: "gsrv", args: ["--x"], env: { GH_TOKEN: TOKEN } }, solo: { type: "stdio", command: "solo-srv" } },
    projects: { [w.p1]: { mcpServers: { p: { type: "stdio", command: "psrv" } } } },
  }, null, 2));
  put(w.codexToml, `[mcp_servers.g]\ncommand = "gsrv"\nargs = [${opts.codexDiffers ? '"--y"' : '"--x"'}]\n\n[mcp_servers.g.env]\nGH_TOKEN = "${TOKEN}"\n`);
  put(w.ocJson, JSON.stringify({ mcp: { servers: { g: { type: "local", command: ["gsrv", "--x"], environment: { GH_TOKEN: TOKEN } } } } }, null, 2));
}
const claudeNames = (w: W) => { const d = JSON.parse(readFileSync(w.claudeJson, "utf8")); return { global: Object.keys(d.mcpServers ?? {}).sort(), p1: Object.keys(d.projects?.[w.p1]?.mcpServers ?? {}).sort() }; };
const codexNames = (w: W) => Object.keys((parseToml(readFileSync(w.codexToml, "utf8")) as { mcp_servers?: object }).mcp_servers ?? {}).sort();
const ocNames = (w: W) => Object.keys(mcpEntries((readJsoncText(readFileSync(w.ocJson, "utf8")) as { mcp?: unknown }).mcp)).sort();

describe("13a: adopt --all — список и перенос", () => {
  test("--dry-run: общий список по месту, ничего не пишет; без --yes без терминала — отказ", () => {
    const w = world();
    manual(w);
    const r = w.run(["adopt", "--all", "--dry-run"]);
    expectCode(r, 0);
    expect(r.out).toContain("Найдено у агентов: 3");
    expect(r.out).toMatch(/• MCP-сервер g — (claude, codex, opencode|[a-z, ]+); глобально → global\n {6}секреты → local\/secrets\.env \(в слое — ссылки\): GLOBAL_GH_TOKEN/);
    expect(r.out).toContain("• MCP-сервер solo — claude; глобально → global");
    expect(r.out).toContain("• MCP-сервер p — claude; проект Org/p1 → Org/p1");
    expect(r.out).toContain("--dry-run: ничего не записано.");
    expect(r.out).not.toContain(TOKEN);
    expect(existsSync(`${w.config}/layers/global/mcp`)).toBe(false);
    expect(existsSync(`${w.config}/local/secrets.env`)).toBe(false);
    const no = w.run(["adopt", "--all"]);
    expectCode(no, 2);
    expect(no.err).toContain("--yes");
    expect(existsSync(`${w.config}/layers/global/mcp`)).toBe(false);
  });

  test("--yes: всё по месту, секрет — в secrets.env и ссылкой; после sync у каждого агента одна запись, doctor чист", () => {
    const w = world();
    manual(w);
    const r = w.run(["adopt", "--all", "--yes"]);
    expectCode(r, 0);
    expect(readFileSync(`${w.config}/layers/global/mcp/g.yaml`, "utf8")).toContain("${GLOBAL_GH_TOKEN_TOKEN}");
    expect(readFileSync(`${w.config}/local/secrets.env`, "utf8")).toContain(`GLOBAL_GH_TOKEN_TOKEN=${TOKEN}`);
    expect(existsSync(`${w.config}/layers/global/mcp/solo.yaml`)).toBe(true);
    expect(existsSync(`${w.config}/layers/tree/Org/p1/mcp/p.yaml`)).toBe(true);
    expect(r.out).toContain("✓ MCP-сервер g → layers/global/mcp/g.yaml");
    expect(r.out).toContain("Дальше: miksy sync --all и miksy sync --global — исходные записи агентов sync заменит записями miksy");
    expect(r.out).toContain("Поднять выше (всей организации, всем проектам): miksy move <имя> --to <уровень>");
    expect(r.out).not.toContain(TOKEN);
    const g = w.run(["sync", "--global"]);
    expectCode(g, 0);
    expect(g.out).toMatch(/справка: запись Claude g заменена записью miksy — перенесено miksy adopt/);
    expectCode(w.run(["sync", "--all"]), 0);
    // Ровно одна запись каждого сервера у каждого агента, токена открытым текстом в файлах агентов нет
    expect(claudeNames(w)).toEqual({ global: ["g", "solo"], p1: ["p"] });
    expect(codexNames(w)).toEqual(["g", "solo"]);
    expect(ocNames(w)).toEqual(["g", "solo"]);
    for (const file of [w.claudeJson, w.codexToml, w.ocJson]) expect([file, readFileSync(file, "utf8").includes(TOKEN)]).toEqual([file, false]);
    // Отметки сработали и сняты; doctor — без «Добавлено агентами», adopt --all — пусто
    const m = JSON.parse(readFileSync(`${w.config}/local/state/manifest.json`, "utf8")) as Manifest;
    expect(m.adopted).toBeUndefined();
    const d = w.run(["doctor"]);
    expect(d.out).not.toContain("Добавлено агентами");
    expect(w.run(["adopt", "--all", "--dry-run"]).out).toContain("Добавок агентов нет");
    // Бэкап заменённого файла — есть
    expect(existsSync(`${w.config}/local/backups`)).toBe(true);
  }, 120000);

  test("исходную запись правили после adopt — sync её не заменяет (справка --take), отметка снята", () => {
    const w = world();
    put(w.claudeJson, JSON.stringify({ mcpServers: { solo: { type: "stdio", command: "solo-srv" } } }, null, 2));
    expectCode(w.run(["adopt", "--all", "--yes"]), 0);
    // Пользователь поправил свою запись до sync
    put(w.claudeJson, JSON.stringify({ mcpServers: { solo: { type: "stdio", command: "solo-srv", args: ["--mine"] } } }, null, 2));
    const r = w.run(["sync", "--global"]);
    expect(r.out).not.toContain("заменена записью miksy");
    expect(said(r)).toContain("--take solo");
    expect(JSON.parse(readFileSync(w.claudeJson, "utf8")).mcpServers.solo.args).toEqual(["--mine"]);
    expect((JSON.parse(readFileSync(`${w.config}/local/state/manifest.json`, "utf8")) as Manifest).adopted).toBeUndefined();
  }, 60000);

  test("разные определения у агентов: без терминала не переносятся — команда с --agent; остальное переносится", () => {
    const w = world();
    manual(w, { codexDiffers: true });
    const r = w.run(["adopt", "--all", "--yes"]);
    expectCode(r, 0);
    expect(r.out).toMatch(/• MCP-сервер g — .*: у агентов разные определения \(.*\) — не переношу; выберите сами: miksy adopt --global g --to global --agent <агент>/);
    expect(existsSync(`${w.config}/layers/global/mcp/g.yaml`)).toBe(false);
    expect(existsSync(`${w.config}/layers/global/mcp/solo.yaml`)).toBe(true);
    expect(r.out).toMatch(/Не перенесено \(1\):\n {2}MCP-сервер g \(глобально\)/);
  });

  test("в терминале — вопрос «чьё взять» только по разным; выбранное переносится, отметка — у агентов с тем же", () => {
    const w = world();
    manual(w, { codexDiffers: true });
    const { runCommand } = require("../src/commands");
    const saved = { ...process.env };
    Object.assign(process.env, { MIKSY_CONFIG: w.config, HOME: w.home, USERPROFILE: w.home });
    const asked: string[] = [];
    try {
      const code = runCommand("adopt", ["--all", "--yes"], { ask: { yes: () => true, choose: (q: string, o: { key: string }[]) => { asked.push(`${q} [${o.map((x) => x.key).join("/")}]`); return "claude"; }, line: () => null } });
      expect(code).toBe(0);
    } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
    expect(asked.length).toBe(1);
    expect(asked[0]).toMatch(/^MCP-сервер g \(глобально\): у агентов разные определения\. Чьё взять\? \[.*claude.*\/0\]$/);
    expect(readFileSync(`${w.config}/layers/global/mcp/g.yaml`, "utf8")).toContain("--x");
    const m = JSON.parse(readFileSync(`${w.config}/local/state/manifest.json`, "utf8")) as Manifest;
    expect(Object.keys(m.adopted ?? {}).filter((k) => k.endsWith("|global")).sort()).toEqual(["claude|global", "opencode|global"]);
  });

  test("оставленное в мастере («оставить у агента») adopt --all не трогает", () => {
    const w = world();
    manual(w);
    put(`${w.config}/local/state/setup.json`, JSON.stringify({ keep: ["mcp|global|solo"] }));
    const r = w.run(["adopt", "--all", "--dry-run"]);
    expect(r.out).toContain("ещё 1 вы раньше оставили у агентов");
    expect(r.out).not.toContain("MCP-сервер solo");
  });

  test("отметки старше срока снимаются", () => {
    const m: Manifest = { version: 1, targets: {}, adopted: {
      "claude|global": { old: { hash: "a", at: new Date(Date.now() - (ADOPTED_DAYS + 1) * 86400_000).toISOString() }, fresh: { hash: "b", at: new Date().toISOString() } },
      "codex|global": { old: { hash: "a", at: "2020-01-01T00:00:00.000Z" } },
    } };
    expect(pruneAdopted(m)).toBe(true);
    expect(m.adopted).toEqual({ "claude|global": { fresh: { hash: "b", at: m.adopted!["claude|global"].fresh.at } } });
    expect(pruneAdopted(m)).toBe(false);
  });

  test("--all — без пути, имени, --to и --agent", () => {
    const w = world();
    for (const args of [["--all", "x"], ["--all", "--to", "global"], ["--all", "--global"], ["--all", "--agent", "claude"]])
      expectCode(w.run(["adopt", ...args]), 2);
  });
});

describe("13a: домашние skills агентов", () => {
  test("свой — в global; встроенные агента, от установщика наборов skills, с .env, ссылки и то, что даёт слой, — нет", () => {
    const w = world();
    put(`${w.home}/.claude/skills/mine/SKILL.md`, "---\nname: mine\ndescription: d\n---\n");
    put(`${w.home}/.claude/skills/mine/run.sh`, "echo hi\n");
    // skills аккаунта claude.ai (Claude синхронизирует сам) и встроенные Codex (.system)
    put(`${w.home}/.claude/skills/synced/SKILL.md`, "---\nname: synced\ndescription: d\n---\n");
    put(`${w.home}/.codex/skills/.system/skill-creator/SKILL.md`, "---\nname: skill-creator\ndescription: d\n---\n");
    // Поставил установщик наборов skills (lock-файл) — обновляет его сам
    put(`${w.home}/.agents/skills/vendored/SKILL.md`, "---\nname: vendored\ndescription: d\n---\n");
    put(`${w.home}/.agents/.skill-lock.json`, JSON.stringify({ version: 3, skills: { vendored: { source: "x/y", sourceType: "github" } } }));
    // С ключом в папке — только вручную
    put(`${w.home}/.config/opencode/skills/keyed/SKILL.md`, "---\nname: keyed\ndescription: d\n---\n");
    put(`${w.home}/.config/opencode/skills/keyed/.env`, "A=1\n");
    // Имя, которое даёт слой домашним настройкам, — не добавка (конфликт первого sync)
    put(`${w.config}/layers/global/skills/layered/SKILL.md`, "---\nname: layered\ndescription: d\n---\n");
    put(`${w.home}/.claude/skills/layered/SKILL.md`, "---\nname: layered\ndescription: мой\n---\n");
    const dry = w.run(["adopt", "--all", "--dry-run"]);
    expectCode(dry, 0);
    expect(dry.out).toContain("• домашний skill mine — claude; домашняя папка skills → global");
    expect(dry.out).toMatch(/• домашний skill keyed — opencode; домашняя папка skills → global: не переношу — в папке файлы, похожие на секреты \(\.env\).*команда: miksy adopt --global keyed --to global/);
    for (const n of ["synced", "skill-creator", "vendored", "layered"]) expect([n, dry.out.includes(`skill ${n} `)]).toEqual([n, false]);
    const r = w.run(["adopt", "--all", "--yes"]);
    expectCode(r, 0);
    expect(readFileSync(`${w.config}/layers/global/skills/mine/run.sh`, "utf8")).toBe("echo hi\n");
    expect(existsSync(`${w.config}/layers/global/skills/keyed`)).toBe(false);
    // После sync --global своя копия у Claude — под учётом miksy; adopt --all её больше не видит. Своя папка на месте
    // skill слоя — конфликт первого sync (как раньше), не добавка
    const s = w.run(["sync", "--global"]);
    expectCode(s, 3);
    expect(s.out).toMatch(/skills\/layered\/SKILL\.md.*создан не miksy/);
    expect(s.out).not.toMatch(/skills\/mine\/.*создан не miksy/);
    expect(w.run(["adopt", "--all", "--dry-run"]).out).not.toContain("skill mine");
  }, 60000);

  test("adopt --global <skill> — домашний skill по одному", () => {
    const w = world();
    put(`${w.home}/.claude/skills/one/SKILL.md`, "---\nname: one\ndescription: d\n---\n");
    const r = w.run(["adopt", "--global", "one", "--to", "global", "--yes"]);
    expectCode(r, 0);
    expect(existsSync(`${w.config}/layers/global/skills/one/SKILL.md`)).toBe(true);
    writeFileSync(`${w.home}/.claude/skills/one/SKILL.md`, "---\nname: one\ndescription: d\n---\n");
  });
});

// Круг 13b: Codex читает и прежнее место пользовательских skills — ~/.codex/skills (вместе с ~/.agents/skills; одно
// имя в обеих — обе копии видны). doctor и adopt смотрят обе; запись miksy — только .agents/skills; перенесённую из
// ~/.codex/skills копию следующий sync --global убирает в бэкап (если не менялась), иначе у Codex две копии
describe("13b: Codex — ~/.codex/skills", () => {
  const sk = (dir: string, text = "d") => put(`${dir}/SKILL.md`, `---\nname: x\ndescription: ${text}\n---\n`);
  const codex = () => cliFixture({ agents: ["codex"], projects: ["Org/p1"] });

  test("видна в doctor и adopt --all; переносится в global; sync убирает копию в бэкап; .system — нет", () => {
    const f = codex();
    sk(`${f.home}/.codex/skills/legacy`);
    sk(`${f.home}/.codex/skills/.system/skill-creator`);
    expect(f.run(["doctor"]).out).toMatch(/Глобальные skills не от miksy \(1\): ~\/\.codex\/skills\/legacy/);
    const dry = f.run(["adopt", "--all", "--dry-run"]);
    expect(dry.out).toContain("• домашний skill legacy — codex; домашняя папка skills → global");
    expect(dry.out).toMatch(/копию в .*\.codex\/skills\/legacy следующий sync уберёт \(бэкап будет\) — иначе у codex две копии/);
    expect(dry.out).not.toContain("skill-creator");
    expectCode(f.run(["adopt", "--all", "--yes"]), 0);
    expect(existsSync(`${f.config}/layers/global/skills/legacy/SKILL.md`)).toBe(true);
    const plan = f.run(["sync", "--global", "--dry-run"]);
    expect(plan.out).toMatch(/справка: skill legacy из ~\/\.codex\/skills\/legacy будет убран — перенесён miksy adopt/);
    expect(existsSync(`${f.home}/.codex/skills/legacy/SKILL.md`)).toBe(true);
    const s = f.run(["sync", "--global"]);
    expectCode(s, 0);
    expect(s.out).toMatch(/справка: skill legacy из ~\/\.codex\/skills\/legacy убран — перенесён miksy adopt, бэкап — в local\/backups/);
    expect(existsSync(`${f.home}/.codex/skills/legacy`)).toBe(false);
    expect(existsSync(`${f.home}/.agents/skills/legacy/SKILL.md`)).toBe(true);
    expect(existsSync(`${f.home}/.codex/skills/.system/skill-creator/SKILL.md`)).toBe(true);
    expect(readdirSync(`${f.config}/local/backups`, { recursive: true }).map(String).some((p) => p.replaceAll("\\", "/").endsWith(".codex/skills/legacy/SKILL.md"))).toBe(true);
    expect((JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8")) as Manifest).adoptedDirs).toBeUndefined();
    expect(f.run(["doctor"]).out).not.toMatch(/legacy/);
  }, 60000);

  test("одно имя в обеих папках: одинаковые — одна строка с пометкой, перенос; копия в ~/.codex/skills — убрана", () => {
    const f = codex();
    sk(`${f.home}/.agents/skills/x`);
    sk(`${f.home}/.codex/skills/x`);
    const dry = f.run(["adopt", "--all", "--dry-run"]);
    expect(dry.out.match(/• домашний skill x /g)?.length).toBe(1);
    expect(dry.out).toMatch(/у codex две копии \(.*\.agents\/skills\/x, .*\.codex\/skills\/x\) — он показывает обе/);
    expectCode(f.run(["adopt", "--all", "--yes"]), 0);
    expectCode(f.run(["sync", "--global"]), 0);
    expect(existsSync(`${f.home}/.codex/skills/x`)).toBe(false);
    expect(existsSync(`${f.home}/.agents/skills/x/SKILL.md`)).toBe(true);
  }, 60000);

  test("одно имя в обеих папках, разные: без терминала не переносится; в терминале — выбор копии по папке", () => {
    const f = codex();
    sk(`${f.home}/.agents/skills/x`, "новый");
    sk(`${f.home}/.codex/skills/x`, "старый");
    const r = f.run(["adopt", "--all", "--yes"]);
    expect(r.out).toMatch(/• домашний skill x — codex; домашняя папка skills → global: копии разные/);
    expect(existsSync(`${f.config}/layers/global/skills/x`)).toBe(false);
    const { runCommand } = require("../src/commands");
    const saved = { ...process.env };
    Object.assign(process.env, { MIKSY_CONFIG: f.config, HOME: f.home, USERPROFILE: f.home });
    const labels: string[] = [];
    try {
      expect(runCommand("adopt", ["--all", "--yes"], { ask: { yes: () => true, choose: (_q: string, o: { key: string; label: string }[]) => { labels.push(...o.map((x) => `${x.key}:${x.label}`)); return o.find((x) => x.label.includes(".codex"))!.key; }, line: () => null } })).toBe(0);
    } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
    expect(labels.filter((l) => /^\d:codex \(/.test(l)).length).toBe(2);
    expect(readFileSync(`${f.config}/layers/global/skills/x/SKILL.md`, "utf8")).toContain("старый");
    // Выбрана копия из ~/.codex/skills: её следующий sync уберёт; другая (в .agents/skills) — место miksy, конфликт первого sync
    expect(Object.keys((JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8")) as Manifest).adoptedDirs ?? {}).length).toBe(1);
  }, 60000);

  test("копию правили после adopt — sync её не трогает (справка); без отметки — справка doctor о второй копии", () => {
    const f = codex();
    sk(`${f.home}/.codex/skills/legacy`);
    expectCode(f.run(["adopt", "--global", "legacy", "--to", "global", "--yes"]), 0);
    sk(`${f.home}/.codex/skills/legacy`, "правка");
    const s = f.run(["sync", "--global"]);
    expect(s.out).toMatch(/справка: skill legacy в ~\/\.codex\/skills\/legacy изменён после переноса adopt — не трогаю; у Codex две копии/);
    expect(existsSync(`${f.home}/.codex/skills/legacy/SKILL.md`)).toBe(true);
    // Отметка снята; дальше — справка doctor (как и для копии, которую положили сами)
    expect(f.run(["doctor"]).out).toMatch(/Вторые копии skills \(1\):\n {2}Codex: skill legacy — и в ~\/\.codex\/skills\/legacy \(не от miksy\): Codex покажет две копии/);
  }, 60000);
});
