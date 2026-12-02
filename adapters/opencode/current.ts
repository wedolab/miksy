// Что opencode видит сейчас из ручных конфигов — для сравнения с тем, что сгенерирует miksy.
import { slash } from "../../src/paths";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { CurrentState } from "../../src/adapter";
import { readJsoncText } from "../../src/jsonc";
import { mcpEntries, serverOn } from "./forms";

// JSONC-толерантное чтение (комментарии, концевые запятые, BOM) — общий разбор src/jsonc.ts (круг 11y); не разобрать — {}
export function readJsonc(path: string): Record<string, any> {
  if (!existsSync(path)) return {};
  try { return readJsoncText(readFileSync(path, "utf8")); } catch { return {}; }
}

// Конфиги opencode в каталоге: root/opencode.json(.jsonc) и .opencode/opencode.json — все сливаются
export function configsOf(dir: string): { path: string; cfg: Record<string, any> }[] {
  return ["opencode.json", "opencode.jsonc", join(".opencode", "opencode.json")]
    .map((rel) => {
      const path = slash(join(dir, rel));
      return { path, cfg: existsSync(path) ? readJsonc(path) : null };
    })
    .filter((c): c is { path: string; cfg: Record<string, any> } => c.cfg !== null);
}

// Ссылки instructions из конфигов: локальные файлы (не glob, не URL); относительные — от каталога конфига
function instructionRefs(configs: { path: string; cfg: Record<string, any> }[], home: string): string[] {
  const out: string[] = [];
  for (const { path, cfg } of configs)
    for (const ref of (cfg.instructions ?? []) as string[]) {
      if (!ref || /[*?[]/.test(ref) || /^https?:/.test(ref)) continue;
      const p = ref.startsWith("~") ? join(home, ref.slice(1)) : isAbsolute(ref) ? ref : join(dirname(path), ref);
      if (existsSync(p) && statSync(p).isFile()) out.push(slash(p));
    }
  return out;
}

// Обе формы (круг 12y: mcp.servers.<имя> и прежняя mcp.<имя>; одно имя в обеих — новая); выключенные — нет
function serversOf(configs: { path: string; cfg: Record<string, any> }[]): CurrentState["mcp"] {
  const mcp: CurrentState["mcp"] = {};
  for (const { path, cfg } of configs)
    for (const [name, { def, legacy }] of Object.entries(mcpEntries(cfg.mcp)))
      if (serverOn(def, legacy)) mcp[name] = { source: path, def };
  return mcp;
}

// dir — папка настроек opencode (XDG_CONFIG_HOME/opencode; src/agentdirs.ts), по умолчанию ~/.config/opencode
export function currentGlobal(home: string, dir = join(home, ".config", "opencode")): CurrentState {
  const configs = configsOf(dir);
  const instructionFiles: string[] = [];
  const md = slash(join(dir, "AGENTS.md"));
  const claude = slash(join(home, ".claude", "CLAUDE.md"));
  if (existsSync(md)) instructionFiles.push(md);
  else if (existsSync(claude)) instructionFiles.push(claude); // Claude-совместимость: запасной глобальный файл
  instructionFiles.push(...instructionRefs(configs, home));
  return { instructionFiles, mcp: serversOf(configs) };
}

// Как у claude/codex: глобальные источники сравниваются отдельно, проектный снимок — только файлы проекта
export function currentProject(dir: string, home: string): CurrentState {
  const configs = configsOf(dir);
  const instructionFiles: string[] = [];
  const agents = slash(join(dir, "AGENTS.md"));
  const claude = slash(join(dir, "CLAUDE.md"));
  if (existsSync(agents)) instructionFiles.push(agents);
  else if (existsSync(claude)) instructionFiles.push(claude); // Claude-совместимость (если нет AGENTS.md)
  instructionFiles.push(...instructionRefs(configs, home));
  return { instructionFiles, mcp: serversOf(configs) };
}
