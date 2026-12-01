// Запуск сервера команды (круг 12s): miksy mcp <агент> <место> <сервер> со справкой запуска <сервер>.team.json
// (src/launch.ts: team). Определение — из файла команды при каждом запуске: хеш не тот, что одобрен, — не запускается;
// ссылки ${ИМЯ} и ${ИМЯ:-значение} раскрываются из окружения, которое агент дал серверу (как у Claude); каталог
// запуска — папка проекта (Claude запускает серверы .mcp.json там же). Здесь же — поиск команды на машине (sync: можно
// ли передать сервер) и строка показа сервера для вопроса и doctor
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { expandDef, teamVars } from "./teamdef";
import { ENGINE } from "./load";
import { bridgeEnv } from "./vars";
import { readTeamFile, teamHash, type TeamServer, type Which } from "./teammcp";
import { shown } from "./trust";
import { windowsBash } from "./shim";
import type { Os } from "./types";

const EXTS = (env: Record<string, string | undefined>) => (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);

// Команда на машине: bash на Windows — Git for Windows и т. п. (не System32\bash.exe — это WSL); с путём — от каталога
// запуска; иначе — по PATH. null — не найдена
export function resolveCommand(cmd: string, cwd: string, os: Os, env: Record<string, string | undefined> = process.env): string | null {
  if (os === "windows" && /^bash(\.exe)?$/i.test(cmd)) return windowsBash(env);
  if (/[\\/]/.test(cmd)) {
    const p = isAbsolute(cmd) ? cmd : join(cwd, cmd);
    if (existsSync(p)) return p;
    if (os === "windows") for (const e of EXTS(env)) if (existsSync(p + e)) return p + e;
    return null;
  }
  const path = env.PATH ?? env.Path ?? "";
  return Bun.which(cmd, { PATH: path, cwd }) ?? null;
}
export const commandOn = (os: Os): Which => (cmd, cwd) => resolveCommand(cmd, cwd, os);

// Какие переменные окружения получит сервер (только имена): у HTTP — куда уйдут их значения (круг 12v)
const hostOf = (u: string) => u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#][\s\S]*$/, "").replace(/^[\s\S]*@/, "");
export const teamVarsText = (d: import("./adapter").TeamDef): string => {
  const vars = teamVars(d).map(shown).join(", ");
  return d.url !== undefined ? `отправит на ${shown(hostOf(d.url))}: значения переменных ${vars}` : `из окружения: ${vars}`;
};

// Что выполнится — для вопроса и doctor: команда и аргументы целиком, у env и заголовков — только имена
export function teamLine(s: TeamServer): string {
  if (!s.def) return `${s.file}: MCP ${shown(s.name)}: не передаётся — ${s.why}`;
  const d = s.def;
  // Какие переменные окружения пользователя сервер получит (ссылки в url, заголовках, env, args и переданные как есть) —
  // только имена; у HTTP — куда уйдут их значения (круг 12v: осознанное «да»)
  const vars = teamVars(d).length ? [teamVarsText(d)] : [];
  const what = d.url !== undefined
    ? [`HTTP ${shown(d.url)}`, ...(d.headers ? [`заголовки: ${Object.keys(d.headers).map(shown).join(", ")}`] : []), ...vars]
    : [`${shown(d.command)}${d.args?.length ? " " + shown(d.args) : ""}`, ...(d.env ? [`env: ${Object.keys(d.env).map(shown).join(", ")}`] : []),
      ...vars, ...(d.cwd ? [`каталог: ${shown(d.cwd)}`] : [])];
  return `${s.file}: MCP ${shown(s.name)}: ${what.join("; ")}`;
}

// Строка командной строки cmd.exe для .cmd/.bat (Windows): аргументы в кавычках, % — вне кавычек с ^; кавычку и
// перевод строки внутри аргумента cmd не передаёт
function cmdLine(argv: string[]): string | null {
  const out: string[] = [];
  for (const a of argv) {
    if (/["\r\n]/.test(a)) return null;
    if (/^[A-Za-z0-9_\-.:\\/=+,@]+$/.test(a)) { out.push(a); continue; }
    out.push(`"${a.replace(/(\\+)$/, "$1$1").replace(/%/g, '"^%"')}"`);
  }
  return out.join(" ");
}

type Refuse = (why: string) => Promise<number>;

export async function runTeam(file: string, server: string, refuse: Refuse): Promise<number> {
  let spec: { source?: unknown; reader?: unknown; hash?: unknown; dir?: unknown };
  try { spec = JSON.parse(readFileSync(file, "utf8")); } catch { spec = {}; }
  const { source, reader, hash, dir } = spec;
  if (typeof source !== "string" || typeof reader !== "string" || typeof hash !== "string" || typeof dir !== "string")
    return refuse(`запуск MCP-сервера ${server} записан не полностью — выполните miksy sync в папке проекта`);
  const rel = relative(dir, source).replaceAll("\\", "/");
  let found: ReturnType<typeof readTeamFile>[string] | undefined;
  try { found = readTeamFile(reader, source, rel)[server]; }
  catch { return refuse(`MCP-сервер ${server} из ${rel} команды проекта не запущен: файл не читается или не разбирается. Когда команда его исправит — miksy sync ${dir}`); }
  if (!found || "why" in found) return refuse(`MCP-сервер ${server}: команда проекта убрала его из ${rel} или выключила — он не запущен. Убрать его у агента: miksy sync ${dir}`);
  if (teamHash(server, found) !== hash)
    return refuse(`MCP-сервер ${server}: команда проекта изменила его в ${rel} после вашего решения — miksy не запускает изменённый без нового «да». Посмотреть и решить: miksy trust ${dir}`);
  const { def, missing } = expandDef(found, process.env);
  if (missing.length)
    return refuse(`MCP-сервер ${server} (${rel} команды проекта) не запущен: не задана переменная окружения ${missing.join(", ")} — задайте её там, откуда запускаете агента, и перезапустите его`);
  const os: Os = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  // HTTP с заголовком со ссылкой (круг 12v): мост miksy — stdio для агента, запросы на сервер с заголовками. Значения —
  // окружением моста ({env:…}), не аргументами (их видно в списке процессов); прокси и TLS-переменные сбрасываются, как
  // у обёрток моста слоёв; Bun — без .env и bunfig.toml каталога запуска
  if (def.url !== undefined) {
    const env: Record<string, string | undefined> = { ...process.env };
    for (const k of Object.keys(env)) if (bridgeEnv(k)) delete env[k];
    const args = ["--no-env-file", `--config=${join(ENGINE, "src", "bridge.bunfig.toml")}`, join(ENGINE, "src", "bridge.ts"), "--name", server,
      "--label", found.url!.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#][\s\S]*$/, "").replace(/^[\s\S]*@/, ""),
      "--auth-hint", `проверьте значения переменных окружения ${teamVars(found).join(", ") || "сервера"} (их берёт сервер команды из ${rel})`];
    env.MIKSY_TEAM_URL = def.url;
    args.push("--url", "{env:MIKSY_TEAM_URL}");
    Object.entries(def.headers ?? {}).forEach(([k, v], i) => { env[`MIKSY_TEAM_H${i}`] = v; args.push("--header", `${k}={env:MIKSY_TEAM_H${i}}`); });
    const child = spawn(process.execPath, args, { stdio: "inherit", cwd: dirname(file), env, windowsHide: true });
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
    return await new Promise<number>((done) => child.on("exit", (code) => done(code ?? 1)).on("error", (e) => { process.stderr.write(`miksy: мост MCP-сервера ${server} не запущен: ${e.message}\n`); done(1); }));
  }
  const cwd = def.cwd ? resolve(dir, def.cwd) : dir;
  const exe = resolveCommand(def.command!, cwd, os);
  if (!exe) return refuse(`MCP-сервер ${server} (${rel} команды проекта) не запущен: команды ${def.command} на этой машине нет${os === "windows" && /^bash(\.exe)?$/i.test(def.command!) ? " (нужен bash из Git for Windows; System32\\bash.exe — это WSL)" : ""}`);
  const env = { ...process.env, ...(def.env ?? {}) };
  const args = def.args ?? [];
  let child;
  if (os === "windows" && /\.(cmd|bat)$/i.test(exe)) {
    const line = cmdLine([exe, ...args]);
    if (line === null) return refuse(`MCP-сервер ${server} (${rel} команды проекта) не запущен: аргумент с кавычкой или переводом строки не передать через ${exe}`);
    child = spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { stdio: "inherit", cwd, env, windowsVerbatimArguments: true, windowsHide: true });
  } else child = spawn(exe, args, { stdio: "inherit", cwd, env, windowsHide: true });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
  return await new Promise<number>((done) => child.on("exit", (code) => done(code ?? 1)).on("error", (e) => { process.stderr.write(`miksy: MCP-сервер ${server} не запущен: ${e.message}\n`); done(1); }));
}
