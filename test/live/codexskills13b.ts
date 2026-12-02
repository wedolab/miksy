// Живая проверка круга 13b: какие домашние skills видит Codex — ~/.agents/skills и прежнее место $CODEX_HOME/skills.
// Песочница во временном каталоге (дом, CODEX_HOME, конфигурация miksy — свои); Codex — app-server, метод skills/list
// (без модели и входа). До переноса: обе папки видны, одно имя в обеих — две копии. Затем miksy adopt --all --yes и
// sync --global: копии из ~/.codex/skills убраны, у Codex по одной. Не входит в bun test.
//   bun test/live/codexskills13b.ts
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = resolve(import.meta.dir, "..", "..").replaceAll("\\", "/");
const BUN = process.execPath.replaceAll("\\", "/");
mkdirSync(join(tmpdir(), "q13b"), { recursive: true });
const root = join(realpathSync(join(tmpdir(), "q13b")), "box").replaceAll("\\", "/");
if (!root.includes("/q13b/")) throw new Error("unsafe sandbox path");
rmSync(root, { recursive: true, force: true });
const home = `${root}/home`, ws = `${root}/work`, config = `${root}/config`;
const put = (p: string, s: string) => { mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); writeFileSync(p, s); };
for (const d of [home, `${home}/.codex`, `${home}/AppData/Roaming`, `${home}/AppData/Local`, `${ws}/p1`]) mkdirSync(d, { recursive: true });
Bun.spawnSync(["git", "init", "-q", `${ws}/p1`]);
const env = (): Record<string, string> => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of Object.keys(e)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE)_|^(CLAUDE_CONFIG_DIR|CODEX_HOME|MIKSY_CONFIG|MIKSY_TEST_\w+|XDG_\w+)$/i.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, APPDATA: `${home}/AppData/Roaming`, LOCALAPPDATA: `${home}/AppData/Local`, CODEX_HOME: `${home}/.codex`, MIKSY_CONFIG: config };
};
let bad = 0;
const record = (item: string, ok: boolean, detail: unknown = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "✅" : "❌"} ${item}${detail === "" ? "" : ": " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const skill = (dir: string, d: string) => put(`${dir}/SKILL.md`, `---\nname: ${dir.split("/").pop()}\ndescription: ${d}\n---\nТекст.\n`);
skill(`${home}/.codex/skills/legacy`, "прежнее место");
skill(`${home}/.agents/skills/fresh`, "новое место");
skill(`${home}/.codex/skills/dup`, "одно и то же");
skill(`${home}/.agents/skills/dup`, "одно и то же");

// Codex app-server: initialize → initialized → skills/list (строки JSON)
async function skillsList(): Promise<{ name: string; path: string; scope: string }[]> {
  const p = Bun.spawn(["codex", "app-server"], { cwd: `${ws}/p1`, env: env(), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const send = (o: unknown) => { p.stdin.write(JSON.stringify(o) + "\n"); p.stdin.flush(); };
  const reader = p.stdout.getReader();
  let buf = "";
  const waitFor = async (id: number, ms = 60000): Promise<any> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const nl = buf.indexOf("\n");
      if (nl >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); try { const m = JSON.parse(line); if (m.id === id) return m; } catch { /* не JSON */ } continue; }
      const r = await Promise.race([reader.read(), Bun.sleep(500).then(() => null)]);
      if (r && !r.done) buf += new TextDecoder().decode(r.value);
      if (r?.done) break;
    }
    throw new Error(`нет ответа на ${id}`);
  };
  try {
    send({ method: "initialize", id: 1, params: { clientInfo: { name: "miksy-live", title: null, version: "0.1" }, capabilities: null } });
    await waitFor(1);
    send({ method: "initialized" });
    send({ method: "skills/list", id: 2, params: { cwds: [`${ws}/p1`], forceReload: true } });
    const r = await waitFor(2);
    if (r.error) throw new Error(JSON.stringify(r.error));
    return (r.result?.data ?? []).flatMap((d: any) => d.skills ?? []).map((s: any) => ({ name: s.name, path: String(s.path).replaceAll("\\", "/"), scope: s.scope }));
  } finally { p.kill(); }
}
// Только песочница: на Windows Codex берёт ~/.agents/skills из настоящего профиля (dirs::home_dir — не HOME/USERPROFILE),
// такие пути не выводятся и не проверяются
const user = (l: { name: string; path: string; scope: string }[]) => l.filter((s) => s.scope === "user" && s.path.startsWith(root + "/")).map((s) => `${s.name} ← ${s.path.includes("/.codex/skills/") ? "~/.codex/skills" : s.path.includes("/.agents/skills/") ? "~/.agents/skills" : s.path}`).sort();

const before = await skillsList();
// ~/.agents/skills песочницы Codex видит, если домашний каталог для него — HOME (macOS, Linux)
const agentsSeen = user(before).includes("fresh ← ~/.agents/skills");
if (!agentsSeen) console.log("❓ ~/.agents/skills песочницы Codex не видит (Windows: домашний каталог — из профиля, не из HOME/USERPROFILE) — проверка этой папки на Mac");
record("до переноса: Codex видит skills из $CODEX_HOME/skills", user(before).includes("legacy ← ~/.codex/skills"), user(before));
if (agentsSeen) record("до переноса: одно имя в обеих — две копии", user(before).filter((s) => s.startsWith("dup ")).length === 2, user(before).filter((s) => s.startsWith("dup ")));
record("системные (.system) — scope system", before.some((s) => s.scope === "system"), before.filter((s) => s.scope === "system").map((s) => s.name));

put(`${config}/map.yaml`, "global:\n  - { use: global }\nlayers: []\n");
put(`${config}/layers/global/layer.yaml`, "exclude: [skill.miksy]\n");
put(`${config}/local/machine.yaml`, `workspace: ${ws}\nagents: [codex]\nagent_dirs: { codex: ${home}/.codex }\n`);
const miksy = (...a: string[]) => { const r = Bun.spawnSync([BUN, `${HERE}/src/cli.ts`, ...a], { cwd: root, env: env(), stdout: "pipe", stderr: "pipe", stdin: "ignore" }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }; };
let r = miksy("adopt", "--all", "--yes");
record("adopt --all --yes", r.code === 0 && existsSync(`${config}/layers/global/skills/legacy/SKILL.md`), r.out.split("\n").filter((l) => /^✓|две копии|уберёт/.test(l.trim())).map((l) => l.trim()).join(" | "));
r = miksy("sync", "--global");
record("sync --global: копии из ~/.codex/skills убраны", r.code === 0 && !existsSync(`${home}/.codex/skills/legacy`) && !existsSync(`${home}/.codex/skills/dup`), (r.out.match(/справка: skill [^\n]*/g) ?? []).map((l) => l.replace(/, бэкап.*/, "")).join("; "));
const after = await skillsList();
if (agentsSeen) record("после: каждый skill у Codex один раз, из ~/.agents/skills", ["dup", "fresh", "legacy"].every((n) => user(after).filter((s) => s.startsWith(`${n} `)).length === 1 && user(after).includes(`${n} ← ~/.agents/skills`)), user(after));
else record("после: из ~/.codex/skills у Codex ничего", !user(after).some((s) => s.includes("~/.codex/skills")), user(after));

console.log(`\nИтог: ${bad ? `${bad} ❌` : "всё ✅"} — песочница: ${root}`);
process.exit(bad ? 1 : 0);
