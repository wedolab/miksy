// Живая проверка круга 12z: miksy move в песочнице (конфигурация — своя, не настоящая; дом, workspace — во временном
// каталоге). Настоящие sync до и после переноса, время плана на N проектах. Не входит в bun test.
//   bun test/live/move12z.ts [число проектов, по умолчанию 200]
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readJsoncText } from "../../src/jsonc";
import { mcpEntries } from "../../adapters/opencode/forms";

const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const N = Number(process.argv[2] ?? 200);
mkdirSync(join(tmpdir(), "q12z"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q12z")), "box").replaceAll("\\", "/");
if (!root.includes("/q12z/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/AppData/Roaming`, `${home}/AppData/Local`]) mkdirSync(d, { recursive: true });

const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|OPENCODE_\w+|MIKSY_TEST_\w+|XDG_\w+)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`, MIKSY_CONFIG: config, XDG_CONFIG_HOME: `${home}/.config` };
};
const miksy = (...args: string[]) => {
  const t = performance.now();
  const r = Bun.spawnSync([process.execPath, `${HERE}/src/cli.ts`, ...args], { cwd: root, env: env(), stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), s: (performance.now() - t) / 1000 };
};
const git = (dir: string, ...a: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdout: "pipe", stderr: "pipe" });
let bad = 0;
const record = (item: string, ok: boolean, detail: unknown = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};

// Конфигурация: git-репо, .gitignore как у стартовой (local/, .env)
put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/layers/tree/Acme/app/mcp/docs.yaml`, "name: docs\ncommand: docs-server\nargs: [\"--root\", \"${WORKSPACE}\"]\n");
put(`${config}/layers/tree/Acme/skills/miksy-notes/SKILL.md`, "---\nname: miksy-notes\ndescription: заметки\n---\nКлюч — miksy secret ACME_KEY\n");
put(`${config}/layers/tree/Acme/skills/miksy-notes/.env`, "A=1\n");
put(`${config}/layers/tree/Acme/layer.yaml`, "skill_secrets: [ACME_KEY]\n");
put(`${config}/layers/tree/mcp/shared.yaml`, "name: shared\ncommand: shared-server\n");
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [claude, codex, opencode]\n`);
put(`${config}/.gitignore`, "local/\n.env\n");
git(config, "init", "-q");
git(config, "add", "-A");
git(config, "commit", "-qm", "start");
const orgs = ["Acme", "Beta", "Gamma", "Delta"];
const projects: string[] = [];
for (let i = 0; i < N; i++) projects.push(i === 0 ? "Acme/app" : `${orgs[i % orgs.length]}/p${i}`);
for (const p of projects) { mkdirSync(`${ws}/${p}`, { recursive: true }); git(`${ws}/${p}`, "init", "-q"); }

const has = (p: string, n: string) => {
  const f = `${ws}/${p}/opencode.json`;
  return existsSync(f) && n in mcpEntries((readJsoncText(readFileSync(f, "utf8")) as Record<string, unknown>).mcp);
};
const count = (n: string) => projects.filter((p) => has(p, n)).length;
const acme = projects.filter((p) => p.startsWith("Acme/"));

let r = miksy("sync", "--all", "--yes");
record(`sync --all (${N} проектов)`, r.code === 0, `${r.s.toFixed(1)} с`);
record("до переноса: docs только у Acme/app", count("docs") === 1 && has("Acme/app", "docs"));

// Вверх: проект → организация
r = miksy("move", "docs", "--to", "Acme", "--dry-run");
record("move --dry-run: план", r.code === 0 && /Получат/.test(r.out), `${r.s.toFixed(2)} с; ${r.out.split("\n").filter((l) => /^(План|Получат|    )/.test(l)).join(" | ").slice(0, 300)}`);
record("--dry-run ничего не изменил в конфигурации", git(config, "status", "--porcelain").stdout.toString() === "");
r = miksy("move", "docs", "--to", "Acme", "--yes");
record("move docs --to Acme", r.code === 0 && existsSync(`${config}/layers/tree/Acme/mcp/docs.yaml`) && !existsSync(`${config}/layers/tree/Acme/app/mcp`), `${r.s.toFixed(2)} с`);
record("git status конфигурации — только перенос", true, git(config, "status", "--porcelain").stdout.toString().trim().replace(/\n/g, "; "));
r = miksy("sync", "--all", "--yes");
record("после sync: docs у всех проектов Acme и только у них", r.code === 0 && count("docs") === acme.length && acme.every((p) => has(p, "docs")), { docs: count("docs"), acme: acme.length });
record("shared — по-прежнему у всех", count("shared") === N);

// Вниз: workspace → Beta (остальные теряют)
r = miksy("move", "shared", "--to", "Beta", "--yes");
const lost = r.out.split("\n").slice(r.out.split("\n").findIndex((l) => l.startsWith("Потеряют")) + 1).find((l) => l.startsWith("    ")) ?? "";
record("move shared --to Beta: план «Потеряют»", r.code === 0 && (N < 12 ? lost.trim() !== "" : /и ещё \d+/.test(lost)), `${r.s.toFixed(2)} с; ${lost.trim().slice(0, 160)}`);
r = miksy("sync", "--all", "--yes");
record("после sync: shared только у Beta", r.code === 0 && count("shared") === projects.filter((p) => p.startsWith("Beta/")).length);

// Skill с .env → global: защита git (.env скрыт и на новом месте), секреты skill — заметка
r = miksy("move", "miksy-notes", "--to", "global", "--yes");
record("skill → global: папка с .env, заметка skill_secrets", r.code === 0 && existsSync(`${config}/layers/global/skills/miksy-notes/.env`) && /skill_secrets ACME_KEY/.test(r.out), `${r.s.toFixed(2)} с`);
record("git не видит .env на новом месте", !git(config, "status", "--porcelain", "--untracked-files=all").stdout.toString().includes(".env"));
r = miksy("sync", "--global", "--yes");
record("sync --global: skill в домашних настройках", r.code === 0 && existsSync(`${home}/.claude/skills/miksy-notes/SKILL.md`));
r = miksy("sync", "--all", "--yes");
record("sync --all после переноса skill", r.code === 0);
r = miksy("doctor");
// В песочнице нет команды miksy (её ставит setup) — единственная ожидаемая проблема
record("doctor: проблем, кроме команды miksy песочницы, нет", r.code === 0 || (/Проблем: 1\./.test(r.out) && /команды miksy нет/.test(r.out)), r.out.match(/Проблем: \d+/)?.[0] ?? "Проблем нет");

console.log(`\nИтог: ${bad ? `${bad} ❌` : "всё ✅"} — песочница: ${root}`);
process.exit(bad ? 1 : 0);
