// Круг 12t: файл агента, сделанный пользователем (не miksy и не в git), — объединять, а не «конфликт». Та же запись —
// под учёт; то же имя с другим содержимым — остаётся его, справка и sync --take; повтор сервера miksy под другим именем —
// справка и sync --drop; остальное в файле не трогается. Только временные каталоги и настоящий git
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { cliFixture, expectCode, put, said } from "./helpers";
import { parseToml } from "../src/toml";
import { readJsoncText } from "../src/jsonc";

const genv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: genv(), stdin: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
// Серверы слоя workspace: web (HTTP), tool (команда), other (у пользователя будет своё с тем же именем)
function world(agents: string[]) {
  const f = cliFixture({ agents });
  const app = `${f.ws}/Org/p1`;
  put(`${app}/README.md`, "app\n");
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "c");
  put(`${f.config}/layers/tree/mcp/web.yaml`, "name: web\nurl: https://example.com/mcp\n");
  put(`${f.config}/layers/tree/mcp/tool.yaml`, "name: tool\ncommand: tool-x\nargs: [run, fast]\n");
  put(`${f.config}/layers/tree/mcp/other.yaml`, "name: other\ncommand: ours-cmd\n");
  const sync = (...extra: string[]) => {
    const r = f.run(["sync", app, ...extra]);
    expect(r.code, said(r)).toBe(0);
    expect(r.out, said(r)).not.toContain("КОНФЛИКТ");
    return r;
  };
  return { ...f, app, sync };
}

const CODEX_USER = `model = "gpt-x"
# мой комментарий

[mcp_servers.mine]
command = "my-tool"

[mcp_servers.web]
url = "https://example.com/mcp"

[mcp_servers.other]
command = "theirs-cmd"

[mcp_servers.toolcopy]
command = "tool-x"
args = ["run", "fast"]
`;

describe("12t: Codex — .codex/config.toml проекта, сделанный вручную", () => {
  test("пп. 1–4: то же — под учёт, другое — остаётся (справка), повтор — справка; правила дописаны; остальное как было", () => {
    const w = world(["codex"]);
    const file = `${w.app}/.codex/config.toml`;
    put(file, CODEX_USER);
    const r = w.sync();
    const text = readFileSync(file, "utf8");
    const doc = parseToml(text);
    // Своё пользователя — как было, по тексту
    expect(text).toContain(`model = "gpt-x"\n# мой комментарий\n`);
    expect(text).toContain(`[mcp_servers.mine]\ncommand = "my-tool"\n`);
    expect(doc.mcp_servers.other).toEqual({ command: "theirs-cmd" });
    expect(doc.mcp_servers.toolcopy).toEqual({ command: "tool-x", args: ["run", "fast"] });
    // Серверы miksy: web — принят (один), tool — дописан; правила — ключом до первой таблицы
    expect(doc.mcp_servers.web).toEqual({ url: "https://example.com/mcp" });
    expect(text.match(/^\["?mcp_servers"?\."?web"?\]/gm)?.length).toBe(1);
    expect(doc.mcp_servers.tool).toEqual({ command: "tool-x", args: ["run", "fast"] });
    expect(doc.developer_instructions).toContain("# workspace");
    expect(text.indexOf("developer_instructions")).toBeLessThan(text.indexOf("[mcp_servers"));
    // Справки — с полной командой
    expect(r.out).toContain("Ваши записи в файлах агентов — miksy их не меняет");
    expect(r.out).toMatch(/Codex: у вас свой other в .*config\.toml, он отличается от сервера слоя workspace \(поля: command\) — оставляю ваш; заменить на вариант miksy: miksy sync "?[^"]*Org\/p1"? --agent codex --take other/);
    expect(r.out).toMatch(/Codex: ваша запись toolcopy в .*config\.toml повторяет tool \(сервер слоя workspace\), который miksy уже даёт Codex — убрать её: miksy sync .* --agent codex --drop toolcopy/);
    // Вопрос о доверии Codex — о файле пользователя без записей miksy (те, что этот sync взял и дописал, — не в нём)
    expect(r.out).toContain(".codex/config.toml: MCP mine:");
    expect(r.out).not.toContain(".codex/config.toml: MCP web:");
    expect(r.out).not.toContain(".codex/config.toml: MCP tool:");
    expectCode(w.run(["trust", w.app, "--confirm"]), 0);
    // Повторный sync — ни правок, ни строк
    const r2 = w.sync();
    expect(r2.out, said(r2)).not.toContain("Ваши записи");
    expect(r2.out).not.toContain("блок TOML");
    expect(r2.out).not.toContain("Нужно решение пользователя о доверии");
    expect(readFileSync(file, "utf8")).toBe(text);
    // doctor — всегда
    const d = w.run(["doctor"]);
    expect(d.out, said(d)).toContain("Ваши записи в файлах агентов — miksy их не меняет (2)");
  });

  test("--take и --drop: заменить своё вариантом miksy, убрать повтор; удаление из слоя и clean — только своё", () => {
    const w = world(["codex"]);
    const file = `${w.app}/.codex/config.toml`;
    put(file, CODEX_USER);
    w.sync();
    w.sync("--take", "other");
    expect(parseToml(readFileSync(file, "utf8")).mcp_servers.other).toEqual({ command: "ours-cmd", args: [] });
    w.sync("--drop", "toolcopy");
    expect(parseToml(readFileSync(file, "utf8")).mcp_servers.toolcopy).toBeUndefined();
    const none = w.sync("--drop", "mine");
    expect(none.out).toContain("--drop mine: в файлах агентов нет вашей записи mine");
    expect(parseToml(readFileSync(file, "utf8")).mcp_servers.mine).toEqual({ command: "my-tool" });
    // Убрали web из слоя — принятая запись уходит, свои пользователя остаются
    put(`${w.config}/layers/tree/mcp/web.yaml`, "name: web2\nurl: https://example.com/other\n");
    w.sync();
    const doc = parseToml(readFileSync(file, "utf8"));
    expect(doc.mcp_servers.web).toBeUndefined();
    expect(doc.mcp_servers.mine).toEqual({ command: "my-tool" });
    // clean — убирает только своё: таблицы и правила miksy; файл пользователя остаётся
    expectCode(w.run(["clean", w.app]), 0);
    const left = readFileSync(file, "utf8");
    const ld = parseToml(left);
    expect(ld.developer_instructions).toBeUndefined();
    expect(Object.keys(ld.mcp_servers).sort()).toEqual(["mine"]);
    expect(left).toContain(`model = "gpt-x"\n# мой комментарий\n`);
  });

  test("свои developer_instructions — остаются, справка; --take developer_instructions — правила miksy", () => {
    const w = world(["codex"]);
    const file = `${w.app}/.codex/config.toml`;
    put(file, `developer_instructions = "мои правила"\n\n[mcp_servers.mine]\ncommand = "my-tool"\n`);
    const r = w.sync();
    expect(parseToml(readFileSync(file, "utf8")).developer_instructions).toBe("мои правила");
    expect(r.out).toMatch(/Codex: у вас свои инструкции Codex \(developer_instructions\) в .*config\.toml — правила слоёв в них не попадут; заменить на правила miksy: miksy sync .* --agent codex --take developer_instructions/);
    w.sync("--take", "developer_instructions");
    expect(parseToml(readFileSync(file, "utf8")).developer_instructions).toContain("# workspace");
    // Теперь это правила miksy: правило в слое изменилось — sync обновляет их
    put(`${w.config}/layers/tree/instructions/00.md`, "# workspace v2\n");
    w.sync();
    expect(parseToml(readFileSync(file, "utf8")).developer_instructions).toContain("# workspace v2");
  });

  test("файл в git — не трогается; файл miksy — как раньше; испорченный — конфликт с понятной строкой", () => {
    const w = world(["codex"]);
    const file = `${w.app}/.codex/config.toml`;
    put(file, `[mcp_servers.team]\ncommand = "team-cmd"\n`);
    git(w.app, "add", ".codex/config.toml");
    git(w.app, "commit", "-q", "-m", "team");
    const r = w.sync();
    expect(r.out).toContain("отслеживается git проекта — это файл команды");
    expect(readFileSync(file, "utf8")).toBe(`[mcp_servers.team]\ncommand = "team-cmd"\n`);
    git(w.app, "rm", "-q", "--cached", ".codex/config.toml");
    git(w.app, "commit", "-q", "-m", "untrack");
    put(file, "[mcp_servers.x\nbroken");
    const b = w.run(["sync", w.app]);
    expect(b.code, said(b)).toBe(3);
    expect(b.out).toContain("файл не разбирается как TOML — miksy его не меняет; исправьте файл и повторите sync");
    expect(readFileSync(file, "utf8")).toBe("[mcp_servers.x\nbroken");
    // Файла нет — свой файл miksy целиком, как раньше
    const w2 = world(["codex"]);
    w2.sync();
    expect(readFileSync(`${w2.app}/.codex/config.toml`, "utf8")).toStartWith("# Сгенерировано miksy");
  });
});

describe("12t: JSON — Claude (local scope), opencode (проект), Antigravity (глобально)", () => {
  test("Claude: ~/.claude.json projects.<путь>.mcpServers — те же пп. 1–3", () => {
    const w = world(["claude"]);
    const cj = `${w.home}/.claude.json`;
    const key = w.app;
    // Пользователь (claude mcp add) завёл свои до miksy: web — то же, что у miksy (другой порядок ключей), other —
    // другое, toolcopy — повтор tool
    put(cj, JSON.stringify({ projects: { [key]: { mcpServers: { web: { url: "https://example.com/mcp", type: "http" }, other: { type: "stdio", command: "theirs-cmd", args: [] }, toolcopy: { type: "stdio", command: "tool-x", args: ["run", "fast"] } } } } }, null, 2));
    const r = w.sync();
    expect(r.out, said(r)).not.toContain("у вас свой web");
    const s = JSON.parse(readFileSync(cj, "utf8")).projects[key].mcpServers;
    expect(s.other).toEqual({ type: "stdio", command: "theirs-cmd", args: [] });
    expect(s.tool).toBeDefined();
    expect(r.out).toContain("Claude: у вас свой other в");
    expect(r.out).toMatch(/Claude: ваша запись toolcopy в .* повторяет tool \(сервер слоя workspace\)/);
    w.sync("--drop", "toolcopy");
    expect(JSON.parse(readFileSync(cj, "utf8")).projects[key].mcpServers.toolcopy).toBeUndefined();
    w.sync("--take", "other");
    expect(JSON.parse(readFileSync(cj, "utf8")).projects[key].mcpServers.other.command).toBe("ours-cmd");
  });

  // Та же по смыслу, но с полями, которых у miksy нет: переписать — потерять их; запись остаётся, справка их называет
  test("лишние поля: Codex startup_timeout_sec и opencode timeout — запись не тронута, справка; без них — под учёт", () => {
    const c = world(["codex"]);
    const file = `${c.app}/.codex/config.toml`;
    const user = `[mcp_servers.web]\nurl = "https://example.com/mcp"\nstartup_timeout_sec = 30\n`;
    put(file, user);
    const r = c.sync();
    expect(parseToml(readFileSync(file, "utf8")).mcp_servers.web).toEqual({ url: "https://example.com/mcp", startup_timeout_sec: 30 });
    expect(r.out).toMatch(/Codex: у вас свой web в .*config\.toml — у него есть поля, которых нет у сервера слоя workspace: startup_timeout_sec; оставляю ваш, заменить на вариант miksy: miksy sync .* --agent codex --take web/);
    c.sync("--take", "web");
    expect(parseToml(readFileSync(file, "utf8")).mcp_servers.web).toEqual({ url: "https://example.com/mcp" });

    const o = world(["opencode"]);
    const oc = `${o.app}/opencode.json`;
    put(oc, JSON.stringify({ mcp: { web: { type: "remote", url: "https://example.com/mcp", timeout: 5000 }, tool: { command: ["tool-x", "run", "fast"], type: "local" } } }, null, 2));
    const r2 = o.sync();
    const doc = readJsoncText(readFileSync(oc, "utf8"));
    expect(doc.mcp.web).toEqual({ type: "remote", url: "https://example.com/mcp", timeout: 5000 });
    expect(r2.out).toContain("opencode: у вас свой web в");
    expect(r2.out).toContain("у него есть поля, которых нет у сервера слоя workspace: timeout");
    // tool — тот же, без лишних полей (другой порядок ключей) — под учёт, без справки
    expect(r2.out).not.toContain("свой tool");
    // (круг 12y: та же по смыслу запись прежней формы переносится в новую — mcp.servers)
    expect({ old: doc.mcp.tool, now: doc.mcp.servers.tool }).toEqual({ old: undefined, now: { type: "local", command: ["tool-x", "run", "fast"] } });
  });

  test("opencode: свой opencode.json проекта — серверы дописаны, свои остаются, повтор — справка", () => {
    const w = world(["opencode"]);
    const file = `${w.app}/opencode.json`;
    put(file, `{\n  // мой конфиг\n  "$schema": "https://opencode.ai/config.json",\n  "mcp": {\n    "other": { "type": "local", "command": ["theirs-cmd"] },\n    "toolcopy": { "type": "local", "command": ["tool-x", "run", "fast"] }\n  }\n}\n`);
    const r = w.sync();
    const doc = readJsoncText(readFileSync(file, "utf8"));
    expect(readFileSync(file, "utf8")).toContain("// мой конфиг");
    expect(doc.mcp.other).toEqual({ type: "local", command: ["theirs-cmd"] });
    expect(doc.mcp.servers.web).toBeDefined();
    expect(r.out).toContain("opencode: у вас свой other в");
    expect(r.out).toContain("opencode: ваша запись toolcopy в");
    const r2 = w.sync();
    expect(r2.out).not.toContain("Ваши записи");
  });

  test("Antigravity глобально: повтор сервера слоя под другим именем — --drop с копией файла", () => {
    const f = cliFixture({ agents: ["antigravity"] });
    put(`${f.config}/layers/global/mcp/tool.yaml`, "name: tool\ncommand: tool-x\nargs: [run]\n");
    const file = `${f.home}/.gemini/config/mcp_config.json`;
    put(file, JSON.stringify({ mcpServers: { mytool: { command: "tool-x", args: ["run"] }, keep: { command: "k" } } }, null, 2));
    const r = f.run(["sync", "--global"]);
    expect(r.code, said(r)).toBe(0);
    expect(r.out).toMatch(/Antigravity: ваша запись mytool в .* повторяет tool .* --global --agent antigravity --drop mytool/);
    expectCode(f.run(["sync", "--global", "--drop", "mytool"]), 0);
    const s = JSON.parse(readFileSync(file, "utf8")).mcpServers;
    expect(s.mytool).toBeUndefined();
    expect(s.keep).toEqual({ command: "k" });
    expect(s.tool).toBeDefined();
    expect(existsSync(file)).toBe(true);
  });
});
