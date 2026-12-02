import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, RenderedFile } from "../../src/adapter";
import { deliver, type Launcher, nativeServers } from "../../src/launch";
import { skillFileFlags, skillFiles } from "../../src/skillfiles";
import type { McpServer } from "../../src/types";
import { gitStatusOf } from "../../src/sync";
import { mcpTables, parseToml, tomlValue } from "../../src/toml";
import { currentGlobal, currentProject, instructionFile, readConfig } from "./current";
import { keepOwn, pathKey } from "../../src/paths";
import { homePath, shownPath } from "../../src/agentdirs";
import { teamCollection } from "../../src/git";
import { shimPath, shimState } from "../../src/shim";
import { splitInstructions } from "../../src/instructions";
import { adoptCodexTable } from "./adopt";
import { codexTrust } from "./trust";
import { entryDef, readCodexToml, teamHeaders } from "./teammcp";

export const HEADER = (layers: string[]) =>
  `<!-- Сгенерировано miksy (слои: ${layers.join(" → ")}). Не править вручную — изменения вносить в конфигурацию miksy (слои). -->`;

// Секреты: stdio — обёртка, HTTP — http_headers_helper (строка-команда; Windows — через %COMSPEC%);
// секрет в URL — мост
export function nativeMcp(s: McpServer, launch?: Launcher): Record<string, unknown> | null {
  const special = s.agents?.codex;
  if (special === "skip") return null;
  const d = deliver(s, launch, "helper");
  const base: Record<string, unknown> =
    // Переносимая форма: Codex очищает окружение сервера (на Windows нет и HOME) — MIKSY_CONFIG, если задан, нужен miksy mcp;
    // серверу команды (круг 12s) — и переменные, на которые ссылается его определение
    d.kind === "stdio" ? { command: d.command, args: d.args, ...(d.portable && { env_vars: ["MIKSY_CONFIG", ...(s.team?.env ?? [])] }) }
    : d.kind === "helper" ? { url: d.url, http_headers_helper: d.helper }
    : s.url ? { url: s.url, ...(s.headers && { http_headers: s.headers }) }
    : { command: s.command, args: s.args ?? [], ...(s.env && { env: s.env }) };
  return special ? { ...base, ...special.raw } : base;
}
// Таблица MCP-серверов в config.toml (глобальном и проекта)
export const MCP_TABLE = "mcp_servers";

export const codex: Adapter = {
  id: "codex",
  mcpTable: MCP_TABLE,
  title: "Codex",
  detect: { commands: ["codex"], dirs: [".codex"] },
  program: { name: "Codex", commands: ["codex"] },
  // CODEX_HOME (проверено вживую 0.163–0.164, круг 12m): AGENTS.md, config.toml с доверием проектов, .env и skills — из
  // этой папки, ~/.codex не читается; ~/.agents/skills — по-прежнему. Папки нет — Codex не запускается
  configDir: { env: "CODEX_HOME", parts: { ".codex": "" } },
  homeSkillsDir: ".agents/skills",
  // Прежнее место пользовательских skills — $CODEX_HOME/skills: Codex по-прежнему читает его (host_roots.rs: «Deprecated user
  // skills location, kept for backward compatibility»), вместе с ~/.agents/skills; одно имя в обеих — обе копии видны
  // (дубли отсекаются по пути). .system — встроенные Codex, отдельный корень (точка в начале — не берётся). Круг 13b
  homeSkillsAlso: [".codex/skills"],
  teamImport: true,
  trust: codexTrust,
  teamScan: {
    roots: [".agents", ".codex"],
    priority: { ".agents/skills": 0 },
    nonstandard: [{ id: ".agents/<имя>", rx: /^\.agents\/(?!skills\/)[^/]+$/ }, { id: ".codex/skills", rx: /^\.codex\/skills\/[^/]+$/ }],
  },
  collections: [".agents/skills", ".codex/skills"],
  // Командная коллекция в .agents/skills — skills проекта в .codex/skills (render ниже)
  skillsFallback: { from: ".agents/skills", to: ".codex/skills" },
  restore: {
    everCopied: [".codex/config.toml", ".codex/AGENTS.md", ".codex/AGENTS.override.md", ".agents/skills"],
    // Вход; сессии, история, логи, снимки оболочки, служебные кэши и номера
    notRestored: [
      ".codex/auth.json",
      ".codex/sessions", ".codex/archived_sessions", ".codex/history.jsonl", ".codex/log", ".codex/logs",
      ".codex/shell_snapshots", ".codex/tmp", ".codex/cache", ".codex/version.json", ".codex/models_cache.json",
      ".codex/internal_storage.json",
    ],
  },
  adoptGlobal: adoptCodexTable,
  skillDirs: [".agents/skills", ".codex/skills"],
  // Круг 12r (вживую, 0.163 Mac и 0.164 Windows): в .agents/skills — и глубже (<группа>/<подгруппа>/<имя>), skill — по папке
  // при любом name (и с пробелами). .codex/skills вглубь не проверялся — считается как .agents/skills (один разбор)
  skillsDeep: [".agents/skills", ".codex/skills"],
  skillNames: "any",
  homeConfig: [".codex/config.toml", ".codex/AGENTS.md", ".codex/AGENTS.override.md", ".agents/skills"],
  // node_repl заводит само приложение Codex (computer use), это не пользовательский сервер
  internalMcp: ["node_repl"],
  nativeMcp,
  // Командный .codex/config.toml (круг 12s): Codex читает его сам (при доверии проекту) — серверы из него получают
  // остальные агенты, сам Codex от miksy — ничего
  teamMcp: { files: [".codex/config.toml"], read: readCodexToml },
  entryDef,
  teamHeaders,
  httpSecrets: "helper",
  projectMcp: "portable",
  knownDirs: (machine) => Object.keys(readConfig(homePath(machine, "codex", ".codex/config.toml")).projects ?? {}),
  current: (target, machine) => target.scope === "global"
    ? currentGlobal(machine.home, homePath(machine, "codex", ".codex"))
    : currentProject(target.dir, machine.home, machine.os, homePath(machine, "codex", ".codex")),

  render(cfg, target, machine, ctx) {
    const files: RenderedFile[] = [];
    const warnings: string[] = [];
    const advice: string[] = [];
    const isGlobal = target.scope === "global";
    const body = cfg.instructions.map(({ item }) => readFileSync(item.path, "utf8").trim()).join("\n\n");

    if (cfg.instructions.length) {
      if (isGlobal) {
        const selected = instructionFile(homePath(machine, "codex", ".codex"));
        if (selected?.endsWith("/AGENTS.override.md")) {
          warnings.push(`инструкции codex: ${shownPath(selected, machine.home)} перекрывает AGENTS.md — инструкции не записаны`);
        } else {
          files.push({ base: "home", path: ".codex/AGENTS.md", mode: "own", block: true, content: `${HEADER(cfg.layers)}\n\n${body}\n` });
        }
      }
    }

    let skillsDir = ".agents/skills";
    try { if (!isGlobal && cfg.skills.length && teamCollection(target.dir, skillsDir)) skillsDir = ".codex/skills"; }
    catch (e) { warnings.push(`${(e as Error).message} — skills Codex не записаны`); skillsDir = ""; }
    for (const { item } of skillsDir ? cfg.skills : []) {
      for (const f of skillFiles(item, warnings)) {
        files.push({ base: isGlobal ? "home" : "project", path: `${skillsDir}/${item.name}/${f.rel}`,
          mode: "own", content: f.content, ...skillFileFlags(item, f) });
      }
    }

    const servers = nativeServers(cfg.mcp, "codex", nativeMcp, ctx?.launch, warnings);
    const scripts = () => files.push(...(ctx?.launch?.files() ?? []));
    if (isGlobal) {
      // macOS, Linux: Codex вне терминала (приложение, расширение IDE) PATH оболочки не получает, а MCP проектов
      // запускает команда miksy (miksy mcp). Codex дописывает окружение из $CODEX_HOME/.env (${PATH} в нём
      // раскрывается) — блок miksy с каталогом команды. Windows: PATH пользователя из реестра есть у всех программ
      const shim = shimPath(machine.home, machine.os);
      const dir = shim.slice(0, shim.lastIndexOf("/"));
      // В .env бывают ключи: файл со своими строками пользователя miksy не меняет (запись сохранила бы его копию в
      // бэкапах) — doctor подсказывает строку
      if (machine.os !== "windows" && ["current", "legacy"].includes(shimState(shim))) {
        const line = `PATH="${dir}:\${PATH}"`;
        const env = homePath(machine, "codex", ".codex/.env");
        const shown = shownPath(env, machine.home);
        let foreign = false;
        try {
          const parts = splitInstructions(readFileSync(env, "utf8"));
          foreign = !parts.block && /\S/.test(parts.before + parts.after);
        } catch { /* файла нет; повреждённые маркеры — блок miksy ниже, apply скажет */ }
        if (/["$`\\\r\n]/.test(dir)) advice.push(`Codex вне терминала (приложение, IDE) может не найти команду miksy: каталог ${dir} содержит " $ \` или \\ — в ${shown} не записан`);
        else if (foreign) advice.push(`Codex вне терминала (приложение, IDE) может не найти команду miksy, которой запускаются MCP-серверы проектов: ${shown} — ваш файл, miksy его не меняет. Допишите в него строку: ${line}`);
        else files.push({ base: "home", path: ".codex/.env", mode: "own", block: true, content: line + "\n" });
      }
      if (Object.keys(servers).length)
        files.push({ base: "home", path: ".codex/config.toml", mode: "merge", format: "toml", key: [MCP_TABLE], data: servers });
      scripts();
    } else if (body || Object.keys(servers).length || keepOwn(ctx, join(target.dir, ".codex/config.toml"))) {
      const path = ".codex/config.toml";
      let tracked: boolean | string;
      try {
        tracked = gitStatusOf(target.dir, [path]).tracked.length > 0;
      } catch (e) {
        tracked = (e as Error).message; // сбой git — не пишем, как и в отслеживаемый файл
      }
      if (typeof tracked === "string") {
        warnings.push(`${tracked} — инструкции и MCP codex не записаны`);
      } else if (tracked) {
        warnings.push(`${path} отслеживается git проекта — это файл команды; инструкции и MCP codex не записаны`);
      } else if (handMade(target.dir, path, ctx?.ownedFiles ?? [])) {
        // Файл сделан вручную (не miksy, не в git; круг 12t): серверы — таблицами по имени, правила — ключом
        // developer_instructions, если его там нет (свой у пользователя — остаётся, справка); остальное не трогается
        files.push({ base: "project", path, mode: "merge", format: "toml", key: [MCP_TABLE], data: servers,
          ...(body && { fields: { developer_instructions: { value: body, title: "инструкции Codex (developer_instructions)" } } }) });
        scripts();
      } else {
        const content = `# Сгенерировано miksy. Не править вручную — изменения вносить в конфигурацию miksy (слои).\n`
          + (body ? `developer_instructions = ${tomlValue(body)}\n\n` : "") + mcpTables(MCP_TABLE, servers);
        parseToml(content);
        files.push({ base: "project", path, mode: "own", content, mcp: { format: "toml", key: MCP_TABLE } });
        scripts();
      }
    }
    return { files, warnings, ...(advice.length && { advice }) };
  },
};

// .codex/config.toml проекта сделан вручную (круг 12t): есть, не в учёте miksy и без шапки miksy (файл miksy без учёта —
// после «забыть» — узнаёт ядро, как раньше)
function handMade(dir: string, path: string, owned: string[]): boolean {
  const abs = join(dir, path);
  if (!existsSync(abs) || owned.some((f) => pathKey(f) === pathKey(abs))) return false;
  try { return !readFileSync(abs, "utf8").replace(/^﻿/, "").startsWith("# Сгенерировано miksy"); } catch { return false; }
}
