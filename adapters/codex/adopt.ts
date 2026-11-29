import { readFileSync } from "node:fs";
import type { Machine } from "../../src/types";
import { emptyState, sha, type Manifest } from "../../src/manifest";
import { pathKey } from "../../src/paths";
import { definitionHash, parseToml, splitToml } from "../../src/toml";
import { backup } from "../../src/backup";
import { protectedBy } from "../../src/git";
import { guard } from "../../src/bounds";
import { ensurePrivateLocal } from "../../src/secretfiles";
import { homePath, homeRoots } from "../../src/agentdirs";

// adopt передаёт только выбранное имя, сам общий файл не переписывает.
export function adoptCodexTable(manifest: Manifest, machine: Machine, name: string, expected: unknown, dryRun = false) {
  const file = homePath(machine, "codex", ".codex/config.toml");
  guard(file, ...homeRoots(machine, "codex"));
  if (protectedBy(file)) throw new Error("Codex config отслеживается git — таблица не может перейти во владение miksy");
  const text = readFileSync(file, "utf8"), doc = parseToml(text), parts = splitToml("mcp_servers", text);
  if (!doc.mcp_servers?.[name] || definitionHash(doc.mcp_servers[name]) !== definitionHash(expected))
    throw new Error("Codex: исходная таблица изменилась после чтения — повторите adopt");
  const prev = manifest.targets["codex|global"] ?? emptyState();
  const old = prev.toml?.[pathKey(file)];
  if (old && !old.definitions && sha(parts.block) !== old.hash) throw new Error("Codex: прежний блок изменён — сначала восстановите его по бэкапу, затем повторите adopt");
  if (dryRun) return;
  ensurePrivateLocal();
  backup(file);
  const definitions = old?.definitions ?? Object.fromEntries((old?.names ?? []).map((n) => [n, definitionHash(parts.servers[n])]));
  (prev.toml ??= {})[pathKey(file)] = { hash: sha(parts.block), names: [...new Set([...(old?.names ?? []), name])],
    definitions: { ...definitions, [name]: definitionHash(doc.mcp_servers[name]) } };
  manifest.targets["codex|global"] = prev;
}
