import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, RenderContext, RenderedFile } from "../../src/adapter";
import { deliver, type Launcher, nativeServers } from "../../src/launch";
import { skillFileFlags, skillFiles } from "../../src/skillfiles";
import type { McpServer } from "../../src/types";
import { parts, serverSecrets } from "../../src/vars";
import { configsOf, currentGlobal, currentProject } from "./current";
import { miksyOpencodeJson } from "./mark";
import { opencodeFileStdio, opencodeMajor, opencodeV1 } from "./version";
import { isServer, MCP_V1, MCP_V2, mcpEntries, sameMeaning, toV2 } from "./forms";
import { readJsoncText } from "../../src/jsonc";
import { entryDef, readOpencodeConfig, teamHeaders, teamUrl } from "./teammcp";
import { teamCollection } from "../../src/git";
import { miksyExcludeLines } from "../../src/apply";

export const HEADER = (layers: string[]) =>
  `<!-- Сгенерировано miksy (слои: ${layers.join(" → ")}). Не править вручную — изменения вносить в конфигурацию miksy (слои). -->`;

// Секреты: stdio — обёртка (command: [путь]); HTTP — {file:путь} файла секрета в заголовке
// (файл обязан существовать: иначе opencode не стартует вовсе); секрет в URL — мост.
// Windows, opencode 2.1+ (круг 13d): stdio — {file:путь} в environment и command, без обёртки: cmd.exe обёртки жил бы всю
// сессию. Только конфиг машины и непереносимые цели (в файле проекта — miksy mcp), значения без пробелов по краям
// (fileSecrets: opencode их обрезает), путь файла без { и }. На macOS и Linux обёртка уступает место серверу (exec) — как есть
export const fileStdio = (launch?: Launcher) =>
  !!launch && !launch.portable && launch.os === "windows" && !/[{}]/.test(launch.secretsDir) && opencodeFileStdio();
export const stdioByFile = (s: McpServer, launch?: Launcher) =>
  !s.url && !!s.fileSecrets && serverSecrets(s).length > 0 && fileStdio(launch);
export function nativeMcp(s: McpServer, launch?: Launcher): Record<string, unknown> | null {
  const special = s.agents?.opencode;
  if (special === "skip") return null;
  if (stdioByFile(s, launch)) {
    const f = (v: string) => parts(v).map((x) => (typeof x === "string" ? x : `{file:${launch!.secretPath(x.secret)}}`)).join("");
    const base = { type: "local", command: [f(s.command!), ...(s.args ?? []).map(f)], ...(s.env && { environment: Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, f(v)])) }) };
    return special ? { ...base, ...special.raw } : base;
  }
  const d = deliver(s, launch, "file");
  const base: Record<string, unknown> =
    d.kind === "stdio" ? { type: "local", command: [d.command, ...d.args] }
    : d.kind === "file" ? { type: "remote", url: d.url, headers: d.headers }
    : s.url ? { type: "remote", url: s.url, ...(s.headers && { headers: s.headers }) }
    : { type: "local", command: [s.command, ...(s.args ?? [])], ...(s.env && { environment: s.env }) };
  return special ? { ...base, ...special.raw } : base;
}

// Кандидаты конфига opencode: корневые (чужие — merge поимённо) и .opencode/ (только командные)
const ROOT_CONFIGS = ["opencode.json", "opencode.jsonc"];

// Наш ли проектный opencode.json — по учёту miksy, а не по содержимому: метка в файле
// не отличает свой файл без instructions от чужого и чужой с меткой от своего
// pathKey, а не samePath: битая ссылка на пути (.opencode → удалённый каталог) не роняет рендер,
// а даёт логический ключ; запись по такому пути отвергнет ядро (конфликт цели)
import { fold, pathKey, slash } from "../../src/paths";
import { homePath } from "../../src/agentdirs";
const isOwned = (abs: string, ctx?: RenderContext) =>
  !!ctx?.ownedFiles.some((f) => fold(pathKey(f)) === fold(pathKey(abs)));

export const opencode: Adapter = {
  id: "opencode",
  title: "opencode",
  detect: { commands: ["opencode"], dirs: [".config/opencode"] },
  program: { name: "opencode", commands: ["opencode"] },
  programMajor: opencodeMajor,
  programNote: (exe, shown) => (opencodeMajor(exe) === 1 ? `opencode ${shown} — версия 1.x: обновите opencode. Пока здесь 1.x, MCP-серверы miksy пишет в прежней форме opencode (mcp.<имя>), после обновления sync перепишет их в новую (mcp.servers.<имя>)` : null),
  // XDG_CONFIG_HOME (проверено вживую 2.1.4, круг 12m): настройки — из <папка>/opencode (opencode.json, AGENTS.md,
  // skills), ~/.config/opencode не читается. Данные и журнал — по XDG_DATA_HOME, от неё не зависят
  configDir: { env: "XDG_CONFIG_HOME", parts: { ".config/opencode": "opencode" } },
  envVars: [
    { name: "OPENCODE_CONFIG", title: "opencode", over: (h) => join(h, ".config", "opencode") },
    { name: "OPENCODE_CONFIG_DIR", title: "opencode", over: (h) => join(h, ".config", "opencode") },
  ],
  homeSkillsDir: ".config/opencode/skills",
  collections: [".opencode/skills"],
  teamScan: { roots: [".opencode"], priority: { ".opencode/skills": 2, ".opencode/skill": 3 }, commands: "\\.opencode\\/commands?" },
  ownFile: (path, text) => /(^|\/)opencode\.json$/.test(slash(path)) && miksyOpencodeJson(text),
  restore: {
    everCopied: [".config/opencode/opencode.json", ".config/opencode/opencode.jsonc", ".config/opencode/AGENTS.md", ".config/opencode/skills"],
    // Зависимости плагинов (ставит сам; состояние opencode — вне ~/.config/opencode)
    notRestored: [".config/opencode/node_modules"],
  },
  // Проверено вживую (2026-10-10): проектные skills читает из .agents, .claude (Claude-совместимость),
  // .opencode/skills и .opencode/skill; .codex/.gemini — нет. Skill, который он уже видит в .claude/skills или
  // .agents/skills (положил другой агент), к себе не копируется — общее правило (src/placement.ts; круг 12r)
  skillDirs: [".agents/skills", ".claude/skills", ".opencode/skills", ".opencode/skill"],
  // Круг 12r (вживую, 2.1.4 Mac, /api/skill сервиса): во всех каталогах — и глубже, id skill — имя папки, name любой
  skillsDeep: [".agents/skills", ".claude/skills", ".opencode/skills", ".opencode/skill"],
  skillNames: "any",
  homeConfig: [".config/opencode/opencode.json", ".config/opencode/opencode.jsonc", ".config/opencode/AGENTS.md", ".config/opencode/skills"],
  nativeMcp,
  // Командные конфиги opencode в проекте (круг 12s): opencode читает их сам — серверы передаются остальным агентам
  teamMcp: { files: ["opencode.json", "opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc"], read: readOpencodeConfig },
  entryDef,
  teamUrl,
  teamHeaders,
  sameOwn: sameMeaning,
  // Проверено вживую (2.0.32, фаза 2в): opencode.json и каталоги skills всех родительских каталогов
  // сливаются и в git-проекте (одноимённое — ближний); относительный instructions (.opencode/miksy.md)
  // читается только из каталога сессии — правила наследованием не приходят, нужна полная цепочка
  inherits: () => ({ skills: true, mcp: true }),
  httpSecrets: "file",
  stdioFile: fileStdio,
  projectMcp: "portable",

  // opencode не хранит реестр проектов — каталоги берём из лога запусков
  knownDirs(machine) {
    const log = join(machine.home, ".local", "share", "opencode", "log", "opencode.log");
    if (!existsSync(log)) return [];
    const dirs = new Set<string>();
    for (const m of readFileSync(log, "utf8").matchAll(/message="creating instance" directory="([^"]*)"/g))
      dirs.add(slash(m[1].replaceAll("\\\\", "\\")));
    return [...dirs];
  },

  current: (target, machine) =>
    target.scope === "global" ? currentGlobal(machine.home, homePath(machine, "opencode", ".config/opencode")) : currentProject(target.dir, machine.home),

  render(cfg, target, machine, ctx) {
    const files: RenderedFile[] = [];
    const warnings: string[] = [];
    const isGlobal = target.scope === "global";
    const anchor = isGlobal ? machine.home : target.dir;
    const body = () => cfg.instructions.map((i) => readFileSync(i.item.path, "utf8").trim()).join("\n\n");

    // Инструкции, глобально: ~/.config/opencode/AGENTS.md (персональный, не коммитится)
    if (cfg.instructions.length && isGlobal) {
      files.push({ base: "home", path: ".config/opencode/AGENTS.md", mode: "own", content: `${HEADER(cfg.layers)}\n\n${body()}\n` });
      for (const { path, cfg: c } of configsOf(homePath(machine, "opencode", ".config/opencode")))
        if ((c.instructions ?? []).length)
          warnings.push(`инструкции opencode: ${path} подключает файлы через instructions — они загрузятся ПОВЕРХ нового AGENTS.md; после проверки убрать (миграция без удаления)`);
    }

    // Skills: ~/.config/opencode/skills/<name>/ или <проект>/.opencode/skills/<name>/ (skills, которые opencode уже видит
    // в .claude/skills или .agents/skills проекта, ядро сюда не передаёт: src/placement.ts)
    for (const { item } of cfg.skills) {
      for (const f of skillFiles(item, warnings)) {
        files.push({
          base: isGlobal ? "home" : "project",
          path: `${isGlobal ? ".config/opencode/skills/" : ".opencode/skills/"}${item.name}/${f.rel}`,
          mode: "own",
          content: f.content,
          ...skillFileFlags(item, f),
        });
      }
      // Буквальный ~/.claude/skills, а не папка Claude: opencode CLAUDE_CONFIG_DIR не знает (строки нет в исполняемом файле
      // 2.1.4; круг 12p) и skills Claude читает только оттуда — при CLAUDE_CONFIG_DIR дубля нет
      if (isGlobal && existsSync(join(machine.home, ".claude", "skills", item.name, "SKILL.md")))
        warnings.push(`skill ${item.name}: уже есть в ~/.claude/skills (пишет адаптер claude, opencode подхватывает сам) — будет дубликат с предупреждением «duplicate skill name» в логе`);
    }

    // MCP: объект для merge/own-конфига
    const servers = nativeServers(cfg.mcp, "opencode", nativeMcp, ctx?.launch, warnings);
    const hasMcp = Object.keys(servers).length > 0;
    // Пропущенный сервер с {file:} оставлять нельзя, если файла секрета нет: отсутствующий файл
    // делает невалидным весь конфиг opencode (не один сервер)
    const noKeep: string[] = [];
    // Переносимый проект (HTTP с секретом — мост, круг 10v) {file:} не пишет: оставленный keep-ом сервер — запуск моста,
    // без файла секрета падает только он. Правило нужно, пока в файле ещё лежит прежняя запись с {file:} (переход),
    // и глобальному конфигу (opencode до 2.1 с {file:} на отсутствующий файл не запускается целиком)
    const fileRefs = !ctx?.launch?.portable || (() => { try { return readFileSync(join(anchor, "opencode.json"), "utf8").includes("{file:"); } catch { return false; } })();
    for (const k of fileRefs ? ctx?.skipped ?? [] : []) {
      const s = k.item;
      if (s.agents?.opencode === "skip" || !ctx?.launch) continue;
      // stdio — только в форме {file:} (Windows, opencode 2.1+): с обёрткой без файла падает один сервер
      if (!s.url && !(ctx.launch.os === "windows" && !ctx.launch.portable && opencodeFileStdio())) continue;
      const names = [...new Set([...serverSecrets(s.url ? { name: s.name, headers: s.headers } : { name: s.name, command: s.command, args: s.args, env: s.env }), ...k.vars])];
      if (!names.length || (s.url && serverSecrets({ name: s.name, url: s.url }).length)) continue;
      const lost = names.filter((n) => !existsSync(ctx.launch!.secretPath(n)));
      if (!lost.length) continue;
      noKeep.push(s.name);
      warnings.push(`mcp ${s.name}: нет файла секрета ${lost.join(", ")} — сервер убран из конфига opencode (${s.url ? "с {file:} на отсутствующий файл opencode не запустился бы целиком" : "с {file:} на отсутствующий файл opencode запустил бы его с пустым значением"})`);
    }
    // Справка doctor (круг 12y): записи пользователя в прежней форме в файле, куда miksy пишет серверы, — одна строка на файл
    const info: string[] = [];
    const done = (r: { files: RenderedFile[]; warnings: string[] }) => ({ ...r, ...(noKeep.length && { noKeep }), ...(info.length && { info }) });

    // Форма серверов (круг 12y): opencode 2 — mcp.servers.<имя> (disabled, timeout-объект, oauth в snake_case), прежняя —
    // mcp.<имя>. По версии opencode этой машины: 1.x — прежняя (1.18.19 на Windows с новой не запускается), 2.x и
    // неизвестная — новая; свои прежние записи ядро переносит (legacy). В файле уже есть сервер с именем servers в прежней
    // форме — его место занято: этот файл — в прежней форме, со справкой
    const v1 = opencodeV1();
    const formOf = (abs: string): "v1" | "v2" => {
      if (v1) return "v1";
      try {
        if (isServer(readJsoncText(readFileSync(abs, "utf8"))?.mcp?.servers)) {
          warnings.push(`mcp opencode: в ${abs} есть сервер с именем servers в прежней форме — он занимает место новой формы (mcp.servers), поэтому серверы miksy записаны в этот файл в прежней форме (mcp.<имя>). Переименуйте этот сервер, и sync перепишет их в новую`);
          return "v1";
        }
      } catch { /* нет файла или не разбирается — новая форма; не разбирается — конфликт ядра */ }
      return "v2";
    };
    const shaped = (form: "v1" | "v2") => (form === "v1" ? servers : Object.fromEntries(Object.entries(servers).map(([n, e]) => [n, toV2(e)])));
    const mergeFile = (base: "home" | "project", path: string, abs: string): RenderedFile => {
      const form = formOf(abs);
      if (form === "v2") {
        let old: string[] = [];
        try { old = Object.entries(mcpEntries(readJsoncText(readFileSync(abs, "utf8"))?.mcp)).filter(([n, e]) => e.legacy && isServer(e.def) && !(n in servers)).map(([n]) => n); } catch { /* нет файла */ }
        if (old.length) info.push(`${abs}: ваши записи в прежней форме opencode (mcp.<имя>): ${old.join(", ")} — opencode 2 их читает; новая форма — mcp.servers.<имя>`);
      }
      return { base, path, mode: "merge", format: "json", key: form === "v1" ? MCP_V1 : MCP_V2, data: shaped(form), ...(form === "v2" && { legacy: MCP_V1 }) };
    };

    if (isGlobal) {
      if (!hasMcp) return done({ files, warnings });
      const candidates = [".config/opencode/opencode.json", ".config/opencode/opencode.jsonc"];
      const existing = candidates.filter((p) => existsSync(homePath(machine, "opencode", p)));
      if (existing.length > 1)
        warnings.push(`mcp opencode: несколько конфигов (${existing.join(", ")}) — miksy сливает в ${existing[0]}; ${existing[1]} тоже загрузится — позже, и его серверы с теми же именами перекроют серверы miksy`);
      const path = existing[0] ?? candidates[0];
      // Комментарии и концевые запятые (JSONC) — не помеха: ядро правит файл на месте (круг 11y)
      files.push(mergeFile("home", path, homePath(machine, "opencode", path)));
      files.push(...(ctx?.launch?.files() ?? []));
      return done({ files, warnings });
    }

    // Проект. Инструкции — через .opencode/miksy.md, подключённый в instructions
    // собственного корневого opencode.json (own, с меткой). Корень свободен — создаём свой,
    // даже если есть командный .opencode/opencode.json (конфиги сливаются).
    // Занят чужим корневым конфигом — только mcp поимённо, инструкции — warning.
    const rootJson = join(anchor, "opencode.json");
    const rootJsonc = join(anchor, "opencode.jsonc");
    // Свой — по учёту. Учёта нет, но это собственный opencode.json miksy (учёт забыт — clean --forget, диск
    // вернулся): только $schema, instructions → .opencode/miksy.md и mcp, и либо серверы в нём — только те, что
    // miksy пишет сейчас (чужой сервер внутри — файл чужой: метка сама по себе не делает его своим), либо файл
    // уже скрыт строкой «/opencode.json» блока miksy opencode в .git/info/exclude — её miksy пишет только для
    // своего файла (набор серверов мог измениться, пока диск был отключён: такой файл — свой, отличие —
    // конфликт и --force). Отслеживаемый git — всегда файл команды, как бы он ни выглядел (сбой git — тоже не свой)
    const forgotten = () => {
      try {
        const text = readFileSync(rootJson, "utf8");
        if (!miksyOpencodeJson(text) || teamCollection(anchor, "opencode.json")) return false;
        return Object.keys(mcpEntries((JSON.parse(text) as { mcp?: object }).mcp)).every((n) => n in servers)
          || miksyExcludeLines(anchor, "opencode").includes("/opencode.json");
      } catch { return false; }
    };
    const managed = existsSync(rootJson) && (isOwned(rootJson, ctx) || forgotten());
    const rootFree = !existsSync(rootJson) && !existsSync(rootJsonc);
    const ours = managed || rootFree;
    // Конфиги-соседи, которые тоже загрузятся (в случае ours rootJson — наш, в чужом — оба корневых учтены)
    const side = (skipRoot: boolean) => [
      ...(!skipRoot && existsSync(rootJsonc) ? ["opencode.jsonc"] : []),
      ...[".opencode/opencode.json", ".opencode/opencode.jsonc"].filter((p) => existsSync(join(anchor, p))),
    ];
    const sideConfigs = side(!ours);

    if (cfg.instructions.length && !ours)
      warnings.push("инструкции opencode: корневой opencode.json проекта не от miksy — instructions не записаны (записывается только mcp)");

    if (cfg.instructions.length && ours)
      files.push({ base: "project", path: ".opencode/miksy.md", mode: "own", content: `${HEADER(cfg.layers)}\n\n${body()}\n` });

    if (ours) {
      // Свой корневой opencode.json целиком: $schema + instructions (метка) + mcp.
      // Конфиги .opencode/ грузятся позже и перекроют наши ключи при совпадении имён.
      if (sideConfigs.length)
        warnings.push(`mcp opencode: ${sideConfigs.join(", ")} тоже загрузится; при совпадении имён серверов перекроет наш opencode.json`);
      const own: Record<string, unknown> = { $schema: "https://opencode.ai/config.json" };
      if (cfg.instructions.length) own.instructions = [".opencode/miksy.md"];
      // Свой файл целиком — без чужих записей: форма по версии (сервера с именем servers в нём быть не может)
      if (hasMcp) own.mcp = v1 ? servers : { servers: shaped("v2") };
      files.push({ base: "project", path: "opencode.json", mode: "own", mcp: v1 ? { format: "json", key: "mcp" } : { format: "json", key: MCP_V2, legacy: MCP_V1 }, content: JSON.stringify(own, null, 2) + "\n" });
      if (hasMcp) files.push(...(ctx?.launch?.files() ?? []));
    } else if (hasMcp) {
      // Чужой корневой конфиг: только mcp, поимённо внутри ключа mcp
      const existing = ROOT_CONFIGS.filter((p) => existsSync(join(anchor, p)));
      if (existing.length > 1)
        warnings.push(`mcp opencode: несколько конфигов (${[...existing, ...sideConfigs].join(", ")}) — miksy сливает в ${existing[0]}, остальные тоже загрузятся (позже — и перекроют серверы miksy с теми же именами)`);
      else if (sideConfigs.length)
        warnings.push(`mcp opencode: ${sideConfigs.join(", ")} тоже загрузится`);
      const path = existing[0]!;
      // JSONC — правка на месте (круг 11y)
      files.push(mergeFile("project", path, join(anchor, path)));
      files.push(...(ctx?.launch?.files() ?? []));
      warnings.push(`mcp opencode: ${path} — файл командной формы; miksy владеет только именами своих серверов в нём (отслеживаемый git — конфликт) и не скрывает чужой файл через .git/info/exclude`);
    }

    return done({ files, warnings });
  },
};
