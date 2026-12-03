// Команды miksy: разбор аргументов и выполнение в этом процессе. CLI (src/cli.ts) и мастер setup
// (src/setup.ts) вызывают runCommand; вопросы — через Ask (в терминале — prompt, в тестах — сценарий)
import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { cachePaths, canonical, restorePaths, fold, homeDir, inside, pathKey, quoteArg, sameKey, samePath, slash, driveRoot, expandHome, TILDE, trimSlash, realPath } from "./paths";
import { shimNotes } from "./shim";
import type { RenderResult } from "./adapter";
import { apply, applyPlanned, approvalExclude, conflictFile, describe, plan, setSecretValues, verifyMerges, type Action } from "./apply";
import { cacheGit, gitCaching } from "./git";
import { agentNote, decisionTitle, dialogTitle, askTrust, dialogOwn, dialogPrint, ownApprovals, executableSettings, ownFiles, type PendingTrust, pendingText, saveDecision, type TrustAgent, trustedByMiksy, trustMark, trustState, folderId, isReplaced } from "./trust";
import { blocksOf as blocksWithMachine, ensureMachineId, machineId, machineUnknown, noteMachine, noteSkipped, resetSkipped, restoreSkipped, skippedReason } from "./machineid";
import { backup, backupRel, KEEP_RUNS, runDir } from "./backup";
import { parseArgs, UsageError, worstCode } from "./args";
import { adoptMcp, adoptSkill, elsewhereText, fromNative, layerDir, mcpYaml } from "./adopt";
import { applyMove, findPlaces, levelOf, listText, type Place, planMove } from "./move";
import { collectAdditions, entryHash, foreignHomeSkills, listLines, markAdopted, markAdoptedDir, meaning, planAll, pruneAdopted, runAdoptAll, summaryLines, sweepAdoptedDirs } from "./adoptall";
import { doctor } from "./doctor";
import { foreignMcp, foreignSkills, ownMcpOf } from "./foreign";
import { expandPath, keptAdditions, outsideRepoAdvice, projectRootText, repoAbove, setup, unsafeWorkspace } from "./setup";
import { type Ask, terminalAsk } from "./ask";
import { formatResolved } from "./explain";
import { skillSecretCopies } from "./skillfiles";
import { allLayerMcp, checkTree, closeGate, ConfigError, configErrorText, configScan, containsProjects, ENGINE, serviceDir, findProject, type Project, ignoredLayerParts, ignoredText, LAYER_PARTS, layerSecrets, SKILL_SECRETS_ADVICE, ledgerRoots, listProjects, loadMachine, noScanDirs, loadLayer, loadMap, loadSecrets, secretsProblems, envProblemText, configRoot, openGate, OTHER_ERRORS, parseRoots, parseYaml, rootMemoryKey, swapGate, UNKNOWN_KEYS, WIDE_SKILL_SECRETS, wideSkillSecrets } from "./load";
import { downgrade } from "./downgrade";
import { finishUpdate, update } from "./update";
import { runRestore } from "./restore";
import { engineVersion, newerLedger, versionNote } from "./version";
import { emptyState, joinStates, loadManifest, type ForgottenMark, type Manifest, otherOwners, saveManifest, splitState, strandedPaths, type TargetState, writeAtomic } from "./manifest";
import { ADAPTERS, agentTitle, agentsFor, allProjects, allTargets, branchNote, branchNotes, clashNotes, formerGroups, stranded, formerTarget, globalTarget, type Group, groupRulesDelivered, agentDirs, enclosingTarget, layersOf, listGroups, markedKind, literalHints, outsideRoots, projectTarget, launcherFor, loadManifestMoved, movesText, READERS, renderFor, teamExplain, rootedTargets, rootedText, rootNotes, saveMoves, type TargetSpec, targetId, targetKey, titleOf, unprotectedSecrets, unsyncedGroups, vanishedTarget, workspaceRepoNote } from "./registry";
import { rulesExample } from "./agents";
import { merge, selectGlobal } from "./resolve";
import { BUILTIN_SKILL, builtinCopies, builtinCopyText, builtinHash } from "./builtin";
import { CommandNotFound, placeSkillSecrets, runWithSecret, secretValue } from "./secretcmd";
import { clashText, locate, machineRoots, nestedText, outerRoot, type Root, rootExists, rootKey, rootText, suggestTree, treeClashes, treeOf } from "./roots";
import { type RootItem, rootItems, rewriteRoots } from "./rootfile";
import { rewriteAgents, rewriteDirs, rewriteList } from "./machinefile";
import { agentId, detectAgents } from "./agentid";
import { files, plural } from "./plural";
import { prepareSandbox, syncOut } from "./sync";
import { applyMark, layerPath, markPlan, plainDirs, plainText, targetDir } from "./target";
import { type AgentId, formatTeamSkills, safeName, scanTeamSkills, type TeamSkill } from "./teamskills";
import { type OffItems, projectSwitch } from "./offswitch";
import type { Adapter, Target, TeamStatus, UserEntry } from "./adapter";
import { userSeen, userText } from "./userentries";
import { freshTeamAsks, freshTeamNotes, projectNotes, scanTeamMcp, teamNotesText, teamPending } from "./teammcp";
import type { Machine, McpServer, Resolved } from "./types";
import { placementFor } from "./registry";
import type { Placement } from "./placement";
import { backupsRefusal, checkLocalAccess, ensurePrivateLocal, noPermsText, tolerateOpenLocal, linkedDir, localAccessText, neededSecrets, pruneSecretFiles, secretFileState, secretsDir, secretWritable, writeSecretFiles } from "./secretfiles";
import { freshNoModes, noModesText, resetModes } from "./modes";
import { acquireLock, holderText, otherWriter, releaseLock } from "./runlock";
import { awayDirs, dirChange, dirNote, foundDirs, homePath, missingText, moveText, noteAgentDir, shownPath } from "./agentdirs";
import { updateNotice } from "./updatecheck";
import { candidates, type HintPair, type HintSkill, hintText, layerSkill, newHints } from "./skillhints";

// Ссылка (в том числе битая)
const isLinkPath = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

export const USAGE = `miksy — раскладывает ваши правила, MCP-серверы и skills из конфигурации (miksy-config) по
настройкам AI-агентов: Claude Code, Codex, opencode, Antigravity. В фоне не работает: поменяли
конфигурацию — запустите sync.

Установка и проверка
  miksy setup                  мастер установки; повторный запуск продолжает с несделанного и
                               находит новых агентов. --yes — без вопросов (только безопасное),
                               --yes --backup — и копия настроек агентов «до miksy»
  miksy doctor                 всё ли записано и не разошлось ли с конфигурацией (ничего не
                               меняет). Запускайте после правок конфигурации, git pull
                               в проектах и время от времени

Записать настройки агентам
  miksy sync --global          домашние настройки агентов (~/.claude, ~/.codex и т. д.) из слоёв
                               layers/global и layers/env-<ОС>: действуют во всех каталогах.
                               Когда меняли эти слои
  miksy sync --all             во все проекты (git-репо во всех папках с проектами) и папки с
                               пометкой target: true — по их месту в layers/tree. Когда меняли
                               layers/tree
  miksy sync [<путь>]          в один проект или папку (например, новый проект); без пути —
                               проект текущего каталога (и из его подпапки)
    --dry-run                  только показать, что будет записано
    --force                    заменить и файлы, правленные вручную или чужие (с копией)
    --take <имя>[,<имя>]       в файле агента, который вы сделали сами, заменить вашу запись
                               с этим именем вариантом miksy (с копией); sync подскажет команду
    --drop <имя>[,<имя>]       убрать вашу запись, которая повторяет сервер miksy (с копией)
    --agent <имя>             один агент: ${Object.keys(ADAPTERS).join(", ")}
                               (без флага — агенты из local/machine.yaml)
    --machine-was <номер>      номер этой машины сменился (переустановили систему, пропал
                               local/state/machine-salt): блоки .git/info/exclude проектов с
                               прежним номером — снова свои. Номер подскажет miksy doctor. Не
                               выполняйте, если local/ перенесён с другого компьютера: это
                               блоки той машины — тогда --machine-other <номер>: учёт
                               перестанет считать номер своим, блоки не тронет (отменить —
                               --machine-was с тем же номером)

Удаление
  miksy clean <путь> | --global | --all
                               убрать всё, что записал miksy, — вернуть как было до него.
                               Папки нет (диск не подключён) — уберёт, до чего дотянется;
                               данных больше нет — --forget: забыть записанное туда;
                               --dry-run, --force, --agent — как у sync
  miksy restore [<метка> | <путь>]
                               после clean --all и --global: вернуть настройки агентов из копии
                               «до miksy» (мастер, вопрос 3); покажет, что вернётся и что
                               затрёт, и спросит. --dry-run — только показать, --yes — без
                               вопроса

Проекты и папки
  miksy projects               какие папки получают настройки
  miksy explain [<путь>]       что получит папка (без пути — текущая) и из какого слоя;
                               --global — домашние настройки агентов
  miksy target [<путь>]        папка без git (без пути — текущая) получает настройки, как
                               проект: пометка target: true в её слое. --remove — снять пометку
  miksy root add [<путь>]      ещё одна папка с проектами — корень workspace (без пути —
                               текущая); --tree <раздел> — её место в layers/tree. Папку,
                               которая сама проект (git-репо или папка внутри него), miksy
                               объяснит и спросит. --yes — «да» на все вопросы, sync --all
                               сразу (раздел тогда — через --tree).
                               miksy root remove <путь> — убрать (--forget — как у clean);
                               miksy root skip <папка> — поиск проектов в неё не заходит
                               (данные, архивы); --remove — снова просматривать;
                               miksy root — список
  miksy skills <путь> | --all  skills из репо проекта (от команды) и кто из агентов их видит
  miksy skill off <имя> [<путь>]
                               не давать skill агентам: без пути — на этой машине (во всех
                               проектах; local/machine.yaml), с путём — в этом проекте на всех
                               машинах (exclude в слое проекта). Затем спросит, применить ли
                               сейчас. miksy skill on <имя> [<путь>] — вернуть; miksy skill off —
                               список выключенного; --dry-run — только показать
  miksy secret <ИМЯ> -- <команда> [аргументы…]
                               для skills: miksy запускает команду и отдаёт ей значение секрета
                               из local/secrets.env в stdin, без перевода строки (работает в
                               PowerShell, cmd и bash). --line "dev:{}" — строка по шаблону ({} —
                               значение) с переводом строки; --env ИМЯ — в переменную окружения
                               команды. Код возврата — команды. Только секреты, объявленные для
                               места текущей папки: skill_secrets в layer.yaml слоя.
  miksy secret <ИМЯ>           значение — в stdout для трубы bash (miksy secret ИМЯ | <команда>);
                               в терминал — только с --show

Агенты на этой машине
  miksy agent                  какие агенты подключены (agents в local/machine.yaml), какие
                               найдены на машине, но не подключены
  miksy agent add <имя>        подключить агента: допишет его в agents и спросит, записать ли
                               ему настройки сейчас (дом и все проекты)
  miksy agent remove <имя>     отключить: уберёт всё, что miksy записал этому агенту, затем
                               уберёт его из agents. --force — и файлы, правленные вручную (с
                               копией). --dry-run — только показать, --yes — без вопроса
  miksy agent dir <имя>        где агент читает настройки (папка и откуда она взялась)
  miksy agent dir <имя> <путь> агент читает настройки из другой папки (CODEX_HOME и т. п.): miksy
                               будет писать туда; standard — в стандартную, --unset — снова
                               по переменной окружения. Затем спросит, перенести ли настройки

Выключить MCP-сервер
  miksy mcp off <имя> [<путь>] без пути — на этой машине (например, его секрета здесь нет и не
                               будет): агенты не получат его или увидят пустым, без ошибки; с
                               путём — в этом проекте на всех машинах (exclude в слое проекта;
                               и сервер команды). Затем спросит, записать ли настройки сейчас.
                               miksy mcp on <имя> [<путь>] — вернуть; miksy mcp off — список
                               выключенного; --dry-run — только показать

Доверие проектам
  miksy trust [<путь>]         доверять ли проекту, где есть то, что агент выполнит без вопроса и
                               что ставил не miksy: хуки, переменные окружения, разрешения,
                               серверы .mcp.json (файлы команды, .claude/settings.local.json,
                               чужой .codex/config.toml; так же в папках без git). sync спросит
                               сам. Агенту без терминала: --confirm — только после явного «да»
                               пользователя, иначе --deny. Отозвать доверие — trust: { claude:
                               false } в слое проекта. Здесь же — передавать ли серверы команды
                               агентам, которые её файл не читают (заранее — import_mcp в слое)

Настройки, добавленные агенту напрямую (claude mcp add и т. п.)
  miksy adopt --all            сделать общими всё сразу: каждое — на уровень, где найдено
                               (глобальное — global, из проекта — слой проекта); сначала
                               список, затем «да» (без терминала — --yes); --dry-run — список
  miksy adopt --global <имя> --to <уровень>
  miksy adopt <путь> <имя> --to <уровень>
                               перенести MCP-сервер или skill в конфигурацию — получат все
                               агенты; уровень: global, workspace или путь в дереве (Acme,
                               Acme/app). Что перенести — покажет miksy doctor

Перенос между слоями
  miksy move <имя> --to <уровень> [--from <уровень>]
                               перенести MCP-сервер или skill конфигурации на другой уровень
                               (global, workspace, Acme, Acme/app): сначала план — кто получит
                               и кто потеряет, затем «да» (без терминала — --yes). На новом
                               уровне другое определение с тем же именем — вопрос (без
                               терминала — --replace), заменённое — в local/backups.
                               --dry-run — только план

Обновление miksy
  miksy update                 новая версия (ветка stable): покажет, что изменилось, и после
                               «да» обновит. --check — только проверить, есть ли новая
  miksy downgrade [<версия>]   откатить на прежнюю версию (без номера — ту, что стояла до
                               обновления): покажет, что уйдёт, и после «да» вернёт движок и
                               перепишет настройки агентов прежней версией. --dry-run — только
                               показать, --yes — без вопроса. Обратно — miksy update
  miksy version                версия (то же — miksy --version)

Служебное
  miksy mcp <агент> <место> <сервер>
                               так Codex, opencode и Antigravity запускают MCP-серверы проекта:
                               эту строку sync пишет в файлы проекта, вызывать её не нужно

Примеры
  miksy sync --all --dry-run   поменяли правило в layers/tree — посмотреть план,
  miksy sync --all             затем записать
  miksy sync --global          добавили правило для всех агентов везде (layers/global)

Подробно — README движка: «Справочник команд» (все флаги; что изменилось → что запустить); сообщения
об ошибках — docs/troubleshooting.md. В путях можно писать ~. Флаги: --флаг <значение> или
--флаг=<значение>; ошибка в аргументах — код 2, ничего не выполняется.`;

// Сколько целей, в которые miksy ещё не писал, sync --all берёт без подтверждения
const NEW_TARGETS_LIMIT = 10;

// Пользователь не подтвердил запись: ничего не записано (CLI — код 1)
export class Cancelled extends Error {
  // Имя — для мастера setup (src/setup.ts): отказ пользователя — не ошибка шага
  override name = "Cancelled";
  constructor() { super("Отменено, ничего не записано."); }
}

// Вопросы этой команды: в терминале — prompt, у мастера setup — его Ask; null — без терминала
let ask: Ask | null = null;

// miksy adopt --all (круг 13a): всё найденное у агентов — в слои по месту (глобальное — global, из проекта — слой
// проекта); оставленное у агентов в мастере («по одному» → «оставить») — нет. Сначала список, затем «да» (--yes)
function adoptAll(flags: Record<string, string>): number {
  const machine = loadMachine();
  const adapters = agentsFor(machine);
  const { manifest, moves } = loadManifestMoved(machine);
  const owned = new Set(Object.values(manifest.targets).flatMap((s) => Object.keys(s.files)));
  const keep = new Set(keptAdditions(configRoot()));
  const items = collectAdditions(doctor(adapters, machine, false).added, foreignHomeSkills(machine, adapters, owned), keep);
  const kept = keep.size ? ` (ещё ${keep.size} вы раньше оставили у агентов — их не трогаю)` : "";
  if (!items.length) { console.log(`Добавок агентов нет${kept}.`); return 0; }
  const secrets = loadSecrets();
  const plans = planAll(items, machine, secrets, manifest);
  console.log(`Найдено у агентов: ${items.length}${kept}. Перенос — в конфигурацию, на уровень, где найдено (глобальное — global, из проекта — слой проекта):`);
  for (const l of listLines(plans, !!ask)) console.log(`  ${l}`);
  if ("dry-run" in flags) { console.log("\n--dry-run: ничего не записано."); return 0; }
  if (!plans.some((p) => p.state === "ok" || (p.state === "differs" && ask))) { console.log("\nПереносить без вашего решения нечего — команды выше."); return 0; }
  confirm("Перенести в конфигурацию", flags);
  ensurePrivateLocal();
  const done = runAdoptAll(plans, machine, manifest, secrets, ask, (s) => console.log(s));
  saveMoves(manifest, moves);
  saveManifest(manifest);
  console.log("");
  for (const l of summaryLines(done, hints)) console.log(l);
  return done.failed ? 1 : 0;
}

// Подтверждение перед массовой записью: --yes, иначе вопрос; без терминала — отказ
function confirm(reason: string, flags: Record<string, string>) {
  if ("yes" in flags) return;
  if (!ask) throw new UsageError(`${reason}. Проверьте план (--dry-run) и подтвердите: --yes`);
  if (!ask.yes(`${reason}. Продолжить?`)) throw new Cancelled();
}

// Что sync/clean решили по каждой цели (план до записи) — сводка плана для мастера setup
export type TargetReport = { agent: string; title: string; scope: "global" | "project"; dir?: string; actions: Action[]; warnings: string[]; error?: string };
let observe: ((r: TargetReport) => void) | null = null;
// false — команда внутри мастера setup: без своего «Дальше: …» (следующие шаги ведёт мастер; круг 11p)
let hints = true;

// Секреты, нужные целям этого запуска (id цели → имена): из них и из учёта остальных целей —
// какие файлы local/secrets/ нужны; файлы, уже записанные в этом запуске
let runSecrets = new Map<string, string[]>();
let secretsDone = new Set<string>();
// Каталог секретов — ссылка на открытую или битую папку: причина отказа (один раз за запуск; null — писать можно)
let secretsDirRefusal: string | null | undefined;
// Ошибки этого запуска: цели пропущены целиком (ничего не записано) или записаны частично, файлы не изменены из-за сбоя
// среды (git, ОС), доверие не записано — в итоге отдельно от конфликтов (выпуск 0.2.3, A6). Есть хоть одна — код 1,
// а не 3 (круг 12h)
type RunFailed = { skipped: number; partial: number; files?: number; trust?: number };
let runFailed: Required<RunFailed> = { skipped: 0, partial: 0, files: 0, trust: 0 };
const runHadErrors = () => runFailed.skipped + runFailed.partial + runFailed.files + runFailed.trust > 0;
// Конфликты списка действий; действия-ошибки (сбой среды) — в счёт ошибок запуска
function tally(list: Action[]): number {
  runFailed.files += list.filter((a) => a.kind === "conflict" && a.failure).length;
  return list.filter((a) => a.kind === "conflict" && !a.failure).length;
}
let writtenMerges: { state: TargetState; actions: Action[]; agent: string }[] = [];
// План размещения skills проекта на этот запуск (src/placement.ts): цель → какие копии агентам не нужны
let placements = new Map<string, Placement>();
// Похожие skills у команды (круг 12q, src/skillhints.ts): «проект|skill слоя» → командные кандидаты, по всем агентам запуска
let hintPairs = new Map<string, HintPair>();
// Доверие ждёт решения пользователя (исполняемые настройки агента): разбор в конце sync
let pendingTrust = new Map<string, { p: PendingTrust; adapter: Adapter; t: TargetSpec; adapters?: Adapter[] }>();
// Серверы команды проектов этого запуска (круг 12s, src/teammcp.ts): проект → цель и итог каждого агента
let teamRun = new Map<string, { t: TargetSpec; list: TeamStatus[] }>();
// Записи пользователя в файлах агентов этого запуска (круг 12t, src/userentries.ts): справки и вопросы «убрать повтор?»,
// файлы, которые запуск обошёл, и что заменено или убрано по --take / --drop
let userRun = new Map<string, { e: UserEntry; adapter: Adapter; t: TargetSpec }>();
let userDone = new Set<string>();
let takenRun = new Set<string>();
// Группы машины; агенты этого запуска
let runGroups: Group[] = [];
let runAgents = new Set<string>();
let allMode = false;
// Получила ли группа правила в этом запуске (--dry-run: по плану; иначе — по учёту после записи)
let groupRulesRun = new Map<string, boolean>();
// clean каталога, до которого не дотянуться (диск не подключён): каталог → забыть записанное туда (--forget
// или «да» на вопрос) или оставить в учёте до возвращения диска
let forgetDirs = new Map<string, boolean>();
// clean проектов с отметкой «проект забыт» в этом запуске — подсказка, что могло остаться (выпуск 0.2.1, A12)
let forgottenRun = new Set<string>();

// Кандидаты в похожие для skills слоёв проекта: командные skills, которые этот агент видит (в том числе через ссылку
// команды). Сбой разбора репо — без подсказки
function collectHints(adapter: Adapter, t: TargetSpec, machine: Machine) {
  if (t.target.scope !== "project" || t.target.group) return;
  const mine = t.cfg.skills.filter((s) => !s.item.team && !(t.cfg.skillExcludes ?? []).includes(s.item.name) && !(machine.skillOff ?? []).includes(s.item.name));
  if (!mine.length) return;
  let team: HintSkill[];
  try { team = scanTeamSkills(t.target.dir, READERS).skills.filter((s) => s.seenBy.includes(adapter.id)).map((s) => ({ name: s.name, description: s.source.description })); }
  catch { return; }
  if (!team.length) return;
  for (const s of mine) {
    const found = candidates(layerSkill(s.item), team);
    if (!found.length) continue;
    const key = `${fold(pathKey(t.target.dir))}|${s.item.name}`;
    const was = hintPairs.get(key);
    hintPairs.set(key, { project: t.target.rel || t.target.dir, skill: s.item.name, team: [...new Set([...(was?.team ?? []), ...found])] });
  }
}

// Состояние одного запуска sync/clean: мастер setup выполняет несколько команд в одном процессе
function resetRun() {
  runSecrets = new Map();
  secretsDone = new Set();
  secretsDirRefusal = undefined;
  runFailed = { skipped: 0, partial: 0, files: 0, trust: 0 };
  writtenMerges = [];
  placements = new Map();
  hintPairs = new Map();
  pendingTrust = new Map();
  teamRun = new Map();
  userRun = new Map();
  userDone = new Set();
  takenRun = new Set();
  runGroups = [];
  runAgents = new Set();
  allMode = false;
  groupRulesRun = new Map();
  forgetDirs = new Map();
  forgottenRun = new Set();
}
const groupKey = (adapter: Adapter, dir: string) => `${adapter.id}|${fold(pathKey(dir))}`;
const groupRules = (adapter: Adapter, manifest: Manifest) => (dir: string) =>
  groupRulesRun.get(groupKey(adapter, dir)) ?? groupRulesDelivered(adapter, manifest, dir);

// Предупреждения цели ниже групп: группа выше не получила правила; пометку группы выше сняли, а её
// файлы остались (их уберёт sync --all — в нём не предупреждаем)
function groupWarnings(adapter: Adapter, t: TargetSpec, manifest: Manifest, machine: Machine): string[] {
  if (t.target.scope !== "project") return [];
  const dir = t.target.dir;
  const former = allMode ? [] : formerGroups(manifest, adapter, runGroups, machine)
    .filter((g) => inside(dir, g.dir) && fold(g.dir) !== fold(pathKey(dir)))
    .map((g) => `пометка группы ${g.rel} снята, а её файлы остались и действуют здесь — miksy sync --all уберёт их`);
  return [...unsyncedGroups(adapter, t, groupRules(adapter, manifest)), ...former];
}

// Учёт помнит, что цель записана как группа: снятую пометку sync --all найдёт по нему. clean пометку
// не снимает: цель с оставшимся содержимым (конфликт очистки) остаётся бывшей группой, пустая — уходит из учёта
const isGroup = (cmd: "sync" | "clean", t: TargetSpec): t is TargetSpec & { target: Target & { scope: "project" } } => cmd === "sync" && t.target.scope === "project" && !!t.target.group;
function markGroup(state: TargetState, cmd: "sync" | "clean", t: TargetSpec) {
  if (isGroup(cmd, t)) state.group = true;
  else if (cmd === "sync") delete state.group;
}
const groupChanged = (st: TargetState, cmd: "sync" | "clean", t: TargetSpec) => cmd === "sync" && !!st.group !== isGroup(cmd, t);

// План размещения skills цели — один на запуск, по всем агентам запуска, до записи первого из них (порядок агентов не
// важен)
function placementOf(t: TargetSpec, machine: Machine, secrets: Record<string, string>, manifest: Manifest): Placement {
  const k = targetKey(t);
  if (!placements.has(k)) placements.set(k, placementFor([...runAgents].flatMap((id) => (ADAPTERS[id] ? [ADAPTERS[id]] : [])), t, machine, secrets, manifest));
  return placements.get(k)!;
}

// Файлы local/secrets, созданные miksy (Manifest.secretFiles): только их prune может удалить
// (created — реально созданные этим запуском; существовавший файл пользователя не захватывается)
function rememberSecretFiles(manifest: Manifest, created: string[]) {
  manifest.secretFiles = [...new Set([...(manifest.secretFiles ?? []), ...created])].sort();
}

// Зависимости серверов (сервер → секреты). При конфликте или ошибке записи часть потребителей могла
// остаться на записанной версии: до подтверждённого переключения — объединение старых и новых
function unionServers(a: Record<string, string[]> = {}, b: Record<string, string[]> = {}): Record<string, string[]> {
  const out: Record<string, string[]> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = [...new Set([...(out[k] ?? []), ...v])].sort();
  return out;
}

// miksy agent dir <имя> [<путь>|standard|--unset] (круг 12m): показать, откуда агент читает настройки, или задать папку в
// local/machine.yaml (agent_dirs; правка одного ключа строками). После записи — sync этого агента, как у agent add:
// записанное в прежней папке он снимет по учёту
function agentDirCommand(name: string, value: string | undefined, flags: Record<string, string>, file: string, text: string, machine: Machine): number {
  const id = agentId(name);
  const a = ADAPTERS[id];
  if (!a) throw new UsageError(`неизвестный агент «${name}»; есть: ${Object.keys(ADAPTERS).join(", ")}`);
  if (!a.configDir) throw new UsageError(`у ${a.title} папку настроек не сменить: он читает настройки только из стандартного места`);
  const std = shownPath(join(machine.home, Object.keys(a.configDir.parts)[0]), machine.home);
  const setting = machine.dirSetting ?? {};
  const d = machine.agentDirs?.[id];
  if (value === undefined && !("unset" in flags)) {
    if (d) console.log(dirNote(id, d).replace(" — miksy пишет туда", "") + (d.missing ? " — этой папки нет" : ""));
    else console.log(`${a.title} читает настройки из стандартной ${std}${setting[id] === "standard" ? " (local/machine.yaml: agent_dirs — standard)" : ""}`);
    for (const l of [...(machine.dirProblems ?? []), ...(machine.dirNotes ?? [])].filter((l) => l.includes(a.title) || l.includes(` ${id} `))) console.log(l);
    console.log(`\nДругая папка — miksy agent dir ${id} <путь>; стандартная — miksy agent dir ${id} standard; снова по ${a.configDir.env} — miksy agent dir ${id} --unset`);
    return 0;
  }
  let next: string | undefined;
  if ("unset" in flags) next = undefined;
  else if (value === "standard") next = "standard";
  else {
    const abs = slash(resolve(process.cwd(), expandHome(value!, machine.home)));
    if (!existsSync(abs) || !statSync(abs).isDirectory())
      throw new UsageError(`папки ${abs} нет — создайте её${a.configDir.creates ? ` (или запустите ${a.title} с ${a.configDir.env}=${abs}: он создаст её сам)` : ""} и повторите`);
    next = abs;
  }
  const was = setting[id];
  const shown = (v: string | undefined) => v ?? `не задано — по ${a.configDir!.env}`;
  if (was === next || (was && next && was !== "standard" && next !== "standard" && sameKey(was, next))) {
    console.log(`local/machine.yaml: agent_dirs для ${id} уже ${shown(was)}. Ничего не меняю.`);
    return 0;
  }
  const dirs = { ...setting };
  if (next === undefined) delete dirs[id];
  else dirs[id] = next;
  const after = rewriteDirs(text, dirs);
  console.log(`local/machine.yaml: agent_dirs ${id}: ${shown(was)} → ${shown(next)}`);
  const syncs = `miksy sync --global --agent ${id} и miksy sync --all --agent ${id}`;
  if ("dry-run" in flags) {
    console.log(`\n--dry-run: ничего не записано. После записи ${syncs} перенесёт записанное miksy в новую папку.`);
    return 0;
  }
  backup(file);
  writeAtomic(file, after);
  console.log("✓ записано");
  if (!("yes" in flags) && !ask) {
    console.log(`Дальше: ${syncs} — перенести настройки ${a.title}`);
    return 0;
  }
  if (!("yes" in flags) && !ask!.yes(`Перенести настройки ${a.title} сейчас (${syncs})?`, true)) {
    console.log(`Позже: ${syncs}`);
    return 0;
  }
  console.log("");
  resetRun();
  let code = command("sync", { global: "", agent: id }, []);
  console.log("");
  resetRun();
  code = worstCode(code, command("sync", { all: "", agent: id, ...("yes" in flags && { yes: "" }) }, []));
  return code;
}

// Папка настроек агента перед его целями (src/agentdirs.ts; круг 12m). Папки нет — настройки агента не пишутся: одна
// строка ОШИБКА, код 1, остальные агенты — как обычно. Папка сменилась, а в учёте агент уже записан — строка о переезде
// (записанное в прежнем месте снимет план: его рендер туда больше не пишет)
function agentDirStop(adapter: Adapter, machine: Machine, manifest: Manifest, flags: Record<string, string>): boolean {
  const d = machine.agentDirs?.[adapter.id];
  if (d?.missing) {
    console.log(`ОШИБКА (${"dry-run" in flags ? "агент будет пропущен" : "агент пропущен"}): ${missingText(adapter.id, d)}`);
    runFailed.skipped++;
    return true;
  }
  // Относительный путь в переменной или agent_dirs — не используется: предупреждение (doctor — проблема)
  for (const p of (machine.dirProblems ?? []).filter((l) => l.includes(`: ${adapter.id} — «`))) console.log(`предупреждение: ${p}`);
  const change = dirChange(manifest, machine, adapter.id);
  if (change && Object.keys(manifest.targets).some((k) => agentId(k.slice(0, k.indexOf("|"))) === adapter.id))
    console.log(change.from && !existsSync(change.from)
      ? `${moveText(adapter.id, change, machine.home, d).replace(/ — переношу записанное miksy из .*$/, "")} — прежняя папка ${change.from} недоступна: записанное туда miksy уберёт, когда она вернётся`
      : moveText(adapter.id, change, machine.home, d));
  return false;
}

// После целей агента: запомнить его папку настроек в учёте (прежняя остаётся корнем, пока под ней есть записи)
function rememberAgentDir(adapter: Adapter, machine: Machine, manifest: Manifest, flags: Record<string, string>) {
  if ("dry-run" in flags || newerLedger(manifest.engine) || machine.agentDirs?.[adapter.id]?.missing) return;
  const before = JSON.stringify([manifest.agentDirs ?? null, manifest.agentDirsWas ?? null]);
  noteAgentDir(manifest, machine, adapter.id);
  if (JSON.stringify([manifest.agentDirs ?? null, manifest.agentDirsWas ?? null]) !== before) saveManifest(manifest);
}

// Один проход sync/clean для одной цели. Возвращает число конфликтов; ошибки — в runFailed (круг 12h)
function runTarget(
  cmd: "sync" | "clean",
  adapter: Adapter,
  machine: Machine,
  t: TargetSpec,
  manifest: Manifest,
  flags: Record<string, string>,
  quiet: boolean,
): number {
  let result: RenderResult = { files: [], warnings: [], ...(cmd === "clean" && { clean: true }) };
  const id = targetId(adapter, t.target);
  // Каталог цели недоступен: clean убирает только достижимое (near); записи внутри каталога (far) остаются
  // в учёте или забываются
  const forget = cmd === "clean" && t.target.scope === "project" ? forgetDirs.get(fold(pathKey(t.target.dir))) : undefined;
  // С отметкой «доверие ставил miksy» после clean (Manifest.trustedBefore): ответы пользователя в окне Claude, которые
  // с тех пор не менялись, — его
  const whole = trustState(manifest, id) ?? emptyState();
  const parts = forget === undefined ? null : splitState(whole, (t.target as { dir: string }).dir);
  let far = parts && !forget ? parts.far : null;
  let prev = parts ? parts.near : whole;
  // Прежняя папка настроек агента недоступна (диск отключён; круг 12m): записанное в неё — как на недоступном корне,
  // остаётся в учёте до её возвращения, план его не видит
  for (const d of awayDirs(machine, adapter.id)) {
    const s = splitState(prev, d);
    if (!hasRecords(s.far)) continue;
    prev = s.near;
    far = far ? joinStates(far, s.far) : s.far;
  }
  // Состояние цели после clean: снятое достижимое + оставленное на недоступном диске
  const withFar = (st: TargetState) => (far ? joinStates(st, far) : st);
  // Отметка «проект забыт» (manifest.ts: ForgottenMark): план с ней убирает ненужные файлы miksy без учёта; снимает
  // её первый sync или clean, дошедший до проекта (каталог доступен: clean недоступного каталога без записей на нём
  // до проекта не доходит — рецензия 6x)
  const reached = forget === undefined && t.target.scope === "project" && !stranded(t.target.dir, machine);
  // Папку с «забыть» подменили — отметка без «доверие ставил miksy» (trust.ts: trustMark; круг 10l)
  const mark = reached ? trustMark(manifest, id) : undefined;
  if (cmd === "clean" && mark && t.target.scope === "project") forgottenRun.add(t.target.dir);
  // Снять свою отметку. Отметку агента, которого нет в agents, не трогаем: только с ней clean --agent <имя> узнает и
  // уберёт его файлы (учёта их больше нет); doctor называет эту команду (проверка 7b, B №1). true — учёт изменился
  const unmark = () => {
    if (!reached || "dry-run" in flags || !manifest.forgotten) return false;
    const done = Object.keys(manifest.forgotten).filter((k) => k === id);
    for (const k of done) delete manifest.forgotten[k];
    if (!Object.keys(manifest.forgotten).length) delete manifest.forgotten;
    return done.length > 0;
  };
  // Файлы других целей: один канонический файл — один владелец (общая ссылка каталогов skills)
  const owners = otherOwners(manifest, id);
  // sync --machine-was <номер>: блоки exclude с этим номером — свои (прежний номер этой машины; круг 10z-2), только в
  // целях из учёта этой машины
  const adopt = cmd === "sync" && flags["machine-was"] && id in manifest.targets ? [flags["machine-was"]] : undefined;
  // Учёт «создал miksy» (круг 11v) — общий для машины: план по нему убирает опустевшее, запись дополняет
  const made = (manifest.made ??= {});
  const makePlan = (p: TargetState) => plan(result, t.target, machine, p, "force" in flags, adapter.id, owners, mark, adopt, made);
  let actions: ReturnType<typeof plan>;
  let secrets: Record<string, string> = {};
  let adoptTake: string[] = [];
  let marksGone = false;
  let skillsSeen: Record<string, string> | undefined;
  try {
    if (cmd === "sync") {
      secrets = loadSecrets();
      const r = renderFor(adapter, t, machine, secrets, prev, placementOf(t, machine, secrets, manifest), groupRules(adapter, manifest));
      result = r.result;
      skillsSeen = r.skillsSeen;
      // sync --take / --drop (круг 12t): заменить записи пользователя формой miksy, убрать его повторы серверов miksy
      if (flags.take) result.take = flags.take.split(",").map((x) => x.trim()).filter(Boolean);
      if (flags.drop) result.drop = flags.drop.split(",").map((x) => x.trim()).filter(Boolean);
      // Перенесённое adopt (круг 13a): исходная запись агента с тем же отпечатком, что при adopt, — заменить (как --take);
      // правленую — нет (справка 12t)
      const marks = manifest.adopted?.[id];
      if (marks && adapter.current) {
        let cur: Record<string, { def: unknown }> = {};
        try { cur = adapter.current(t.target, machine).mcp; } catch { /* конфиг не читается — без замены */ }
        adoptTake = Object.keys(marks).filter((n) => cur[n] && entryHash(cur[n].def) === marks[n].hash);
        if (adoptTake.length) result.take = [...new Set([...(result.take ?? []), ...adoptTake])];
      }
      const exposed = unprotectedSecrets(result, t.target, secrets);
      if (exposed) result.warnings.push(exposed);
      result.warnings.push(...groupWarnings(adapter, t, manifest, machine));
    }
    // Сторож отпечатков слияний: значения секретов этого запуска в учёт не идут (круг 12k)
    setSecretValues(Object.values(secrets));
    actions = makePlan(prev);
    for (const n of adoptTake.filter((x) => result.taken?.includes(x)))
      (result.notes ??= []).push(`запись ${adapter.title} ${n} ${"dry-run" in flags ? "будет заменена" : "заменена"} записью miksy — перенесено miksy adopt (бэкап файла — в local/backups)`);
    // Отметки цели снимает первый sync или clean с записью: сработали или нет (запись правили, её нет), второй раз не нужны
    if (!("dry-run" in flags) && manifest.adopted?.[id]) {
      delete manifest.adopted[id];
      if (!Object.keys(manifest.adopted).length) delete manifest.adopted;
      marksGone = true;
    }
    // Папки skills, перенесённые adopt из папки, куда miksy не пишет (круг 13b: ~/.codex/skills): та же — в бэкап и прочь
    if (cmd === "sync" && t.target.scope === "global" && manifest.adoptedDirs) {
      const sw = sweepAdoptedDirs(manifest, adapter.id, adapter.title, new Set(t.cfg.skills.map((s) => s.item.name)), machine.home, "dry-run" in flags, (f) => backup(f));
      if (sw.lines.length) (result.notes ??= []).push(...sw.lines);
      if (sw.changed) marksGone = true;
    }
    // Тихая запись exclude (переход на блок с меткой, уборка блока без метки) в выводе не видна; --dry-run её не делает
    if ("dry-run" in flags) actions = actions.filter((a) => !(a.kind === "exclude" && a.quiet));
  } catch (e) {
    // Ошибка одной цели (битая ссылка, нет доступа) — цель пропущена, остальные обрабатываются; это ошибка, а не
    // конфликт: код 1 (круг 12h)
    console.log(`${t.title}\n  ОШИБКА (${"dry-run" in flags ? "цель будет пропущена" : "цель пропущена"}): ${(e as Error).message}`);
    observe?.({ agent: adapter.id, title: t.title, scope: t.target.scope, actions: [], warnings: [], error: (e as Error).message });
    runFailed.skipped++;
    return 0;
  }
  const p = result.trustPending;
  if (cmd === "sync" && p && !p.declined) pendingTrust.set(`${fold(pathKey(p.dir))}|${p.agent}`, { p, adapter, t });
  if (cmd === "sync") result.warnings.push(...literalHints(actions, secrets, t.target.scope === "global" ? "--global" : t.target.dir, adapter.id, result.userEntries));
  // Файл-секрет skill (git конфигурации его игнорирует) впервые копируется в эту цель — одна строка, при следующих sync
  // уже нет (действие «новый» только при первой записи; круг 11i-2)
  if (cmd === "sync") result.warnings.push(...skillSecretCopies(result, actions));
  observe?.({ agent: adapter.id, title: t.title, scope: t.target.scope, ...(t.target.scope === "project" && { dir: t.target.dir }), actions, warnings: result.warnings });
  if (cmd === "sync") collectHints(adapter, t, machine);
  if (cmd === "sync") {
    for (const e of result.userEntries ?? []) userRun.set(JSON.stringify(e), { e, adapter, t });
    for (const f of result.files) if (f.mode === "merge") userDone.add(pathKey(f.base === "project" && t.target.scope === "project" ? join(t.target.dir, f.path) : homePath(machine, adapter.id, f.path)));
    for (const n of result.taken ?? []) takenRun.add(n);
  }
  if (cmd === "sync" && result.team) {
    const k = fold(pathKey(result.team.dir));
    const e = teamRun.get(k) ?? { t, list: [] };
    if (!e.list.some((s) => s.agent === adapter.id)) e.list.push(result.team);
    teamRun.set(k, e);
  }
  let conflicts = actions.filter((a) => a.kind === "conflict").length;
  // Файлы секретов, нужные этой цели (значения — только в local/secrets/, имена — в выводе)
  // Каталог секретов — ссылка на открытую или битую папку: файлы секретов не записать — отказ каждой цели, которой их нужно
  // записать (а не только первой: секреты отмечались сделанными до записи), одной строкой; --dry-run — то же и с тем же
  // кодом (выпуск 0.2.3, A5)
  const pendingSecrets = (result.secrets ?? []).filter((n) => secretWritable(n, secrets) && ["create", "update"].includes(secretFileState(n, secrets)) && !isLinkPath(join(secretsDir(), n)));
  if (pendingSecrets.length) {
    if (secretsDirRefusal === undefined) { try { linkedDir(secretsDir()); secretsDirRefusal = null; } catch (e) { secretsDirRefusal = (e as Error).message; } }
    if (secretsDirRefusal) {
      console.log(`${t.title}\n  ОШИБКА (${"dry-run" in flags ? "цель будет пропущена" : "цель пропущена"}): файлы секретов не записаны: ${secretsDirRefusal}`);
      runFailed.skipped++;
      return 0;
    }
  }
  const wanted = (result.secrets ?? []).filter((n) => !secretsDone.has(n));
  const secretPlan = wanted.flatMap((n) => {
    const st = secretFileState(n, secrets);
    if (st !== "create" && st !== "update") return [];
    // Файл-ссылку (и битую) sync не перезаписывает (writeSecretFiles) — план говорит так же (повторная проверка 4 круга 8b)
    if (isLinkPath(join(secretsDir(), n))) return [`  файл секрета ${n}: это ${st === "update" ? "ссылка — не перезаписываю (значение в secrets.env другое или файл не читается — проверьте цель ссылки)" : "битая ссылка — не перезаписываю (исправьте или удалите её)"} (${secretsDir()}/${n})`];
    return [`  файл секрета ${n}: ${st === "create" ? "создать" : "обновить"} (${secretsDir()}/${n})`];
  });
  runSecrets.set(id, [...new Set([...(result.secrets ?? []), ...(conflicts ? prev.secrets ?? [] : [])])].sort());
  // Секреты по серверам: при конфликте конфиг мог остаться прежним — зависимости записанной версии
  // остаются вместе с новыми (Г7)
  const servers = conflicts ? unionServers(prev.servers, result.servers) : { ...result.servers };
  const setServers = (st: TargetState, list: Record<string, string[]>) => {
    if (Object.keys(list).length) st.servers = list;
    else delete st.servers;
  };
  // Группа получила правила? Для целей ниже в этом же --dry-run — по плану (учёт не обновляется)
  if (cmd === "sync" && t.target.scope === "project" && t.target.group && "dry-run" in flags && actions.length) {
    const rules = (adapter.rulesFiles ?? []).map((r) => pathKey(join(t.target.scope === "project" ? t.target.dir : "", r)));
    groupRulesRun.set(groupKey(adapter, t.target.dir), actions.some((a) => a.kind !== "conflict" && rules.includes(pathKey(a.abs)))
      || (groupRulesDelivered(adapter, manifest, t.target.dir) && !actions.some((a) => a.kind === "conflict" && rules.includes(pathKey(a.abs)))));
  }

  if (!actions.length && !secretPlan.length) {
    // При --all цель без изменений печатается, только если есть предупреждения — чтобы было видно, чьи они
    if (!quiet || result.warnings.length) console.log(`${t.title}: изменений нет`);
    for (const w of result.warnings) console.log("  предупреждение: " + w);
    // Справка плана (круг 12q) — при цели без изменений только вместе с её заголовком: при --all не шумит каждый sync
    if (!quiet || result.warnings.length) for (const n of result.notes ?? []) console.log("  справка: " + n);
    // Учёт нужных секретов — и без изменений файлов (учёт прежней версии их не знал)
    const st = manifest.targets[id];
    const names = runSecrets.get(id)!;
    // Достижимого нет, а записанное на недоступном диске забывается
    if (st && forget && !("dry-run" in flags)) {
      if (hasRecords(prev)) manifest.targets[id] = prev;
      else delete manifest.targets[id];
      markForgotten(manifest, id, adapter, whole, parts!.far);
      saveManifest(manifest);
      return 0;
    }
    // clean без действий (например, забытый проект, где файлов miksy уже нет): отметка «доверие ставил miksy» — до
    // снятия отметки «проект забыт» (рецензия 0.2.1 A, п. 6)
    let dirty = false;
    if (cmd === "clean" && forget === undefined && !("dry-run" in flags) && remembersTrust(adapter) && t.target.scope === "project" && trustedByMiksy(whole, mark))
      dirty = rememberTrust(manifest, id, t.target.dir);
    // clean недоступной папки: доверие — отметкой с отпечатком последнего sync (без него — один вопрос), не everTrusted
    if (cmd === "clean" && forget === false && !("dry-run" in flags) && st && (st.everTrusted || st.dialog)) {
      strandTrust(manifest, id, adapter, t, whole, mark);
      delete st.everTrusted;
      delete st.dialog;
      delete st.folder;
      dirty = true;
    }
    // Отпечаток ответов в окне Claude — и без изменений файлов (пользователь отвечал Claude после прошлого sync)
    // Доверие ставил miksy — и по записи доверия без everTrusted (учёт 0.1.x/0.2.0; рецензия 7c A, п. 2)
    // И отпечаток папки (круг 10l). Подменённой — только если доверие miksy после этого запуска стоит (план его не снял:
    // ваше «да» этой папке или исполняемых настроек и ответов в окне Claude в ней нет); иначе её ответы не ваши
    if (cmd === "sync" && st && reached && !("dry-run" in flags) && t.target.scope === "project" && remembersTrust(adapter) && trustedByMiksy(st) && (!isReplaced(whole) || Object.keys(st.trust ?? {}).length > 0)) {
      const print = dialogPrint(adapter.id, t.target.dir, ownApprovals(st, t.target.dir));
      if (print !== null && st.dialog !== print) { st.dialog = print; dirty = true; }
      const folder = folderId(t.target.dir);
      if (folder && st.folder !== folder) { st.folder = folder; dirty = true; }
    }
    dirty = unmark() || marksGone || dirty;
    // Что агент видит вместо своей копии skill — и без изменений файлов (src/placement.ts; круг 12r)
    if (cmd === "sync" && !("dry-run" in flags) && JSON.stringify(st?.skillsSeen ?? {}) !== JSON.stringify(skillsSeen ?? {})) {
      const target = st ?? (manifest.targets[id] = emptyState());
      if (skillsSeen && Object.keys(skillsSeen).length) target.skillsSeen = skillsSeen;
      else delete target.skillsSeen;
      if (!hasRecords(target) && !target.skillsSeen) delete manifest.targets[id];
      dirty = true;
    }
    // Серверы в own-файлах — и без изменений (учёт 0.2.0 их не знал)
    const ownMcp = st && cmd === "sync" ? ownMcpOf(adapter, t.target, machine, st, st) : st?.ownMcp;
    if (st && !("dry-run" in flags) && JSON.stringify(st.ownMcp ?? {}) !== JSON.stringify(ownMcp ?? {})) {
      setOwnMcp(st, ownMcp);
      dirty = true;
    }
    if (st && !("dry-run" in flags) && (JSON.stringify(st.secrets ?? []) !== JSON.stringify(names) || JSON.stringify(st.servers ?? {}) !== JSON.stringify(servers) || groupChanged(st, cmd, t))) {
      if (names.length) st.secrets = names;
      else delete st.secrets;
      setServers(st, servers);
      markGroup(st, cmd, t);
      dirty = true;
    }
    // Отпечатки значений слияний — тихо, и без изменений файлов (учёт до 12k их не знал)
    if (st && !("dry-run" in flags)) {
      const was = JSON.stringify(st.mergeValues ?? {});
      withMergeValues(st, result.mergeValues, st);
      if (JSON.stringify(st.mergeValues ?? {}) !== was) dirty = true;
    }
    if (dirty) saveManifest(manifest);
    return 0;
  }
  const visible = actions.filter((a) => !(a.kind === "exclude" && a.quiet));
  if (visible.length || secretPlan.length)
    console.log(`${t.title}${isGroup(cmd, t) ? ` (${markedKind(t.target)})` : ""}  [${t.cfg.layers.join(" → ") || "—"}]\n` + [...secretPlan, ...visible.map(describe)].join("\n"));
  else if (!quiet || result.warnings.length) console.log(`${t.title}: изменений нет`);
  for (const w of result.warnings) console.log("  предупреждение: " + w);
  if (visible.length || secretPlan.length || !quiet || result.warnings.length) for (const n of result.notes ?? []) console.log("  справка: " + n);
  if ("dry-run" in flags) {
    for (const n of wanted) secretsDone.add(n);
    return tally(actions);
  }
  // Файлы секретов — до конфигов агента: opencode с {file:} на ещё не созданный файл не стартует
  try {
    const written = writeSecretFiles(wanted, secrets);
    // Сделанными — только после записи (выпуск 0.2.3, A5)
    for (const n of wanted) secretsDone.add(n);
    // Строку «это ссылка — не перезаписываю» уже напечатал план выше (повторная проверка 5 круга 8b)
    rememberSecretFiles(manifest, written.created);
  } catch (e) {
    console.log(`  ОШИБКА (цель пропущена): файлы секретов не записаны: ${(e as Error).message}`);
    runFailed.skipped++;
    return 0;
  }

  let state: TargetState;
  let failed = 0;
  let done: ReturnType<typeof applyPlanned> | null = null;
  try {
    done = applyPlanned(makePlan, prev, actions, (again) =>
      console.log("  файл изменился во время sync — план пересчитан:\n" + again.map(describe).join("\n")), made);
    state = done.state;
    writtenMerges.push({ ...done, agent: adapter.id });
    conflicts = done.actions.filter((a) => a.kind === "conflict").length;
  } catch (e) {
    // Ошибка одной цели не останавливает остальные; выполненное до ошибки — в учёт
    // Хвост — до сообщения: в нём бывает готовая команда, её копируют до конца строки (круг 8c)
    console.log(`  ОШИБКА (цель синхронизирована частично): ${(e as Error).message}`);
    runFailed.partial++;
    state = (e as Error & { partialState?: TargetState }).partialState ?? prev;
    failed = 1;
  }
  // Пустое состояние sync с конфликтами тоже сохраняется: цель обработана, её повторяющиеся
  // конфликты — «известные», а не «первый sync» и не «новая цель» в sync --all
  // Частичная запись: прежние конфиги могли остаться — их файлы секретов тоже нужны
  const names = [...new Set([...(runSecrets.get(id) ?? []), ...(failed ? prev.secrets ?? [] : [])])].sort();
  runSecrets.set(id, names);
  if (names.length) state.secrets = names;
  else delete state.secrets;
  setServers(state, conflicts || failed ? unionServers(prev.servers, servers) : servers);
  markGroup(state, cmd, t);
  // Что агент видит вместо своей копии skill (src/placement.ts) — для справки следующего sync; после clean не нужно
  if (cmd === "sync" && skillsSeen && Object.keys(skillsSeen).length) state.skillsSeen = skillsSeen;
  else if (cmd === "clean" || (cmd === "sync" && !failed)) delete state.skillsSeen;
  // Частичная запись: отпечатки — прежние (что записалось до ошибки, следующий sync примет по совпадению с новым)
  withMergeValues(state, failed ? undefined : result.mergeValues, prev);
  setOwnMcp(state, cmd === "sync" ? ownMcpOf(adapter, t.target, machine, state, prev)
    : state.ownMcp && Object.fromEntries(Object.entries(state.ownMcp).filter(([k]) => state.files[k])));
  // Доверие ставил miksy (сейчас, раньше или до «забыть») — помнится, пока цель в учёте; после clean — отметкой
  // учёта без записей цели (Manifest.trustedBefore; «забыть» — отметкой «проект забыт»)
  // Каталог недоступен, записи на его диске остаются в учёте (clean без «забыть»): цель остаётся и помнит доверие сама —
  // ответов в окне Claude на недоступном диске не прочитать, отметку с отпечатком поставит clean, который дотянется
  // до папки (рецензия 7b A, п. 1)
  if (cmd === "clean") {
    if (forget === false) strandTrust(manifest, id, adapter, t, whole, mark);
    delete state.everTrusted;
    delete state.dialog;
    delete state.folder;
  } else if (remembersTrust(adapter) && t.target.scope === "project" && (trustedByMiksy(prev, mark) || Object.keys(state.trust ?? {}).length > 0)) {
    state.everTrusted = true;
    if (reached) {
      state.dialog = dialogPrint(adapter.id, t.target.dir, ownApprovals(state, t.target.dir)) ?? undefined;
      const folder = folderId(t.target.dir);
      if (folder) state.folder = folder;
    }
  }
  state = withFar(state);
  if (hasRecords(state) || (cmd === "sync" && (conflicts || state.skillsSeen)) || (cmd === "clean" && conflicts && state.group))
    manifest.targets[id] = state;
  else delete manifest.targets[id];
  if (cmd === "clean" && forget === undefined && remembersTrust(adapter) && t.target.scope === "project" && trustedByMiksy(whole, mark))
    rememberTrust(manifest, id, t.target.dir);
  else if (cmd === "sync" && manifest.targets[id]?.everTrusted) dropTrustedBefore(manifest, id);
  if (forget) markForgotten(manifest, id, adapter, whole, parts!.far);
  else if (!failed) unmark();
  saveManifest(manifest);
  // Записанное частично — уже в счёте ошибок; конфликты и действия-ошибки — по итоговому плану
  return tally(done?.actions ?? actions);
}

// clean недоступной папки, которой доверие ставил miksy: ответов на диске не прочитать — отметка «доверие ставил miksy»
// с отпечатком, снятым последним sync (TargetState.dialog). Отпечатка нет (учёт прежней версии) — отметки нет: на
// следующем sync ответы в окне Claude — в вопросе, один раз (проверка 7b, A №1)
function strandTrust(manifest: Manifest, id: string, adapter: Adapter, t: TargetSpec, whole: TargetState, mark?: ForgottenMark) {
  if (!remembersTrust(adapter) || t.target.scope !== "project" || !trustedByMiksy(whole, mark)) return;
  if (whole.dialog) (manifest.trustedBefore ??= {})[id] = whole.dialog;
  if (whole.dialog && whole.folder) (manifest.trustedFolder ??= {})[id] = whole.folder;
}

// Итог sync/clean о целях с ошибкой — по команде и режиму (выпуск 0.2.3, A6; круг 9b): --dry-run — будущее время, как в
// строке цели («цель будет пропущена»); clean — «убрано», не «записано»
export function failureSummary(cmd: string, dryRun: boolean, f: RunFailed): string[] {
  const out: string[] = [];
  const clean = cmd === "clean";
  if (f.skipped) out.push(dryRun
    ? `Целей будет пропущено из-за ошибки: ${f.skipped} — в них ничего не ${clean ? "уберётся" : "запишется"} (причина и что сделать — в строках «ОШИБКА» выше).`
    : `Целей пропущено из-за ошибки: ${f.skipped} — в них ничего не ${clean ? "убрано" : "записано"} (причина и что сделать — в строках «ОШИБКА» выше).`);
  if (f.partial) out.push(clean
    ? `Целей ${dryRun ? "будет убрано" : "убрано"} частично: ${f.partial} — ${dryRun ? "остановится" : "остановилось"} на ошибке (строки «ОШИБКА» выше); после исправления повторите miksy clean — он уберёт остальное.`
    : `Целей ${dryRun ? "будет записано" : "записано"} частично: ${f.partial} — запись ${dryRun ? "остановится" : "остановилась"} на ошибке (строки «ОШИБКА» выше); записанное до неё — в учёте, повтор после исправления допишет остальное.`);
  // Место не изменено из-за сбоя git или ОС (круг 12h)
  if (f.files) out.push(`Мест ${dryRun ? "не будет изменено" : "не изменено"} из-за ошибки: ${f.files} (строки «ОШИБКА» выше) — после исправления повторите miksy ${cmd}.`);
  return out;
}

// Подсказка после clean «забытого» проекта: убрать всё — sync (вернёт записанное под учёт), затем clean; вне workspace —
// сначала вернуть корень, в котором лежала папка (sync работает только в workspace). Без --agent — и строки для
// агентов вне agents, у которых по папке осталась отметка «забыт»: их файлы убирает только clean с --agent (повторные
// проверки круга 7c)
// onlyOthers — папки, где отметка «забыт» только у агентов вне agents: агентам запуска там делать нечего (их записанное
// этот же clean убрал по учёту; повторная проверка 4). Такие папки — отдельным списком со своим заголовком: в clean --all
// бывают обе (выпуск 0.2.2, A3 в)
function forgottenHint(dirs: string[], manifest: Manifest, machine: Machine, agent: string | undefined, dryRun: boolean, onlyOthers = new Set<string>()): string {
  const enabled = new Set(agentsFor(machine).map((a) => a.id));
  const main: string[] = [], others: string[] = [];
  let outside = false;
  for (const d of dirs) {
    // Корень, который root remove сейчас убирает: его папки после этого запуска — вне workspace (выпуск 0.2.3, A3)
    const out = outsideRoots(d, machine) || (removingRoot !== null && !!locate(d, [removingRoot]));
    outside ||= out;
    const into = onlyOthers.has(d) ? others : main;
    if (out) into.push(`  miksy root add "<корень workspace, в котором лежала папка>" --tree <его раздел>`);
    const pair = (a?: string) => `  miksy sync ${quoteArg(d)}${a ? ` --agent ${a}` : ""}; miksy clean ${quoteArg(d)}${a ? ` --agent ${a}` : ""}`;
    if (!onlyOthers.has(d)) into.push(pair(agent));
    if (!agent) for (const id of Object.keys(manifest.forgotten ?? {})) {
      const a = id.slice(0, id.indexOf("|"));
      if (!enabled.has(a) && fold(id.slice(id.indexOf("|") + 1)) === fold(pathKey(d))) into.push(pair(a));
    }
  }
  const left = "Skills, плагин Antigravity и opencode.json от miksy могут остаться — они действуют у агентов и скрыты от git.";
  const how = (ls: string[]) => `Убрать всё: сначала miksy sync (вернёт записанное под учёт), затем miksy clean${ls.some((l) => l.includes(" --agent ")) && !agent ? " (агентам, которых нет в agents, — с --agent)" : ""}:\n${ls.join("\n")}`;
  const parts: string[] = [];
  if (main.length) parts.push(`${dryRun ? "План: проект забыт" : "Проект был забыт"} (miksy clean --forget или root remove --forget): учёта записанного туда нет, и clean убирает только файлы miksy, которые узнаёт сам. ${left} ${how(main)}`);
  if (others.length) parts.push(`${main.length ? "В этих папках " : ""}${dryRun ? `${main.length ? "о" : "План: о"}станутся` : `${main.length ? "о" : "О"}стались`} файлы агентов, которых нет в agents: проект был забыт (miksy clean --forget или root remove --forget), учёта их файлов нет, а clean без --agent их не трогает.${main.length ? "" : ` ${left}`} ${how(others)}`);
  // Как вернуть корень: его убрал root remove (путь и раздел он печатал, они же — в копии machine.yaml до него) или
  // основной корень сменил setup --force — выпуск 0.2.2, A3 а, б; слои — копией под новый раздел, с разделом и без (круг 8e, F2)
  const copy = `${slash(configRoot())}/local/backups/<запуск>/${backupRel(slash(join(configRoot(), "local", "machine.yaml")))}`;
  const back = `\nПапка вне workspace: sync работает только в нём — сначала верните корень, в котором она лежала (строка miksy root add выше); после clean его можно снова убрать (root remove). Путь и раздел дерева слоёв корня:
  - корень убрали командой root remove — их печатала она («Убрать корень <путь> → layers/tree/<раздел>»); они же — в копии local/machine.yaml до неё, если копия ещё хранится (miksy хранит копии ${KEEP_RUNS} последних запусков): ${copy}; <запуск> — дата и время запуска miksy, все копии этого файла покажет ${process.platform === "win32" ? `(PowerShell) Get-ChildItem -LiteralPath '${slash(configRoot()).replace(/['‘’‚‛]/g, "$&$&")}/local/backups' -Recurse -Filter machine.yaml` : `find '${slash(configRoot()).replaceAll("'", "'\\''")}/local/backups/' -name machine.yaml`}, нужна последняя, где этот корень ещё записан (значения секретов в копии заменены на <secret:ИМЯ>);
  - корень был основным, а основной сменил miksy setup --force: путь — прежний основной (его называл тот setup: «прежний основной …» или «прежнего основного …»), раздел — любой новый, которого нет в layers/tree. Слои его проектов под него скопируйте, а не переносите: раздела у него не было — layers/tree/<папка> → layers/tree/<раздел>/<папка>; был (его забрал новый основной, «раздел layers/tree/<прежний> перешёл к новому основному») — всё содержимое layers/tree/<прежний> → layers/tree/<раздел>. К привязкам map.yaml (match:) его папок допишите такие же с новым разделом в начале (<папка>/** или <прежний>/<папка>/** → ещё и <раздел>/<папка>/**), прежние не трогайте — тогда sync узнает всё записанное туда (и skills), clean уберёт всё, а слои одноимённых папок нового основного не изменятся (перенос снял бы их). На вопрос root add «Записать настройки проектам workspace сейчас?» ответьте «нет» — иначе sync --all перепишет остальные его проекты по новому разделу, без слоёв, которых вы не скопировали; на вопрос root remove «Убрать записанное miksy в эти проекты сейчас?» — тоже «нет», если остальные его проекты трогать не нужно. После root remove копию слоёв (layers/tree/<раздел>) и дописанные привязки удалите. Вернуть его насовсем, со слоями, — docs/roots.md, «Сменить основной корень».`;
  return `\n${parts.join("\n")}${outside ? back : ""}`;
}

// Отпечатки значений своих имён слияний (TargetState.mergeValues; круг 12k): из плана — для обработанных ключей, прежние —
// для остальных (файл не прочитан, отказ git); только имена, которыми цель владеет
function withMergeValues(st: TargetState, planned: RenderResult["mergeValues"], prev: TargetState) {
  const out: NonNullable<TargetState["mergeValues"]> = {};
  for (const [file, keys] of Object.entries(st.merges)) for (const [k, names] of Object.entries(keys)) {
    const src = planned?.[file]?.[k] ?? prev.mergeValues?.[file]?.[k] ?? {};
    const pick = Object.fromEntries(names.filter((n) => src[n]).map((n) => [n, src[n]]));
    if (Object.keys(pick).length) (out[file] ??= {})[k] = pick;
  }
  if (Object.keys(out).length) st.mergeValues = out;
  else delete st.mergeValues;
}
function setOwnMcp(st: TargetState, v: Record<string, string[]> | undefined) {
  if (v && Object.keys(v).length) st.ownMcp = v;
  else delete st.ownMcp;
}
// Файлы доверия агентов (адаптер: trust — файл доверия в доме, свой файл проекта, файл одобрений)
const trustFiles = () => Object.values(ADAPTERS).flatMap((a) => (a.trust ? [a.trust.file, a.trust.projectFile, a.trust.approvals?.file].filter((f): f is string => !!f) : []));
// Агент помнит, что доверие ставил miksy: у его доверия есть ответы пользователя в окне агента (адаптер: trust.dialog — Claude)
const remembersTrust = (adapter: Adapter) => !!adapter.trust?.dialog;

// Отметка «доверие ставил miksy» после clean: отпечаток ответов в окне Claude, оставшихся после уборки miksy (его
// одобрений там уже нет). true — учёт изменился
// И отпечаток папки (круг 10l): подменят после clean — отметка не действует
function rememberTrust(manifest: Manifest, id: string, dir: string): boolean {
  const print = dialogPrint(id.slice(0, id.indexOf("|")), dir, ownApprovals(manifest.targets[id], dir));
  if (print === null) return false; // агент без окна доверия (remembersTrust)
  const folder = folderId(dir);
  if (manifest.trustedBefore?.[id] === print && manifest.trustedFolder?.[id] === folder) return false;
  (manifest.trustedBefore ??= {})[id] = print;
  if (folder) (manifest.trustedFolder ??= {})[id] = folder;
  else if (manifest.trustedFolder) delete manifest.trustedFolder[id];
  return true;
}
// Отметки «доверие ставил miksy» после clean (trustedBefore, trustedFolder) по папкам, которых больше нет: цели нет в
// учёте, папки нет, а её корень доступен. Недоступный корень и папку вне workspace не трогаем: там «папки нет» не значит
// «пропала» (диск не подключён; круг 12i). true — учёт изменился
function pruneTrustedBefore(manifest: Manifest, machine: Machine): boolean {
  let changed = false;
  for (const id of Object.keys(manifest.trustedBefore ?? {})) {
    const dir = id.slice(id.indexOf("|") + 1);
    if (manifest.targets[id] || existsSync(dir) || stranded(dir, machine)) continue;
    delete manifest.trustedBefore![id];
    if (manifest.trustedFolder) delete manifest.trustedFolder[id];
    changed = true;
  }
  if (manifest.trustedBefore && !Object.keys(manifest.trustedBefore).length) delete manifest.trustedBefore;
  if (manifest.trustedFolder && !Object.keys(manifest.trustedFolder).length) delete manifest.trustedFolder;
  return changed;
}
// Отметка «доверие ставил miksy» после clean больше не нужна: цель снова в учёте и помнит это сама (everTrusted)
function dropTrustedBefore(manifest: Manifest, id: string) {
  if (!manifest.trustedBefore || !Object.hasOwn(manifest.trustedBefore, id)) return;
  delete manifest.trustedBefore[id];
  if (!Object.keys(manifest.trustedBefore).length) delete manifest.trustedBefore;
  if (manifest.trustedFolder) delete manifest.trustedFolder[id];
}

// «Забыть» (forget): учёт помнит только факт «проект забыт» и, для Claude, ставил ли miksy доверие (ответы
// пользователя в окне Claude — его, trust.ts: dialogOwn) — если на недоступном диске было что забывать
function markForgotten(manifest: Manifest, id: string, adapter: Adapter, whole: TargetState, far: TargetState) {
  if (!hasRecords(far)) return;
  (manifest.forgotten ??= {})[id] = remembersTrust(adapter) && trustedByMiksy(whole) ? { trusted: true, ...(whole.folder && { folder: whole.folder }) } : {};
}

// Цели clean, чей каталог недоступен (src/registry.ts: stranded), сколько записанного miksy лежит внутри и у скольких
// из этих файлов есть оригинал — копия прежнего файла пользователя в local/backups/originals/: replaced — miksy заменил
// файл своим, blocks — только дописал свой блок (CLAUDE.local.md): файл на месте, его текст ваш (выпуск 0.2.1, A15)
// count — у всех агентов adapters («забыть» забывает и учёт агентов вне agents, A14); own — у агентов из agents (их
// файлы уберёт повторный clean, когда диск вернётся), others — у остальных: им — clean --agent (проверка 7a, B №5)
type Stranded = { dir: string; count: number; own: number; others?: { agent: string; count: number }[]; originals: number; blocks?: number };
function strandedTargets(targets: TargetSpec[], manifest: Manifest, adapters: Adapter[], machine: Machine, inAgents: Adapter[] = adapters): Stranded[] {
  const out: Stranded[] = [];
  for (const t of targets) {
    if (t.target.scope !== "project" || !stranded(t.target.dir, machine)) continue;
    const dir = t.target.dir;
    const farOf = (a: Adapter) => splitState(manifest.targets[targetId(a, t.target)] ?? emptyState(), dir).far;
    const far = adapters.map(farOf);
    const paths = new Set(far.flatMap((st) => [...strandedPaths(st)]));
    const own = new Set(adapters.filter((a) => inAgents.includes(a)).flatMap((a) => [...strandedPaths(farOf(a))])).size;
    const others = adapters.filter((a) => !inAgents.includes(a)).map((a) => ({ agent: a.id, count: strandedPaths(farOf(a)).size })).filter((o) => o.count > 0);
    const copies = far.flatMap((st) => Object.entries(st.originals ?? {}).map(([p, o]) => ({ p, block: p in (st.blocks ?? {}) && !o.restoreBlock })));
    const originals = new Set(copies.filter((c) => !c.block).map((c) => c.p)).size;
    const blocks = new Set(copies.filter((c) => c.block).map((c) => c.p)).size;
    if (paths.size) out.push({ dir, count: paths.size, own, ...(others.length > 0 && { others }), originals, ...(blocks > 0 && { blocks }) });
  }
  return out;
}
// После «забыть» — как вернуть файлы под учёт, если диск найдётся: sync проекта (совпадающие с нынешним
// выводом miksy узнает и возьмёт сам, изменённые — --force), не нужны — затем clean. sync работает только
// в workspace: проект вне всех корней — сначала вернуть его папку корнем (root add). root remove --forget
// печатает подсказку один раз на корень (regainRoot) — с путём и разделом корня
let regainRoot: Root | null = null;
// Корень, который root remove убирает этим запуском (clean его проектов — до правки machine.yaml): подсказки о его папках
// — как о папках вне workspace (выпуск 0.2.3, A3)
let removingRoot: Root | null = null;
// Аргумент команды в подсказке: с пробелами и прочим — в кавычках
const shellArg = (s: string) => quoteArg(s, true);
// agent — запуск с --agent: и команды подсказки с ним, иначе clean без --agent снимет записанное и другим агентам (проверка
// 7c, B №1)
const syncBack = (dir: string, agent?: string) => { const a = agent ? ` --agent ${agent}` : ""; return `miksy sync ${quoteArg(dir)}${a} — файлы miksy, совпадающие с нынешними, он возьмёт обратно сам, изменённые — с miksy sync ${quoteArg(dir)}${a} --force (бэкап будет); если они не нужны — после этого miksy clean ${quoteArg(dir)}${a}`; };
export const strandedText = (s: Stranded, forgot: boolean, dryRun: boolean, machine?: Machine, agent?: string) => {
  if (!forgot) {
    // Запуск с --agent считал только его файлы — и советы с тем же --agent (рецензия 7b A, п. 5)
    const only = agent ? ` --agent ${agent}` : "";
    const own = s.own > 0 ? [`${files(s.own)} в ${s.dir}: подключите диск и повторите miksy clean ${quoteArg(s.dir)}${only}`] : [];
    const others = (s.others ?? []).map((o) => `${files(o.count)} агента ${o.agent} (его нет в agents${own.length ? "" : `, папка ${s.dir}`}): когда диск вернётся — miksy clean ${quoteArg(s.dir)} --agent ${o.agent}`);
    return `На недоступном диске ${dryRun ? "останется" : "осталось"} записанное miksy — ${[...own, ...others].join("; ")}; данных больше нет — miksy clean ${quoteArg(s.dir)} --forget${only}.`;
  }
  // «Забыть» значит забыть: оригиналы (miksy когда-то заменил файлы пользователя) сами на место не вернутся
  const store = `${slash(join(configRoot(), "local", "backups", "originals"))}/`;
  const copies = (s.originals ? ` Копии ваших прежних файлов (${s.originals}), которые miksy когда-то заменил, ${dryRun ? "останутся" : "остаются"} в ${store} — сами на место не вернутся.` : "")
    + (s.blocks ? ` В ${s.blocks} ${plural(s.blocks, "файле", "файлах", "файлах")} (${rulesExample()} и т. п.) miksy только дописал свой блок: файл ваш и остаётся на месте, miksy уберёт из него только свой блок; копию «до блока» в ${store} поверх него не возвращайте — потеряете дописанное позже.` : "");
  // Агенты, которых нет в agents: их файлы sync и clean без --agent не тронут — команда для каждого (проверка 7b, B №1)
  const others = (s.others ?? []).length ? ` Файлы агентов, которых нет в agents, когда диск найдётся, уберёт ${s.others!.map((o) => `miksy clean ${quoteArg(s.dir)} --agent ${o.agent}`).join(", ")} (miksy узнает их сам; если clean напишет «Проект был забыт» — выполните и его подсказку).` : "";
  const done = `${dryRun ? "План: записанное" : "Записанное"} в ${s.dir} (${files(s.count)} на недоступном диске) ${dryRun ? "будет забыто" : "забыто"}.${copies}${others}`;
  if (regainRoot && locate(s.dir, [regainRoot])) return done;
  if (machine && outsideRoots(s.dir, machine))
    return `${done} Если диск найдётся: сначала верните прежний корень workspace, в котором лежал проект, с его прежним разделом дерева слоёв (miksy root add "<прежний корень>" --tree <прежний раздел>), затем ${syncBack(s.dir, agent)}.`;
  return `${done} Если диск найдётся: ${syncBack(s.dir, agent)}.`;
};

// Что осталось в учёте после clean --all: проекты недоступных корней (по корням) и цели вне workspace
// former — бывшие группы, которые этот же запуск убирает сам (рецензия 0.2.1 A, п. 4)
function leftAfterAll(manifest: Manifest, machine: Machine, targets: TargetSpec[], dryRun: boolean, former: string[] = []): string[] {
  const done = new Set([...targets.flatMap((t) => (t.target.scope === "project" ? [fold(pathKey(t.target.dir))] : [])), ...former.map((d) => fold(pathKey(d)))]);
  const dirs = [...new Set(Object.keys(manifest.targets).map((id) => id.slice(id.indexOf("|") + 1)))].filter((d) => d !== "global" && !done.has(fold(d))).sort();
  if (!dirs.length) return [];
  const roots = machineRoots(machine);
  const out: string[] = [];
  for (const [i, r] of roots.entries()) {
    if (rootExists(r)) continue;
    const mine = dirs.filter((d) => locate(d, [r]) && locate(d, roots)?.root === r);
    if (!mine.length) continue;
    // В числе — только агенты из agents (их файлы уберёт повторный clean --all); остальным — clean --agent, как у doctor
    // (проверка 7b, B №4)
    const enabled = new Set(agentsFor(machine).map((a) => a.id));
    const paths = (keep: (agent: string) => boolean) => new Set(mine.flatMap((d) => Object.entries(manifest.targets)
      .filter(([id]) => fold(id.slice(id.indexOf("|") + 1)) === fold(d) && keep(id.slice(0, id.indexOf("|"))))
      .flatMap(([, st]) => [...strandedPaths(splitState(st, d).far)]))).size;
    const count = paths((a) => enabled.has(a));
    const others = [...new Set(mine.flatMap((d) => Object.keys(manifest.targets).filter((id) => fold(id.slice(id.indexOf("|") + 1)) === fold(d)
      && !enabled.has(id.slice(0, id.indexOf("|"))) && strandedPaths(splitState(manifest.targets[id], d).far).size > 0)
      .map((id) => `  miksy clean ${quoteArg(d)} --agent ${id.slice(0, id.indexOf("|"))}`)))];
    const forget = i === 0 ? `miksy clean "<путь проекта>" --forget в каждом из них` : `miksy root remove ${quoteArg(r.given ?? r.path)} --forget (корень уйдёт из workspace, записанное туда забудется)`;
    out.push(`Корень ${r.path} недоступен (${r.away ?? "каталога нет"}): в его проектах (${mine.length}) ${dryRun ? "останется" : "осталось"} записанное miksy — ${count ? `${files(count)}, учёт помнит его. Подключите диск и повторите miksy clean --all` : "только агентами, которых нет в agents (ниже)"}; данных больше нет — ${forget}:\n${mine.map((d) => `  ${d}`).join("\n")}${others.length ? `\nЗаписанное агентами, которых нет в agents, clean --all не убирает — когда диск вернётся:\n${others.join("\n")}` : ""}`);
  }
  const outside = dirs.filter((d) => outsideRoots(d, machine));
  // Остальные — каталог удалён или переехал и не найден (doctor: «Учёт ссылается на несуществующие каталоги»)
  const rest = dirs.filter((d) => !outside.includes(d) && !roots.some((r) => !rootExists(r) && locate(d, roots)?.root === r));
  if (rest.length) out.push(`Цели учёта, которых clean --all не нашёл (${rest.length}) — каталог удалён или переехал. Убрать записанное вне их каталога (ключи MCP, доверие) и учёт:\n${rest.map((d) => `  miksy clean ${quoteArg(d)}${existsSync(d) ? "" : " --forget"}`).join("\n")}`);
  if (outside.length) out.push(`Цели учёта вне workspace (${outside.length}) — их корень убран или workspace сменился, clean --all их не обходит. Убрать записанное туда:\n${outside.map((d) => `  miksy clean ${quoteArg(d)}${existsSync(d) ? "" : " --forget  (каталога нет)"}`).join("\n")}`);
  return out;
}

// Есть ли в учёте цели что-то записанное (иначе запись цели не нужна)
const hasRecords = (st: TargetState) => [st.files, st.blocks, st.trust, st.approvals, st.merges, st.exclude, st.toml].some((x) => x && Object.keys(x).length);

// Пустые каталоги обёрток после clean/удаления серверов
function removeEmptyDirs(dir: string): boolean {
  if (!existsSync(dir)) return true;
  let empty = true;
  for (const e of readdirSync(dir, { withFileTypes: true }))
    empty = (e.isDirectory() && !e.isSymbolicLink() ? removeEmptyDirs(join(dir, e.name)) : false) && empty;
  if (empty) rmdirSync(dir);
  return empty;
}

// Только доверие цели по текущему решению (после ответа пользователя): остальное — дело sync
function applyTrust(adapter: Adapter, machine: Machine, t: TargetSpec, manifest: Manifest, answer: "yes" | "no"): number {
  const id = targetId(adapter, t.target);
  const prev = trustState(manifest, id) ?? emptyState();
  const secrets = loadSecrets();
  const r = renderFor(adapter, t, machine, secrets, prev, placementOf(t, machine, secrets, manifest));
  // Запрет доверия (trust: false) мешает «да» — сказать, где он, и что решение подействует после его снятия: и когда
  // доверия нет, и когда план снимает поставленное раньше (выпуск 0.2.1, A3; проверка 7a, A №4)
  const agent = adapter.id as TrustAgent;
  const where = machine.trust?.[agent] === false ? "в local/machine.yaml"
    : r.result.trust?.[agent]?.item === false ? `в слое ${r.result.trust[agent]!.layer} (его layer.yaml)` : null;
  const ban = where && answer === "yes" ? `запрет trust: { ${agent}: false } ${where}; решение записано — доверие поставит следующий miksy sync после снятия запрета` : null;
  const planned = plan(r.result, t.target, machine, prev, false, adapter.id, otherOwners(manifest, id), trustMark(manifest, id));
  const actions = planned.filter((a) => a.kind === "trust" || a.kind === "approve" || (a.kind === "conflict" && trustFiles().some((f) => a.abs.endsWith(`/${f}`))));
  // Файл одобрений скрыт от git вместе с одобрением — до его создания (Г10)
  const ex = t.target.scope === "project" ? approvalExclude(planned, t.target.dir) : null;
  if (ex) actions.push(ex);
  // «Да», а доверия после этого запуска не будет (круг 11r): сказать прямо и что делать. Причина — та же, что в
  // предупреждении sync («<агент>: нет доверия — …»); файлы цели в конфликте (не от miksy или изменены) — доверие
  // ставится по своим файлам, поэтому сначала их перезаписать: sync --force (бэкап будет). Код — как у sync с конфликтом
  // null — доверие будет (или «да» не было): сказать нечего; иначе — число конфликтов (код 3; ошибка записи — код 1)
  const notSet = (): number | null => {
    if (answer !== "yes" || ban || actions.some((a) => a.kind === "trust" && !a.remove)) return null;
    const why = r.result.warnings.filter((w) => w.startsWith(`${adapter.id}: нет доверия — `));
    if (!why.length) return null;
    const conflicted = [...new Set(planned.filter((a) => a.kind === "conflict").map((a) => conflictFile(a.abs) ?? a.abs))];
    const title = `${decisionTitle(agent)} ${t.title}`;
    for (const w of why) console.log(`  предупреждение: ${w}`);
    console.log(conflicted.length
      ? `  ${title}: доверие не поставлено — в конфликте ${conflicted.length === 1 ? "файл" : "файлы"} ${conflicted.join(", ")}. Перезаписать ${conflicted.length === 1 ? "его файлом" : "их файлами"} miksy (бэкап будет) и поставить доверие: miksy sync ${t.target.scope === "project" ? quoteArg(t.target.dir) : "--global"} --agent ${adapter.id} --force`
      : `  ${title}: доверие не поставлено (причина — выше); решение подействует, когда причины не станет`);
    return conflicted.length;
  };
  if (!actions.length) {
    const n = notSet();
    if (n === null) console.log(`  ${decisionTitle(agent)} ${t.title}: доверие не меняется${ban ? ` — ${ban}` : ""}`);
    return n ?? 0;
  }
  console.log(actions.map(describe).join("\n"));
  if (ban) console.log(`  ${decisionTitle(agent)} ${t.title}: доверие не ставится — ${ban}`);
  try {
    const { state } = apply(actions, prev, (manifest.made ??= {}));
    // Доверие ставил miksy (сейчас, раньше или до «забыть») — помнится и после отказа (trust --deny)
    if (remembersTrust(adapter) && t.target.scope === "project" && (trustedByMiksy(prev, trustMark(manifest, id)) || Object.keys(state.trust ?? {}).length > 0)) state.everTrusted = true;
    // «Да» и доверие поставлено — эта папка теперь своя: отпечаток нынешней (в том числе после подмены; круг 10l)
    if (remembersTrust(adapter) && t.target.scope === "project" && answer === "yes" && Object.keys(state.trust ?? {}).length > 0) {
      const folder = folderId(t.target.dir);
      if (folder) state.folder = folder;
    }
    manifest.targets[id] = state;
    if (state.everTrusted) dropTrustedBefore(manifest, id);
    saveManifest(manifest);
  } catch (e) {
    console.log(`  ОШИБКА: ${(e as Error).message}`);
    runFailed.trust++;
    return 0;
  }
  return Math.max(tally(actions), notSet() ?? 0);
}

// miksy root skip [<папка>] [--remove] [--dry-run] (круг 13f): папки, куда поиск проектов не заходит — local/machine.yaml
// no_scan, правка строками, без вопроса (обратимо). Путь — от текущей папки; пишется от основного корня, в другом корне —
// с ~ (внутри дома) или полным путём. Только существующая папка внутри корня workspace (не сам корень). Проекты внутри,
// где miksy уже писал, остаются проектами (src/registry.ts noScanFor); остальные — miksy sync в папке проекта
function rootSkip(machine: Machine, path: string | undefined, flags: Record<string, string>): number {
  const file = join(configRoot(), "local", "machine.yaml");
  const list = machine.noScan ?? [];
  const dirs = noScanDirs(machine);
  if (path === undefined) {
    console.log(list.length
      ? `Поиск проектов не заходит в папки (${list.length}; local/machine.yaml, no_scan):\n${dirs.map((d) => `  ${d.given}${d.given !== d.abs ? `  (${d.abs})` : ""}${existsSync(d.abs) ? "" : "  — папки нет"}`).join("\n")}\nСнова просматривать — miksy root skip <папка> --remove`
      : "Поиск проектов просматривает все папки workspace. Не заходить в папку (данные, архивы) — miksy root skip <папка>");
    return 0;
  }
  const abs = trimSlash(slash(resolve(process.cwd(), driveRoot(expandHome(path, machine.home)))));
  const same = (d: { given: string; abs: string }) => {
    if (d.given === path || fold(d.abs) === fold(abs)) return true;
    try { return samePath(d.abs, abs); } catch { return false; }
  };
  const dry = "dry-run" in flags;
  const write = (items: string[], done: string) => {
    if (dry) { console.log(`${done}\n\n--dry-run: ничего не записано.`); return 0; }
    backup(file);
    writeAtomic(file, rewriteList(readFileSync(file, "utf8"), "no_scan", items));
    console.log(`${done}\n✓ записано (local/machine.yaml, no_scan)`);
    return 0;
  };
  if ("remove" in flags) {
    const hit = dirs.filter(same);
    if (!hit.length) {
      console.log(`${abs} нет в no_scan — ничего не изменилось.${list.length ? ` Сейчас там: ${list.join(", ")}` : ""}`);
      return 0;
    }
    return write(list.filter((g) => !hit.some((h) => h.given === g)), `Папку ${hit.map((h) => h.given).join(", ")} поиск проектов снова будет просматривать (sync --all, doctor).`);
  }
  if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`${abs}: каталога нет — укажите существующую папку`);
  const real = canonical(abs);
  const roots = machineRoots(machine).filter(rootExists);
  const at = locate(real, roots);
  if (!at) throw new UsageError(`${abs} вне workspace (корни: ${roots.map((r) => r.path).join(", ")}) — поиск проектов туда и так не заходит`);
  if (roots.some((r) => rootKey(r.path) === rootKey(real))) throw new UsageError(`${abs} — корень workspace: поиск проектов не может его пропустить. Убрать корень — miksy root remove ${quoteArg(abs)}`);
  const twin = dirs.find((d) => existsSync(d.abs) && (same(d) || inside(real, canonical(d.abs))));
  if (twin) {
    console.log(`${abs} уже не просматривается${same(twin) ? "" : ` — она внутри ${twin.given}`} (no_scan) — ничего не изменилось.`);
    return 0;
  }
  const main = canonical(roots[0]?.path ?? machine.workspace);
  const home = canonical(machine.home);
  const form = inside(real, main) ? slash(relative(main, real))
    : inside(real, home) ? `~/${slash(relative(home, real))}`
    : real;
  // Проекты внутри: где miksy уже писал (учёт) — остаются проектами; остальные sync --all перестанет находить
  const inner = allProjects(machine).filter((p) => inside(canonical(p.abs), real));
  let known = new Set<string>();
  try { known = new Set(Object.keys(loadManifest().targets).map((id) => fold(id.slice(id.indexOf("|") + 1)))); } catch { /* учёт не читается */ }
  const kept = inner.filter((p) => known.has(fold(pathKey(p.abs))));
  const lost = inner.length - kept.length;
  const note = inner.length
    ? `\nВнутри найдено проектов: ${inner.length}.${kept.length ? ` Где miksy уже писал (${kept.length}), остаются проектами.` : ""}${lost ? ` ${kept.length ? `Остальные (${lost}) sync --all и doctor перестанут находить` : "sync --all и doctor перестанут их находить"}: ${inner.filter((p) => !kept.includes(p)).slice(0, 5).map((p) => p.rel).join(", ")}${lost > 5 ? " …" : ""} — для такого проекта запустите miksy sync в его папке.` : ""}`
    : "";
  return write([...list, form], `Поиск проектов не будет заходить в ${abs} (local/machine.yaml, no_scan: ${form}).${note}`);
}

// miksy skill|mcp off|on [<имя>] [<путь>] (круги 11c, 12r, 12u). Без пути — на этой машине, во всех проектах: список в
// local/machine.yaml (skill_off, mcp_off), правка строками. С путём — в этом проекте, на всех машинах: exclude в слое
// проекта (src/offswitch.ts). on в другой области — отказ с тем, где выключено, и командой. После записи — вопрос
// «Применить сейчас?» (без терминала — строка «Дальше»). Без имени — список выключенного: на машине и в слоях
function offOn(kind: "skill" | "mcp", verb: "off" | "on", name: string | undefined, path: string | undefined, flags: Record<string, string>): number {
  const machine = loadMachine();
  // Простое имя — без кавычек (команду удобно скопировать)
  const qn = (v: string) => (/^[A-Za-z0-9_.@+-]+$/.test(v) ? v : quoteArg(v));
  const key = kind === "skill" ? "skill_off" : "mcp_off";
  const noun = kind === "skill" ? "skill" : "сервер";
  const offWord = kind === "skill" ? "выключен" : "выключен";
  const machineOff = (kind === "skill" ? machine.skillOff : machine.mcpOff) ?? [];
  // Где выключено в слоях: layers/…/layer.yaml с exclude <вид>.<имя>
  const layerOff = (): { layer: string; name: string }[] => {
    const out: { layer: string; name: string }[] = [];
    const walk = (dir: string) => {
      let entries: Dirent[];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.isDirectory()) { if (!LAYER_PARTS.has(e.name.toLowerCase())) walk(join(dir, e.name)); continue; }
        if (e.name !== "layer.yaml") continue;
        let doc: unknown;
        try { doc = parseYaml(readFileSync(join(dir, e.name), "utf8")); } catch { continue; }
        const ex = doc && typeof doc === "object" && Array.isArray((doc as { exclude?: unknown }).exclude) ? (doc as { exclude: unknown[] }).exclude.map(String) : [];
        for (const x of ex) if (x.startsWith(`${kind}.`)) out.push({ layer: slash(relative(configRoot(), dir)), name: x.slice(kind.length + 1) });
      }
    };
    walk(join(configRoot(), "layers"));
    return out;
  };
  // Место в дереве по пути слоя layers/tree/<место>
  const placeOf = (layer: string) => (layer.startsWith("layers/tree/") ? layer.slice("layers/tree/".length) : null);
  if (name === undefined) {
    const layers = layerOff();
    const what = kind === "skill" ? "skills" : "MCP-серверов";
    console.log(machineOff.length ? `Выключены на этой машине (${machineOff.length}; local/machine.yaml, ${key}): ${machineOff.join(", ")}\nВключить — miksy ${kind} on <имя>` : `Выключенных ${what} на этой машине нет. Выключить — miksy ${kind} off <имя>`);
    if (layers.length) console.log(`Выключены в слоях (exclude в layer.yaml; ${layers.length}):\n${layers.map((x) => `  ${x.name}  — ${x.layer}${placeOf(x.layer) !== null ? `; включить: miksy ${kind} on ${qn(x.name)} ${quoteArg(placeOf(x.layer) || ".")}` : " (включить — убрать строку из exclude этого слоя)"}`).join("\n")}`);
    return 0;
  }
  // Встроенный skill miksy: выключить можно, но агенты перестанут знать, как работать с miksy (круг 12u)
  const builtinWarn = () => {
    if (kind === "skill" && name === BUILTIN_SKILL && verb === "off")
      console.log(`предупреждение: ${BUILTIN_SKILL} — встроенный skill: без него агенты перестанут знать, как работать с miksy (куда класть правила, MCP-серверы и skills, как спрашивать о доверии). Вернуть — miksy skill on ${BUILTIN_SKILL}${path !== undefined ? ` ${quoteArg(path)}` : ""}`);
  };
  const apply = (sync: [Record<string, string>, string[]][], shown: string, what: string): number => {
    if (!ask) { console.log(`Дальше: ${shown} — ${what}`); return 0; }
    if (!ask.yes(`Применить сейчас (${shown})?`, true)) { console.log(`Позже: ${shown}`); return 0; }
    let code = 0;
    for (const [f, p] of sync) { console.log(""); resetRun(); code = worstCode(code, command("sync", f, p)); }
    return code;
  };

  if (path === undefined) {
    // На этой машине
    if ((verb === "off") === machineOff.includes(name)) {
      if (verb === "on") {
        const by = layerOff().filter((x) => x.name === name);
        if (by.length) throw new UsageError(`${noun} ${name} ${offWord} не на этой машине, а в слое ${by.map((x) => x.layer).join(", ")} (exclude) — ${by.map((x) => placeOf(x.layer) !== null ? `miksy ${kind} on ${qn(name)} ${quoteArg(placeOf(x.layer) || ".")}` : `уберите строку из exclude в ${x.layer}/layer.yaml`).join("; ")}`);
      }
      console.log(`${kind === "skill" ? "Skill" : "Сервер"} ${name} уже ${verb === "off" ? offWord : "включён"} на этой машине — ничего не изменилось.`);
      return 0;
    }
    const file = join(configRoot(), "local", "machine.yaml");
    const text = readFileSync(file, "utf8");
    const after = rewriteList(text, key, verb === "off" ? [...machineOff, name] : machineOff.filter((n) => n !== name));
    if (kind === "mcp") {
      const defs = allLayerMcp().filter((s) => s.name === name);
      const portableAgents = Object.values(ADAPTERS).filter((a) => a.projectMcp === "portable").map((a) => agentTitle(a.id)).join(", ");
      if (!defs.length) console.log(`предупреждение: сервера ${name} нет ни в одном слое (mcp/${name}.yaml) — ${verb === "off" ? "отметка запишется и подействует, когда он появится" : "отметка снимается"}`);
      if (verb === "off") {
        console.log(`Сервер ${name} будет выключен на этой машине (local/machine.yaml, mcp_off): в файлах проектов (${portableAgents}) он будет пустым — без инструментов и без ошибки, в остальные настройки агентов не попадёт.`);
        // Без ссылок ${…} и вариантов для ОС сервер пишется в файл проекта как есть (общий для машин) — там он
        // запустится (src/vars.ts substitute)
        const refs = (s: McpServer) => [s.command, ...(s.args ?? []), s.url, ...Object.values(s.env ?? {}), ...Object.values(s.headers ?? {})]
          .some((v) => v !== undefined && /\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(String(v)));
        const sameUrl = defs.every((s) => s.url && !refs(s) && JSON.stringify({ ...s, os: undefined }) === JSON.stringify({ ...defs[0], os: undefined }));
        if (defs.length && !defs.some(refs) && (!defs.some((s) => s.os) || sameUrl))
          console.log(`справка: у ${name} нет секретов и переменных — в файлах проектов (${portableAgents}) он записан как есть (такой файл одинаков на всех машинах) и там запустится; убрать его из проекта — miksy mcp off ${qn(name)} <путь проекта>`);
      } else console.log(`Сервер ${name} будет снова включён на этой машине.`);
    } else {
      if (verb === "off") {
        console.log(`Skill ${name} будет выключен на этой машине (local/machine.yaml, skill_off): агенты не получат его ни глобально, ни в проектах этой машины (и командный skill с этим именем тоже).`);
        builtinWarn();
      } else console.log(`Skill ${name} будет снова включён на этой машине.`);
    }
    if ("dry-run" in flags) { console.log("\n--dry-run: ничего не записано."); return 0; }
    backup(file);
    writeAtomic(file, after);
    console.log("✓ записано");
    return apply([[{ global: "" }, []], [{ all: "" }, []]], "miksy sync --global и miksy sync --all", "записать настройки агентам");
  }

  // В проекте
  const { p } = syncProject(path, machine, false);
  const t = projectTarget(p.abs, p.rel, machine, p.nested);
  if (verb === "on" && machineOff.includes(name)) {
    const inProject = t.cfg.layers.length && layerOff().some((x) => x.name === name && placeOf(x.layer) !== null && (placeOf(x.layer) || "").toLowerCase() === p.rel.toLowerCase());
    if (!inProject) throw new UsageError(`${noun} ${name} ${offWord} не в проекте, а на этой машине (local/machine.yaml, ${key}) — включить: miksy ${kind} on ${qn(name)}`);
  }
  let items: OffItems;
  if (kind === "skill") {
    let team: TeamSkill[] = [];
    try { team = scanTeamSkills(p.abs, READERS).skills; } catch { /* git не ответил — только skills слоёв */ }
    items = {
      layer: t.cfg.skills.filter((s) => !s.item.team).map((s) => ({ name: s.item.name, layer: s.layer })),
      team: team.map((s) => ({ name: safeName(s.name), key: s.name,
        ...(s.seenBy.length && { seen: `${s.seenBy.map(agentTitle).join(", ")} находят этот skill в папке команды (${s.source.path}) сами — у них он останется; miksy перестанет класть копию остальным` }) })),
    };
  } else {
    const team = t.target.scope === "project" && t.target.git ? scanTeamMcp(p.abs).servers : [];
    items = {
      layer: t.cfg.mcp.map((s) => ({ name: s.item.name, layer: s.layer })),
      team: team.map((s) => ({ name: s.name, seen: `${agentTitle(s.reader)} читает ${s.file} сам — у него сервер останется; miksy перестанет передавать его остальным агентам` })),
    };
  }
  const s = projectSwitch(kind, name, verb === "off", p.rel, items, layersOf(p.rel, machine));
  if (s.error) throw new Error(s.error);
  for (const l of s.lines) console.log(l);
  if (s.after === s.before) return 0;
  builtinWarn();
  if ("dry-run" in flags) { console.log("\n--dry-run: ничего не записано."); return 0; }
  applyMark(s);
  console.log("✓ записано");
  return apply([[{}, [p.abs]]], `miksy sync ${quoteArg(p.abs)}`, verb === "off" ? `убрать ${noun === "skill" ? "skill" : "сервер"} у агентов проекта` : `вернуть ${noun === "skill" ? "skill" : "сервер"} агентам проекта`);
}

// Решение о доверии: в терминале — вопрос; answer — уже данный ответ (--confirm/--deny)
function decideTrust(list: { p: PendingTrust; adapter: Adapter; t: TargetSpec; adapters?: Adapter[] }[], machine: Machine, manifest: Manifest, answer?: "yes" | "no"): number {
  let conflicts = 0;
  for (const { p, adapter, t, adapters } of list) {
    console.log(`\n${pendingText([p]).join("\n")}`);
    const a = answer ?? askTrust(p, (q) => ask!.line(q));
    if (!a) {
      console.log(p.team ? `  решение отложено — когда решите: miksy trust ${quoteArg(p.rel || p.dir)} (sync спросит снова, если команда изменит серверы)` : "  решение отложено — спрошу при следующем sync");
      continue;
    }
    saveDecision(p, a);
    // Серверы команды (круг 12s): решение — о передаче другим агентам; записать или убрать их — sync этих агентов в проекте
    if (p.team) {
      console.log(`  решение «${a === "yes" ? "передавать" : "не передавать"}» сохранено в local/trust.json`);
      if (!runAgents.size) runAgents = new Set(agentsFor(machine).map((x) => x.id));
      for (const x of adapters ?? [adapter]) conflicts += runTarget("sync", x, machine, t, manifest, {}, false);
      continue;
    }
    // Сохраняется решение, а не доверие: поставлено ли оно — строки ниже (круг 11r)
    console.log(`  решение «${a === "yes" ? "доверять" : "не доверять"}» сохранено в local/trust.json`);
    conflicts += applyTrust(adapter, machine, t, manifest, a);
  }
  return conflicts;
}

// Каталоги, где агенты уже работали (их реестры проектов): тоже проекты, и без git

// Каталог для root add, который сам проект: git-репо (без проектов внутри), проект или цель target: true другого
// корня, каталог с записанным miksy. Текст — общий с мастером setup (projectRootText); иначе null
function projectRoot(dir: string, machine: Machine, roots: Root[]): string | null {
  const at = locate(dir, roots);
  const group = at && at.rel !== "" ? listGroups(machine).some((g) => sameKey(g.abs, dir)) : false;
  const recorded = Object.keys(loadManifestMoved(machine).manifest.targets).some((id) => fold(id.slice(id.indexOf("|") + 1)) === fold(pathKey(dir)));
  return projectRootText(dir, machine.home, roots, { group, recorded });
}

// Цель одного sync (и sync --out): по пути или (без пути) по текущему каталогу.
// Без пути — только то, что и так цель: проект (git-репо или каталог, где работал агент) или его
// подпапка, цель target: true или её подпапка (ближайшая цель вверх). Корень workspace, каталог без git,
// который не цель, и каталог вне workspace — ошибка с подсказкой, без записи: новую цель создают явно.
// Явный путь — как раньше: проект вверх до git, иначе сам каталог; plain — он не цель (sync --all его
// не обновит) — предупредить
function syncProject(path: string | undefined, machine: Machine, out: boolean): { p: Project; plain: boolean } {
  const roots = machineRoots(machine);
  const list = roots.map((r) => r.path).join(", ");
  const how = out ? "sync --out без пути показывает" : "sync без пути пишет";
  const rootError = (abs: string) => new UsageError(`${abs} — корень workspace, а не проект: ${path === undefined || path === "." ? `${out ? "sync --out" : "sync"} без пути (и с путём «.»)` : "sync <путь>"} — для одного проекта. Все проекты — miksy sync --all, домашние настройки агентов — miksy sync --global`);
  const groups = listGroups(machine);
  const known = agentDirs(machine);
  const isGroup = (d: string) => groups.find((g) => sameKey(g.abs, d));
  if (path === undefined) {
    const cwd = slash(realPath(process.cwd()));
    // Служебные каталоги miksy (копии и бэкапы в out/, local/, dist/ движка и конфигурации) — не проекты:
    // их пропускают projects, sync --all и target
    if (serviceDir(cwd))
      throw new UsageError(`${cwd} — служебный каталог miksy (копии, бэкапы, сборки): настройки сюда не пишутся. Проект — miksy ${out ? "sync <путь проекта> --out <каталог>" : "sync <путь проекта>"}; все проекты — miksy sync --all`);
    const at = locate(cwd, roots);
    if (!at) {
      // Совет — по месту: каталог, в котором лежит корень (D:\ при корне D:/ai), домашний или корень диска
      // корнем делать не стоит — им стал бы весь диск или дом
      // В git-репо (или его подкаталоге) — что сделает его проектом: корень — папка, где он лежит (корнем сам репо
      // стал бы папкой с проектами, а не проектом, — рецензия 6x, B3)
      const holds = roots.find((r) => inside(r.path, cwd));
      const unsafe = unsafeWorkspace(cwd, machine.home);
      // Репо — дом или диск целиком (dotfiles и т. п.) — не проект: подсказка как вне git
      const above = holds ? null : repoAbove(cwd);
      const repo = above && !unsafeWorkspace(above, machine.home) ? above : null;
      const hint = holds ? `в нём лежит корень workspace ${holds.path} — перейдите в каталог проекта внутри него`
        : repo ? `${sameKey(repo, cwd) ? "это git-репо" : `каталог лежит в git-репо ${repo}`} вне workspace. Чтобы miksy писал в него настройки проекта, ${outsideRepoAdvice(repo, machine.home, roots)}`
        : unsafe ? `корнем его делать не стоит (${unsafe})`
        // Корень — папка с проектами: без проектов внутри root add . дал бы «Проектов в нём: 0» (рецензия 6y)
        : containsProjects(cwd) ? "сделать этот каталог корнем workspace — miksy root add ."
        : `проектов (git-репо) в нём нет, а корень workspace — папка с проектами. Сделать его проектом — git init в нём, затем ${outsideRepoAdvice(cwd, machine.home, roots)}; если сюда вы будете класть проекты — miksy root add .`;
      throw new UsageError(`${cwd} — каталог вне workspace (${list}); ${how} настройки проекта, в каталоге которого вы находитесь. Здесь: ${hint}; ${out ? "домашние настройки агентов в песочницу — miksy sync --global --out <каталог>" : "домашние настройки агентов — miksy sync --global"}`);
    }
    // Корень, содержащий домашний каталог, отклоняет projectTarget — своим сообщением (про дом)
    if (!at.rel) {
      if (inside(machine.home, cwd)) return { p: findProject(cwd, roots), plain: false };
      throw rootError(cwd);
    }
    const up = enclosingTarget(cwd, at.root, machine);
    if (up) return { p: up, plain: false };
    throw new UsageError(`${cwd} — не проект: каталог без git и не цель${containsProjects(cwd) ? " (внутри — проекты)" : ""}; ${how} настройки только проекту или цели. Сделать его проектом — git init, целью без git — miksy target; все проекты — miksy sync --all`);
  }
  const p = findProject(path, roots);
  if (roots.some((r) => sameKey(r.path, p.abs)) && !inside(machine.home, p.abs)) throw rootError(p.abs);
  const plain = !existsSync(join(p.abs, ".git")) && !isGroup(p.abs) && !known.has(fold(pathKey(p.abs)));
  return { p, plain };
}

const tilde = (s: string) => (TILDE.test(s) ? slash(expandHome(s, homeDir())) : s);

// Одна команда miksy: код выхода (0 — успех, 1 — ошибка или проблемы doctor, 3 — только конфликты). Ошибки — исключения
// (UsageError — код 2, Cancelled — отказ в подтверждении). io.ask — вопросы (по умолчанию — терминал,
// если он есть); io.observe — план каждой цели sync/clean. Кеш git — на одну команду (если включён)
// Пишет ли команда (учёт, local/, файлы агентов): только такие берут замок записи (круг 12l, src/runlock.ts). Читающие —
// doctor, explain, skills, projects, version, secret, списки без имени, --dry-run и sync --out (только песочница)
function writes(cmd: string, flags: Record<string, string>, positional: string[]): boolean {
  if ("dry-run" in flags) return false;
  if (cmd === "sync") return !("out" in flags);
  if (cmd === "update") return !("check" in flags);
  if (cmd === "root") return positional.length > 0;
  if (cmd === "agent") return positional.length === 2;
  // off|on без имени — только список
  if (cmd === "mcp" || cmd === "skill") return positional.length >= 2;
  return ["clean", "trust", "target", "adopt", "move", "restore", "setup", "downgrade"].includes(cmd);
}
// Глубина вложенных runCommand: замок берёт только верхняя команда (мастер → sync, agent add → sync — тот же запуск)
let depth = 0;

export function runCommand(cmd: string, rest: string[], io: { ask?: Ask | null; observe?: (r: TargetReport) => void; hints?: boolean } = {}): number {
  const parsed = parseArgs(cmd, rest);
  // «~», «~/…» и «~\…» в путях — домашний каталог: PowerShell 5.1 передаёт «~» программе как есть (выпуск 0.2.1, A4).
  // Имена (adopt <путь> <имя>) и значения других флагов так не начинаются
  const positional = parsed.positional.map(tilde);
  const flags = "out" in parsed.flags ? { ...parsed.flags, out: tilde(parsed.flags.out) } : parsed.flags;
  ask = io.ask !== undefined ? io.ask : process.stdin.isTTY ? terminalAsk : null;
  observe = io.observe ?? null;
  hints = io.hints ?? true;
  resetRun();
  resetModes();
  tolerateOpenLocal(false);
  if (gitCaching()) cacheGit();
  // Кеш путей — только командам, которые ничего не пишут: doctor и sync/clean с --dry-run (круг 10k, src/paths.ts).
  // Вложенный запуск (план setup/update — sync --dry-run) кеширует своё и по выходе возвращает внешнее состояние
  const paths = cachePaths(cmd === "doctor" || (["sync", "clean"].includes(cmd) && "dry-run" in flags));
  const outer = skippedReason();
  resetSkipped();
  // Ворота проверки файлов настроек (круг 12f, src/load.ts): у каждого запуска свои
  const outerGate = swapGate();
  const top = depth === 0;
  depth++;
  try {
    // Замок записи — до любых записей; занят другим miksy — ожидание до 30 с, затем отказ (круг 12l)
    if (top && writes(cmd, flags, positional)) acquireLock(`${cmd}${rest.length ? " " + rest.join(" ") : ""}`.slice(0, 120));
    // Чужая запись идёт сейчас: проверка и план могут показать промежуточное (только при живом процессе: брошенный замок
    // после Ctrl+C — молча)
    if (top && !writes(cmd, flags, positional) && (cmd === "doctor" || "dry-run" in flags)) {
      const w = otherWriter();
      if (w) console.log(`Идёт запись другим miksy: ${holderText(w)} — ${cmd === "doctor" ? "проверка" : "план"} может показать промежуточное состояние; повторите после него.\n`);
    }
    let code = command(cmd, flags, positional, parsed.tail);
    // Номер этой машины не получен (круг 10z-2, src/machineid.ts): проекты с git отложены — одна строка, код не 0
    const why = skippedReason();
    if (why) {
      console.log(`\n${why}: в проекты с git ${cmd === "doctor" ? "проверка не заглядывала" : "ничего не записано и ничего не убрано"} — повторите команду.`);
      code = worstCode(code, 1);
    }
    // Похожие skills у команды (круг 12q, src/skillhints.ts) — перед строкой о новой версии; план (--dry-run) показывает,
    // но не запоминает. Код возврата не меняет
    if (top && cmd === "sync" && !("out" in flags) && hintPairs.size) {
      const fresh = newHints(configRoot(), [...hintPairs.values()], !("dry-run" in flags));
      if (fresh.length) console.log(`\n${hintText(fresh)}`);
    }
    // Новая версия miksy (круг 12o, src/updatecheck.ts) — последней строкой sync (кроме плана и песочницы), doctor и
    // setup: её видят и человек, и агент, который запускал команду. Код возврата не меняет
    if (top && (cmd === "doctor" || cmd === "setup" || (cmd === "sync" && !("dry-run" in flags) && !("out" in flags)))) {
      const n = updateNotice();
      if (n) console.log(`\n${n}`);
    }
    return code;
  }
  finally {
    depth--;
    if (top) releaseLock();
    ask = null; observe = null; hints = true; restorePaths(paths); restoreSkipped(outer); swapGate(outerGate);
  }
}

// Ворота проверки файлов настроек (круг 12f): ошибки файлов, которые команда прочитала, — отказ до записи одним
// блоком; ошибки остальных файлов — предупреждение (файл, который команда не читает, ничего не запишет не так)
function gateCheck(warn: (s: string) => void) {
  const { errors, read } = closeGate();
  if (errors.length) throw new ConfigError(configErrorText(errors));
  const others = [...configScan().errors].filter(([file]) => !read.has(file)).flatMap(([, lines]) => lines);
  if (others.length) warn(`${OTHER_ERRORS}:\n${others.map((l) => "  " + l).join("\n")}\n`);
}
// Предупреждения о форме всех файлов настроек: неизвестные ключи и замечания (sync, explain)
function shapeNotes(warn: (s: string) => void) {
  const scan = configScan();
  if (scan.unknown.length) warn(`${UNKNOWN_KEYS}: ${scan.unknown.join(", ")}\n`);
  for (const s of scan.soft) warn(`${s}\n`);
}

function command(cmd: string, flags: Record<string, string>, positional: string[], tail?: string[]): number {
  let code = 0;
  // Запись в local/backups отказана (ссылка с открытой или несуществующей целью) — пишущие команды останавливаются в
  // начале, до вопросов и записи; их --dry-run — та же строка и код 1 (выпуск 0.2.2, круг 8c, C10; рецензия A, п. 7)
  if (["sync", "clean", "trust", "target", "adopt", "move", "restore"].includes(cmd) || (cmd === "root" && ["add", "remove"].includes(positional[0])) || ((cmd === "mcp" || cmd === "skill") && positional.length >= 2) || (cmd === "agent" && positional.length === 2)) {
    const refuse = backupsRefusal();
    if (refuse) {
      if ("dry-run" in flags) { console.log(`Ошибка (запуск откажет): ${refuse}`); return 1; }
      throw new Error(refuse);
    }
  }
  switch (cmd) {
    case "secret": {
      // Значение — в stdout без перевода строки и больше ничего (труба); ошибка — исключение без значения (stderr, код 1)
      const name = positional[0];
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new UsageError(`имя секрета — буквы, цифры и «_», как в local/secrets.env: miksy secret <ИМЯ>`);
      // miksy secret ИМЯ [--line "…{}…"] [--env ПЕРЕМЕННАЯ] -- <команда> (круг 11n): miksy сам запускает команду и отдаёт
      // ей значение — в stdin или в переменную окружения; код возврата — её
      if (tail !== undefined) {
        try {
          return runWithSecret(name, process.cwd(), loadMachine(), tail, { line: flags.line, env: flags.env });
        } catch (e) {
          if (!(e instanceof CommandNotFound)) throw e;
          console.error(`Ошибка: ${e.message}`);
          return 127; // как у оболочек: команда не найдена
        }
      }
      if ("line" in flags || "env" in flags) throw new UsageError(`--line и --env — только с командой: miksy secret ${name} --line "…{}…" -- <команда>`);
      process.stdout.write(secretValue(name, process.cwd(), loadMachine(), !!process.stdout.isTTY, "show" in flags));
      break;
    }

    case "explain": {
      // Как sync для своего пути: ошибки формы в файлах, которые нужны этому месту, — отказ (gateCheck ниже)
      openGate("collect");
      const machine = loadMachine();
      const roots = machineRoots(machine);
      let title: [string, string][];
      let cfg: Resolved;
      let teamT: TargetSpec | undefined;
      // Без пути — текущий каталог (как sync); --global — домашние настройки агентов. Каталог вне всех
      // корней workspace получает только глобальные настройки — их и показываем
      if (positional[0] !== undefined && !existsSync(driveRoot(positional[0]))) findProject(positional[0], roots); // понятная ошибка «каталога нет»
      const abs = "global" in flags ? "" : slash(realPath(resolve(driveRoot(positional[0] ?? "."))));
      // Без пути в служебном каталоге miksy — как у sync: это не проект
      if (abs && positional[0] === undefined && serviceDir(abs))
        throw new UsageError(`${abs} — служебный каталог miksy (копии, бэкапы, сборки): настроек он не получает. Что получит проект — miksy explain <путь проекта>`);
      const place = abs ? locate(abs, roots) : null;
      const many = roots.length > 1 || roots.some((r) => r.tree);
      // Вложенный корень — справка: внутри какого корня он лежит
      const rootRows = (r: Root, tree: string): [string, string][] => {
        const outer = outerRoot(r, roots);
        return many ? [["Корень", `${r.path}${outer ? ` (внутри корня ${outer.path})` : ""}`], ["Место в дереве", `layers/tree${tree ? `/${tree}` : ""}`]] : [];
      };
      if (!abs) {
        ({ cfg } = globalTarget(machine));
        title = [["Цель", `домашний каталог агентов (${machine.home})`], ["ОС", machine.os]];
      } else if (!place) {
        ({ cfg } = globalTarget(machine));
        title = [["Каталог", abs], ["Цель",`вне workspace — только глобальные настройки (${machine.home})`], ["ОС", machine.os]];
      } else if (!place.rel) {
        // Сам корень — не цель: показываем слои, общие для его проектов
        cfg = merge(layersOf(place.tree, machine), machine.os);
        title = [["Корень workspace", place.abs], ...rootRows(place.root, place.tree).slice(1), ["Цель", "корень — не цель; это слои, общие для его проектов (каждый проект получит ещё свои)"], ["ОС", machine.os]];
      } else {
        // Без пути — как sync без пути (подпапка цели — сама цель); каталог без git, который не цель, —
        // его слои с пометкой, что настроек он не получает
        let p = findProject(abs, roots);
        let plain = !existsSync(join(p.abs, ".git"));
        if (plain) {
          try { ({ p, plain } = syncProject(positional[0], machine, false)); }
          catch (e) { if (!(e instanceof UsageError)) throw e; }
        }
        const t = projectTarget(p.abs, p.rel, machine, p.nested);
        cfg = t.cfg;
        teamT = t;
        title = [[t.target.scope === "project" && t.target.group ? (t.target.nested ? "Цель-группа" : "Цель без git") : plain ? "Каталог без git" : "Проект", t.title], ["Каталог", p.abs], ...rootRows(p.root, p.rel), ["ОС", machine.os]];
        // Раздел корня внутри чужого места — справка с рекомендацией
        const note = branchNote(p.root, roots);
        if (note) title.push(["Раздел дерева слоёв", note]);
        if (plain)
          title.push(["Цель", `не проект и не цель — sync --all его не обновит (sync <путь> запишет разово); сделать целью — miksy target, проектом — git init`]);
        // Ниже группы: агенты, читающие правила родительских каталогов (Claude), получают здесь только отрезок
        const below = cfg.below;
        if (below) title.push(
          ["Группа выше", below.groups.map((g) => g.rel).join(" → ")],
          ["Claude здесь", `правила только слоёв ${below.layers.join(" → ") || "—"} (остальные — из файлов групп выше)`]);
      }
      // Предупреждения о форме файлов настроек — как в sync
      const note = (s: string) => console.log(`предупреждение: ${s}`);
      gateCheck(note);
      shapeNotes(note);
      title.unshift(["Конфигурация", slash(configRoot())]);
      title.unshift(["Движок miksy", slash(ENGINE)]);
      const known = loadSecrets();
      console.log(formatResolved(title, cfg, machine, known));
      // Серверы команды (круг 12s): кто видит сам, кому miksy передаёт, кому нет и почему
      if (teamT) for (const l of teamExplain(teamT, machine, agentsFor(machine))) console.log(l);
      // Секреты, которые skills этого места получают через miksy secret (круг 11k): имена и слой, без значений
      // Служебный каталог (явным путём) — секреты там не выдаются: строка-пояснение, а не ошибка (круг 11l)
      const service = !!abs && serviceDir(abs);
      const forSkills = service ? [] : abs ? placeSkillSecrets(abs, machine).names : cfg.skillSecrets ?? [];
      if (service) console.log("\nСекреты для skills: служебный каталог miksy (копии, бэкапы, сборки) — miksy secret здесь их не выдаёт");
      if (forSkills.length) {
        console.log("\nСекреты для skills (miksy secret; значения — в local/secrets.env)");
        for (const s of forSkills) console.log(`  ${s.item.padEnd(24)}${s.layer}${s.item in known ? "" : "   НЕТ в local/secrets.env"}`);
      }
      if (place) console.log("\n(+ глобальные слои — см. `miksy explain --global`)");
      break;
    }

    case "skills": {
      const machine = loadMachine();
      const mine = agentsFor(machine, flags.agent).map((a) => a.id) as AgentId[];
      const list = "all" in flags
        ? allProjects(machine, undefined, (w) => console.log("предупреждение: " + w))
        : positional[0] ? [findProject(positional[0], machineRoots(machine))]
        : (() => { throw new UsageError("укажите путь проекта или --all"); })();
      let total = 0, broken = 0, unseen = 0;
      for (const p of list) {
        const r = scanTeamSkills(p.abs, READERS);
        if ("all" in flags && !r.skills.length && !r.commands.length) continue;
        console.log(formatTeamSkills(p.rel, r, mine) + "\n");
        total += r.skills.length;
        broken += r.skills.filter((s) => s.copies.some((c) => c.issues.length)).length;
        unseen += r.skills.filter((s) => mine.some((a) => !s.seenBy.includes(a))).length;
      }
      console.log(`Итого skills: ${total}; с ошибками хотя бы в одной копии: ${broken}; не видны хотя бы одному из ваших агентов (${mine.join(", ")}): ${unseen}`);
      break;
    }

    case "projects": {
      const machine = loadMachine();
      const warn = (w: string) => console.log("предупреждение: " + w);
      const groups = listGroups(machine, warn);
      const repoNote = workspaceRepoNote(machine, groups);
      if (repoNote) warn(repoNote);
      for (const n of [...rootNotes(machine, groups), ...clashNotes(machine)]) warn(n);
      const roots = machineRoots(machine);
      // Вложенный корень — справка у самого корня
      if (roots.length > 1 || roots.some((r) => r.tree))
        console.log(`Корни workspace (${roots.length}):\n${roots.map((r) => { const o = outerRoot(r, roots); return `  ${rootText(r)}${o ? `  (внутри корня ${o.path})` : ""}${rootExists(r) ? "" : "  — недоступен"}`; }).join("\n")}\n`);
      const gdirs = new Set(groups.map((g) => fold(g.abs)));
      const list = allProjects(machine, flags.agent ? agentsFor(machine, flags.agent) : undefined, warn).filter((p) => !gdirs.has(fold(pathKey(p.abs))));
      const rows = [
        ...groups.map((g) => ({ rel: titleOf(g.rel, g.root, machine), note: `   (${markedKind(g)}: target: true в layer.yaml${g.git ? ", git-репо" : ""})` })),
        ...list.map((p) => ({ rel: titleOf(p.rel, p.root, machine), note: p.nested ? `   (внутри есть другие проекты — ${rulesExample()} сюда не пишется)` : "" })),
      ].sort((a, b) => a.rel.localeCompare(b.rel));
      for (const r of rows) console.log(r.rel + r.note);
      console.log(`\nВсего: ${list.length}${groups.length ? `; помечено целями (target: true): ${groups.length}` : ""}`);
      break;
    }

    case "sync":
    case "clean": {
      // sync — отказ до записи, если в файлах, которые он читает, ошибки формы (gateCheck ниже); clean убирает записанное
      // и при сломанной конфигурации — без проверки
      openGate(cmd === "sync" ? "collect" : "ignore");
      const machine = loadMachine();
      if (cmd === "sync") {
        const naked = layerSecrets();
        if (naked.mcp.length)
          console.log(`ВНИМАНИЕ: секреты открытым текстом в слоях (уйдут в git конфигурации) — вынесите значения в local/secrets.env, в слое оставьте \${ИМЯ}:\n${naked.mcp.map((l) => "  " + l).join("\n")}\n`);
        if (naked.skills.length)
          console.log(`ВНИМАНИЕ: секреты в skills слоёв (уйдут в git конфигурации; значения скрыты) — ${SKILL_SECRETS_ADVICE}:\n${naked.skills.map((l) => "  " + l).join("\n")}\n`);
        const unread = ignoredLayerParts();
        if (unread.length) console.log(`предупреждение: ${ignoredText(unread)}\n`);
        shapeNotes((s) => console.log(`предупреждение: ${s}`));
        const wide = wideSkillSecrets();
        if (wide.length) console.log(`предупреждение: ${WIDE_SKILL_SECRETS}:\n${wide.map((l) => "  " + l).join("\n")}\n`);
        // Команда miksy старого вида (движок обновили git pull, без update или setup): ею агенты запускают MCP-серверы
        for (const p of shimNotes(machine.home, machine.os, false).problems) console.log(`предупреждение: ${p}\n`);
      }

      // Одна цель sync — проект по пути или (без пути) текущего каталога: проверка до учёта и записи
      const single = cmd === "sync" && !("all" in flags) && !("global" in flags) ? syncProject(positional[0], machine, "out" in flags) : null;
      const one = single?.p ?? null;
      if (cmd === "clean" && !positional[0] && !("all" in flags) && !("global" in flags))
        throw new UsageError("clean убирает записанное — только явно: укажите путь проекта, --global или --all");
      if (single?.plain && !("out" in flags))
        console.log(`предупреждение: ${one!.rel} — каталог без git и не цель: sync --all его не обновит (и doctor не проверит). Сделать целью — miksy target ${quoteArg(one!.abs)}\n`);
      // Раздел этой цели совпал с разделом другого корня: его слои получат обе папки
      if (one) for (const c of treeClashes(machineRoots(machine)).filter((c) => inside(one.abs, c.dir) || inside(one.abs, c.root.path)))
        console.log(`предупреждение: ${clashText(c)}\n`);

      if (cmd === "sync" && "out" in flags) {
        const p = one;
        const t = p ? projectTarget(p.abs, p.rel, machine, p.nested) : globalTarget(machine);
        gateCheck((s) => console.log(`предупреждение: ${s}`));
        const secrets = loadSecrets();
        const { manifest } = loadManifestMoved(machine);
        const adapters = agentsFor(machine, flags.agent);
        // Путь — от текущего каталога; песочница проверяется до любых записей
        const out = slash(resolve(process.cwd(), flags.out));
        const dryRun = "dry-run" in flags;
        prepareSandbox(out, dryRun);
        console.log(`${t.title}\nСлои: ${t.cfg.layers.join(" → ")}\nПесочница: ${out}`);
        for (const adapter of adapters) {
          console.log("");
          // keep — как в настоящем sync: пропущенный сервер, записанный раньше, остаётся в own-файле
          const rendered = renderFor(adapter, t, machine, secrets, manifest.targets[targetId(adapter, t.target)]);
          console.log(syncOut(adapter, rendered, t.target, machine, out, dryRun, secrets, launcherFor(adapter, t.target, machine)));
        }
        if (dryRun) console.log("\n--dry-run: ничего не записано.");
        break;
      }

      // sync --all пишет во все репо workspace: при неверном workspace (корень, ~) — подтверждение до обхода
      const writeAll = cmd === "sync" && "all" in flags && !("dry-run" in flags);
      const roots = machineRoots(machine);
      const unsafe = roots.flatMap((r) => { const why = unsafeWorkspace(r.path, machine.home); return why ? [`${r.path} — ${why}`] : []; });
      if (writeAll && unsafe.length) {
        const reason = `workspace ${unsafe.join("; ")}: sync --all запишет конфиги во все git-репо внутри`;
        // sync после root add --yes (круг 11x, решение владельца): этот вопрос --yes корня не снимает; без терминала —
        // отказ с точной командой, корень уже записан
        if ("root-add" in flags && !ask) throw new UsageError(`корень записан, настройки проектам — нет: ${reason}. Проверьте план (miksy sync --all --dry-run) и подтвердите: miksy sync --all --yes`);
        confirm(reason, flags);
      }

      const warn = (w: string) => console.log("предупреждение: " + w);
      allMode = "all" in flags;
      runGroups = "global" in flags ? [] : listGroups(machine, allMode ? warn : undefined);
      const repoNote = allMode && workspaceRepoNote(machine, runGroups);
      if (repoNote) warn(repoNote);
      if (allMode) for (const n of [...rootNotes(machine, runGroups), ...clashNotes(machine)]) warn(n);
      // Учёт — с переездами каталогов: sync и clean сохраняют перенос до записи целей
      const { manifest, moves, rootsChanged } = loadManifestMoved(machine, "global" in flags ? undefined : runGroups);
      // Номер машины сменился (круг 10z-3, DESIGN §8.3): --machine-was и --machine-other принимают только номер, под
      // которым учёт этой машины записывал блоки (Manifest.machine), — номер другой машины из exclude не годится
      for (const k of ["machine-was", "machine-other"]) {
        const v = cmd === "sync" ? flags[k] : undefined;
        if (v === undefined) continue;
        // Нынешний номер этой машины: менять нечего — ничего не записывается (круг 10z-4)
        if (!machineUnknown() && v === machineId()) {
          console.log(`--${k} ${v}: это номер этой машины — менять нечего.`);
          return 0;
        }
        // От номера уже отказались через --machine-other (круг 10z-4): повтор — «уже сделано», --machine-was — отмена отказа
        const refused = manifest.machineOther?.includes(v) ?? false;
        if (k === "machine-other" && refused) {
          console.log(`Номер ${v} учёт уже не считает своим (miksy sync --machine-other) — ничего делать не нужно. Если это была переустановка этой машины — miksy sync --all --machine-was ${v}.\n`);
          continue;
        }
        if (v !== manifest.machine && !(k === "machine-was" && refused)) {
          console.log(`--${k} ${v}: под этим номером учёт этой машины блоки не записывал${manifest.machine ? ` (его номер — ${manifest.machine})` : ""} — это номер другой машины, её блоки не трогаю. Прежний номер этой машины и команду подскажет miksy doctor.`);
          return 1;
        }
        if (machineUnknown()) { noteSkipped(); return 1; }
        if (k === "machine-other" && !("dry-run" in flags)) {
          // local/ перенесён с другого компьютера: номер X — той машины; учёт перестаёт считать его своим, блоки X не
          // трогаются; номер запоминается — ошибочный отказ отменяет --machine-was X
          manifest.machine = ensureMachineId();
          manifest.machineOther = [...new Set([...(manifest.machineOther ?? []), v])].sort();
          saveManifest(manifest);
          console.log(`Номер ${v} учёт больше не считает своим: блоки с ним — другой машины, их файлы clean не убирает. Номер этой машины — ${manifest.machine}. Если это была переустановка этой машины — miksy sync --all --machine-was ${v}.\n`);
        }
      }
      const newer = newerLedger(manifest.engine);
      if (newer) console.log(`предупреждение: ${newer}\n`);
      // Проект (цель), который стал корнем workspace: записанное в него раньше не висит молча
      if (allMode) for (const d of rootedTargets(manifest, machine)) warn(rootedText(d, machine));
      if (moves.length) {
        console.log(`${"dry-run" in flags ? "План: учёт miksy переедет вслед за каталогами" : "Учёт miksy перенесён вслед за каталогами"}:\n${movesText(moves).join("\n")}\n`);
        if (!("dry-run" in flags)) saveMoves(manifest, moves);
      }
      const targets = allMode
        ? allTargets(machine, runGroups, warn)
        : "global" in flags ? [globalTarget(machine)]
        : one ? [projectTarget(one.abs, one.rel, machine, one.nested, runGroups)]
        : [vanishedTarget(positional[0], manifest, machine) || (() => { const p = findProject(positional[0], roots); return projectTarget(p.abs, p.rel, machine, p.nested, runGroups); })()];
      // Ошибки формы в прочитанных файлах — отказ до записи целей (clean — без проверки)
      if (cmd === "sync") gateCheck(warn);
      else closeGate();
      // Строки local/secrets.env не по форме: секрет из них не задан — сказать до записи, без текста строк (круг 12h)
      if (cmd === "sync") for (const p of secretsProblems()) warn(envProblemText(p));

      // Своя замена встроенного skill miksy: одна строка, когда встроенный сменился с прошлого sync --global этой машины
      // (хеш — в учёте), а не на каждом sync (круг 11j). Замены нет — учёт не трогаем (sync без изменений оставляет его
      // байт в байт); учёт более новой версии miksy не переписываем (его отметку переписывает только setup)
      let builtinSeen: string | null = null;
      if (cmd === "sync" && "global" in flags) {
        const now = builtinHash();
        const own = now && manifest.builtinSkill !== now ? builtinCopies(selectGlobal(loadMap(), machine.os).map((n) => loadLayer(n))).filter((c) => !c.stale) : [];
        if (own.length) {
          for (const c of own) console.log(`предупреждение: ${builtinCopyText(c, configRoot())}\n`);
          // В учёт — после успешной синхронизации (круг 11l): упадёт sync — строка повторится в следующий раз
          if (!("dry-run" in flags) && !newerLedger(manifest.engine)) builtinSeen = now;
        }
      }
      const adapters = agentsFor(machine, flags.agent);
      runAgents = new Set(adapters.map((a) => a.id));
      // «Забыть» каталог — и записанное туда агентами, которых убрали из agents без clean: данных на диске больше нет,
      // учёт о них не нужен ни одному агенту; так же считает и вопрос «забыть?», и root remove (выпуск 0.2.1, A14).
      // С --agent — только он
      const forgetting = cmd === "clean" && !flags.agent ? Object.values(ADAPTERS) : adapters;
      if (allMode) {
        // Цели до записи: известные (уже в учёте) — списком, новые — по одной в строке
        const known = new Set(Object.keys(manifest.targets).map((id) => id.slice(id.indexOf("|") + 1).toLowerCase()));
        const fresh = targets.filter((t) => t.target.scope === "project" && !known.has(t.target.dir.toLowerCase()));
        const old = targets.filter((t) => !fresh.includes(t));
        const marked = targets.filter((t) => t.target.scope === "project" && t.target.group);
        const groupTitles = marked.filter((t) => t.target.scope === "project" && t.target.nested).map((t) => t.title);
        const bareTitles = marked.filter((t) => !groupTitles.includes(t.title)).map((t) => t.title);
        console.log(`${cmd} --all: workspace ${roots.map(rootText).join(", ")}; проектов: ${targets.length - marked.length}; агенты: ${adapters.map((a) => a.id).join(", ")}`);
        // Проектов нет ни в одном корне — что делать дальше, а не голое «проектов: 0» (круг 11x)
        if (cmd === "sync" && !targets.length && roots.some(rootExists))
          console.log(`  проектов пока нет: положите в папку с проектами (корень workspace) git-репо (или создайте — git init в папке проекта) и запустите miksy sync --all снова — miksy их найдёт`);
        if (groupTitles.length) console.log(`  группы (${groupTitles.length}): ${groupTitles.join(", ")}`);
        if (bareTitles.length) console.log(`  цели без git (${bareTitles.length}): ${bareTitles.join(", ")}`);
        if (old.length) console.log(`  уже в учёте (${old.length}): ${old.map((t) => t.title).join(", ")}`);
        if (fresh.length) console.log(`  новые — miksy в них ещё не писал (${fresh.length}):\n${fresh.map((t) => "    " + t.title).join("\n")}`);
        const plain = cmd === "sync" ? plainDirs(roots, runGroups, targets) : [];
        if (plain.length) console.log(`  ${plainText(plain)}`);
        // root add --yes — «да» и на этот вопрос (круг 11x)
        if (writeAll && fresh.length > NEW_TARGETS_LIMIT && !("root-add" in flags))
          confirm(`новых целей: ${fresh.length} (больше ${NEW_TARGETS_LIMIT}) — miksy создаст файлы в каждом из этих репо`, flags);
      }
      // clean каталога, до которого не дотянуться: достижимое убирается, записанное внутри — остаётся в учёте
      // (miksy узнает свои файлы, когда диск вернётся) или забывается: --forget или «да» на вопрос
      const unreachable = cmd === "clean" ? strandedTargets(targets, manifest, forgetting, machine, adapters) : [];
      for (const s of unreachable) {
        let drop = "forget" in flags;
        if (!drop && ask && !("dry-run" in flags))
          drop = ask.yes(`Каталога ${s.dir} нет: диск не подключён или данных больше нет? Забыть записанное туда (${files(s.count)})?`, false);
        forgetDirs.set(fold(pathKey(s.dir)), drop);
      }
      let conflicts = 0;
      // Права local/: проверка одним снимком; исправление — только при открытых путях
      if ("dry-run" in flags) {
        const access = checkLocalAccess();
        // Диск без прав (круг 12g): настоящий sync откажет — и --dry-run тоже, тем же текстом
        if (access.noPerms && cmd === "sync") throw new Error(noPermsText(access.noPerms));
        if (access.noPerms) warn(noPermsText(access.noPerms));
        else if (access.bad.length) console.log(`\nДоступ к local/ (секреты и учёт этой машины): ${localAccessText(access)} — sync закроет его только для вас.`);
        for (const l of access.links) warn(l);
      } else {
        // clean секретов не пишет — на диске без прав убирает записанное с предупреждением (круг 12g)
        if (cmd === "clean") tolerateOpenLocal(true);
        const access = ensurePrivateLocal();
        if (access.fixed) console.log("\nДоступ к local/ (секреты и учёт этой машины): закрыт — теперь только для вас.");
        for (const l of access.warnings) warn(l);
      }
      const printedFormer = new Set<string>();
      for (const adapter of adapters) {
        if (adapters.length > 1) console.log(`\n=== ${adapter.id}`);
        // Папка настроек агента (круг 12m): её нет — агент пропущен (ошибка, код 1); сменилась — строка о переезде
        if (cmd === "sync" && agentDirStop(adapter, machine, manifest, flags)) continue;
        // Снятая пометка группы: её наследуемые файлы действовали бы на цели ниже (задвоение правил) —
        // убираем по учёту до остальных целей. Каталог, ставший обычной целью, пересчитает её sync
        if (allMode) for (const fg of formerGroups(manifest, adapter, runGroups, machine)) {
          if (targets.some((t) => t.target.scope === "project" && fold(pathKey(t.target.dir)) === fold(fg.dir))) continue;
          if (!printedFormer.has(fg.dir)) console.log(`пометка target: true снята: ${fg.rel} — убираю записанное туда по учёту`);
          printedFormer.add(fg.dir);
          conflicts += runTarget("clean", adapter, machine, formerTarget(fg), manifest, flags, false);
        }
        for (const t of targets) conflicts += runTarget(cmd, adapter, machine, t, manifest, flags, targets.length > 1);
        if (cmd === "sync") rememberAgentDir(adapter, machine, manifest, flags);
      }
      // Агенты вне agents: только забываемые каталоги, где у них есть учёт
      for (const adapter of forgetting.filter((a) => !adapters.includes(a))) {
        const gone = targets.filter((t) => t.target.scope === "project" && forgetDirs.get(fold(pathKey(t.target.dir))) === true && manifest.targets[targetId(adapter, t.target)]);
        if (!gone.length) continue;
        console.log(`\n=== ${adapter.id} (нет в agents — забывается и его учёт)`);
        for (const t of gone) conflicts += runTarget(cmd, adapter, machine, t, manifest, flags, gone.length > 1);
      }
      // Лишние файлы секретов: не нужны ни целям этого запуска, ни остальным целям учёта
      for (const s of unreachable) console.log(`\n${strandedText(s, forgetDirs.get(fold(pathKey(s.dir)))!, "dry-run" in flags, machine, flags.agent)}`);
      // Папки нет, а в учёте о ней — только отметка «проект забыт» (записей нет: clean до неё не доходит и молчал бы):
      // сказать, что осталось и чем убрать; с --forget — убрать отметку (выпуск 0.2.2, A3 е)
      if (cmd === "clean") for (const t of targets) {
        if (t.target.scope !== "project") continue;
        const dir = t.target.dir;
        if (!stranded(dir, machine) || unreachable.some((s) => s.dir === dir)) continue;
        const ids = forgetting.map((a) => targetId(a, t.target)).filter((id) => manifest.forgotten?.[id]);
        if (!ids.length) continue;
        const names = ids.map((id) => id.slice(0, id.indexOf("|"))).join(", ");
        const only = flags.agent ? ` --agent ${flags.agent}` : "";
        if (!("forget" in flags)) {
          console.log(`\nПапки ${dir} нет (${outsideRoots(dir, machine) ? "она вне workspace" : "её корень недоступен"}): записанного туда учёт не помнит, осталась только отметка «проект забыт» (${names}) — по ней miksy узнает свои файлы, если папка вернётся (тогда — miksy clean ${quoteArg(dir)}${only}). Папки больше не будет — убрать отметку: miksy clean ${quoteArg(dir)} --forget${only}`);
          continue;
        }
        if (!("dry-run" in flags)) {
          for (const id of ids) delete manifest.forgotten![id];
          if (!Object.keys(manifest.forgotten!).length) delete manifest.forgotten;
          saveManifest(manifest);
        }
        console.log(`\n${"dry-run" in flags ? "План: отметка" : "Отметка"} «проект забыт» папки ${dir} (${names}) ${"dry-run" in flags ? "будет убрана" : "убрана"} из учёта.`);
      }
      // clean «забытого» проекта убрал только узнанное по уликам — сказать, что могло остаться (выпуск 0.2.1, A12)
      // И папки, где отметка «забыт» осталась только у агентов вне agents: их файлы уберёт лишь clean с --agent — без
      // подсказки человек о них не узнал бы (повторная проверка 3 круга 7c, п. 1)
      const onlyOthers = new Set<string>();
      if (cmd === "clean" && !flags.agent) {
        const enabled = new Set(agentsFor(machine).map((a) => a.id));
        for (const t of targets) {
          if (t.target.scope !== "project" || stranded(t.target.dir, machine)) continue;
          const dir = fold(pathKey(t.target.dir));
          if (!Object.keys(manifest.forgotten ?? {}).some((id) => !enabled.has(id.slice(0, id.indexOf("|"))) && fold(id.slice(id.indexOf("|") + 1)) === dir)) continue;
          if (!forgottenRun.has(t.target.dir)) onlyOthers.add(t.target.dir);
          forgottenRun.add(t.target.dir);
        }
      }
      if (cmd === "clean" && forgottenRun.size)
        console.log(forgottenHint([...forgottenRun], manifest, machine, flags.agent, "dry-run" in flags, onlyOthers));
      // clean --all не дотягивается до проектов недоступного корня и целей учёта вне workspace — итог: что осталось
      // и что сделать (выпуск 0.2.1, A13)
      if (cmd === "clean" && allMode) for (const l of leftAfterAll(manifest, machine, targets, "dry-run" in flags, [...printedFormer])) console.log(`\n${l}`);
      const needed = neededSecrets({ ...manifest, targets: Object.fromEntries(Object.entries(manifest.targets).filter(([id]) => !runSecrets.has(id))) });
      for (const names of runSecrets.values()) for (const n of names) needed.add(n);
      const pruned = pruneSecretFiles(needed, "dry-run" in flags, manifest.secretFiles ?? []);
      if (pruned.lines.length) console.log("\nФайлы секретов\n" + pruned.lines.join("\n"));
      // Учёт созданных файлов: удалённые и пропавшие с диска уходят из него
      if (!("dry-run" in flags) && manifest.secretFiles) {
        const left = manifest.secretFiles.filter((n) => !pruned.removed.includes(n) && existsSync(join(secretsDir(), n)));
        if (left.length !== manifest.secretFiles.length) {
          manifest.secretFiles = left;
          saveManifest(manifest);
        }
      }
      if (!("dry-run" in flags)) removeEmptyDirs(join(configRoot(), "local", "run"));
      // Настоящие пути корней — в учёт, даже если цели не изменились: без них цели корня-ссылки, ставшего
      // недоступным, выглядели бы пропавшими (src/load.ts: parseRoots)
      if (!("dry-run" in flags) && rootsChanged && Object.keys(manifest.targets).length) saveManifest(manifest);
      // Отметки «доверие ставил miksy» по пропавшим папкам (круг 12i)
      if (!("dry-run" in flags) && pruneTrustedBefore(manifest, machine)) saveManifest(manifest);
      // Отметки «перенесено adopt» старше ADOPTED_DAYS: цель так и не синхронизировали (исчезла, агента убрали) — прочь (круг 13a)
      if (!("dry-run" in flags) && pruneAdopted(manifest)) saveManifest(manifest);
      // Номер машины, под которым учёт записывает блоки exclude (круг 10z-2)
      if (!("dry-run" in flags) && noteMachine(manifest, undefined, flags["machine-was"])) saveManifest(manifest);
      if (builtinSeen) {
        manifest.builtinSkill = builtinSeen;
        saveManifest(manifest);
      }

      // Серверы команды без решения (круг 12s): строка и вопрос — только когда набор таких серверов проекта изменился
      // (Enter — «решить позже» — больше не спрашивает, пока набор тот же); doctor показывает их всегда
      // Записи пользователя в файлах агентов (круг 12t): новые справки — один раз; повтор сервера miksy — вопрос «убрать?»
      // в терминале (без терминала — команда в строке); все — doctor
      const seenUser = userSeen(configRoot(), [...userRun.values()].map((x) => x.e), new Set([...userDone, ...[...userRun.values()].map((x) => pathKey(x.e.file))]));
      if (seenUser.fresh.length) {
        console.log(`\nВаши записи в файлах агентов — miksy их не меняет (новое с прошлого раза; все — miksy doctor):`);
        for (const e of seenUser.fresh) console.log("  " + userText(e));
        // Вопросы в терминале (круги 12t, 12u): убрать повтор сервера miksy; заменить свою запись, которая запускает то же
        // (без полей, которых у miksy нет), вариантом miksy. Остальное — только справка
        const asks = seenUser.fresh.filter((x) => x.kind === "dupe" || (x.kind === "differs" && x.same && !x.extra?.length));
        if (!("dry-run" in flags) && ask) for (const e of asks) {
          const q = e.kind === "dupe"
            ? `Убрать вашу запись ${e.name} из ${e.file} — она повторяет ${e.of}? [y/N] (y — убрать, бэкап будет; n — оставить и больше не спрашивать; Enter — решить позже)`
            : `Заменить вашу запись ${e.name} в ${e.file} вариантом miksy (она запускает то же)? [y/N] (y — заменить, бэкап будет; n — оставить и больше не спрашивать; Enter — решить позже)`;
          const a = ask.line(q)?.trim().toLowerCase();
          if (a && /^(y|yes|д|да)$/.test(a)) {
            const x = userRun.get(JSON.stringify(e))!;
            conflicts += runTarget("sync", x.adapter, machine, x.t, manifest, e.kind === "dupe" ? { drop: e.name } : { take: e.name }, false);
          } else if (a && /^(n|no|н|нет)$/.test(a)) seenUser.answer(e, "no");
        }
      }
      if (!("dry-run" in flags)) seenUser.save();
      for (const [flag, what] of [["take", "заменять"], ["drop", "убирать"]] as const)
        for (const n of (flags[flag] ?? "").split(",").map((x) => x.trim()).filter(Boolean))
          if (!takenRun.has(n)) console.log(`\n--${flag} ${n}: в файлах агентов нет вашей записи ${n}, которую miksy ${flag === "take" ? "мог бы заменить своей (отличается от сервера или правил miksy)" : "считает повтором своего сервера"} — ${what} нечего`);
      // Справки «не передаю» о серверах команды (круг 12s): только новые с прошлого показа, одна строка на сервер, файл и
      // причину — агенты и проекты списком; все — doctor и explain
      const teamNotes = teamNotesText(freshTeamNotes(configRoot(), [...teamRun.values()].map((e) => ({ dir: e.list[0]!.dir, rel: e.list[0]!.rel || e.list[0]!.dir, notes: projectNotes(e.list) })), !("dry-run" in flags)));
      if (teamNotes.length) console.log(`\n${teamNotes.join("\n")}`);
      const teamAsks = [...teamRun.values()].map((e) => ({ e, x: teamPending(e.list) }));
      const freshTeam = freshTeamAsks(configRoot(), teamAsks.map(({ e, x }) => ({ dir: e.list[0]!.dir, print: x && !x.p.declined ? x.p.fingerprint : null })), !("dry-run" in flags));
      const teamList = teamAsks.filter(({ x }) => x && !x.p.declined && freshTeam.has(pathKey(x.p.dir)))
        .map(({ e, x }) => ({ p: x!.p, adapter: ADAPTERS[x!.agents[0]!]!, t: e.t, adapters: x!.agents.flatMap((a) => (ADAPTERS[a] ? [ADAPTERS[a]] : [])) }));
      if (teamList.length) {
        console.log(`\nСерверы команды ждут решения (${teamList.length}) — это запуск команд из репо проекта: miksy передаст их агентам, которые файл команды не читают, только после «да»:`);
        if (!("dry-run" in flags) && ask) conflicts += decideTrust(teamList, machine, manifest);
        else console.log(`${pendingText(teamList.map((x) => x.p)).join("\n")}\n${agentNote()}`);
      }
      // Доверие проектам с исполняемыми настройками агента: в терминале — вопрос по каждому (--yes его
      // не снимает); без терминала и в --dry-run — список и указание агенту спросить пользователя
      if (pendingTrust.size) {
        const list = [...pendingTrust.values()];
        console.log(`\nНужно решение пользователя о доверии (${list.length}) — у проектов исполняемые настройки агента, которые ставил не miksy (команда проекта, ответы в окне ${dialogTitle()}, чужие файлы); без решения miksy доверие не ставит:`);
        if (!("dry-run" in flags) && ask) conflicts += decideTrust(list, machine, manifest);
        else console.log(`${pendingText(list.map((x) => x.p)).join("\n")}\n${agentNote()}`);
      }

      // План root remove --forget --dry-run по проектам (regainRoot): итог печатает он сам
      if ("dry-run" in flags) { if (!regainRoot) console.log("\n--dry-run: ничего не записано."); }
      else {
        console.log(`\nГотово. Бэкапы этого запуска: ${runDir() ?? "не понадобились"} (хранятся последние ${KEEP_RUNS} запусков)`);
        // Диск, где права файлов не меняются, найден в этом запуске (src/modes.ts): один раз, дальше — «Справочно» doctor
        for (const p of freshNoModes(join(configRoot(), "local"))) console.log(`предупреждение: ${noModesText(p)}`);
        // Записанные ключи общих файлов — на месте ли сразу после записи (без паузы); перезапись
        // открытой сессией агента позже покажет doctor («ключи пропали»)
        const checking = writtenMerges.filter((x) => x.actions.some((a) => a.kind === "merge" || a.kind === "toml" || a.kind === "trust" || a.kind === "approve"));
        const lost = checking.flatMap((x) => verifyMerges(x.state, x.actions, x.agent));
        if (checking.length) console.log(lost.length
          ? "ВНИМАНИЕ: часть ключей пропала — файл перезаписан другим процессом (сессией агента?):\n" + lost.map((l) => "  " + l).join("\n")
          : "Проверка: все ключи на месте (если их позже перезапишет открытая сессия агента — покажет miksy doctor).");
      }
      // Итог — правдой о каждом виде (выпуск 0.2.3, A6): конфликты — код 3, ошибка — код 1, и при конфликтах тоже (круг 12h)
      if (conflicts) console.log(`Конфликтов: ${conflicts} — эти места не изменены.`);
      for (const l of failureSummary(cmd, "dry-run" in flags, runFailed)) console.log(l);
      code = runHadErrors() ? 1 : conflicts ? 3 : 0;
      break;
    }

    case "adopt": {
      if ("all" in flags) { code = adoptAll(flags); break; }
      const machine = loadMachine();
      const isGlobal = "global" in flags;
      const name = isGlobal ? positional[0] : positional[1];
      if (!name || !("to" in flags)) throw new UsageError("Использование: miksy adopt <путь проекта> <имя> --to <уровень>  |  miksy adopt --global <имя> --to <уровень>");
      const level = flags.to;
      layerDir(level); // проверка уровня
      const t = isGlobal ? globalTarget(machine) : (() => { const p = findProject(positional[0], machineRoots(machine)); return projectTarget(p.abs, p.rel, machine, p.nested); })();
      const secrets = loadSecrets();
      const { manifest, moves } = loadManifestMoved(machine);
      const mcps = agentsFor(machine, flags.agent).flatMap((a) => foreignMcp(a, renderFor(a, t, machine, secrets, manifest.targets[targetId(a, t.target)]).cfg, t.target, machine, manifest.targets[targetId(a, t.target)])).filter((f) => f.name === name);
      // Глобально — домашние skills агентов, положенные не miksy (круг 13a)
      const owned = new Set(Object.values(manifest.targets).flatMap((s) => Object.keys(s.files)));
      const skills = t.target.scope === "project" ? foreignSkills(t.target.dir, READERS, manifest).filter((s) => s.name === name)
        : foreignHomeSkills(machine, agentsFor(machine, flags.agent), owned).filter((s) => s.name === name).map((s) => ({ kind: "skill" as const, name: s.name, dir: s.dir, seenBy: [s.agent], also: s.also }));
      if (!mcps.length && !skills.length) throw new Error(`«${name}» нет среди добавок агентов в ${t.title}. Список — miksy doctor`);
      if (mcps.length && skills.length) throw new Error(`«${name}» — и MCP, и skill; переименуйте одно из них`);

      const rel = t.target.scope === "project" ? t.target.rel.toLowerCase() : "";
      const lv = level.replace(/^\/+|\/+$/g, "").toLowerCase();
      if (t.target.scope === "project" && !["global", "workspace", ""].includes(lv) && rel !== lv && !rel.startsWith(lv + "/"))
        console.log(`Внимание: уровень «${level}» не включает проект-источник ${t.title} — там добавка останется только у агента.`);

      if (mcps.length) {
        // Одна запись в форматах разных агентов — одно определение (круг 13a: meaning)
        const defs = new Set(mcps.map((m) => meaning(name, m, machine, level)));
        if (defs.size > 1 && !flags.agent)
          throw new Error(`У агентов разные определения «${name}» (${mcps.map((m) => m.agent).join(", ")}) — укажите --agent`);
        const src = mcps[0];
        // Ручной сервер в домашнем конфиге агента, который переносит его под учёт сам (адаптер: adoptGlobal — Codex)
        const tableSource = isGlobal ? mcps.find((m) => ADAPTERS[m.agent]?.adoptGlobal) : undefined;
        if (tableSource) ADAPTERS[tableSource.agent].adoptGlobal!(manifest, machine, name, tableSource.def, true);
        // ${WORKSPACE} — только пути основного корня (при любом --to); пути в другие корни — как есть
        const { server, secrets: found, open, elsewhere } = fromNative(name, src.def, src.agent, machine, level, secrets);
        const comment = `Поднято из ${src.agent} (${src.source}) командой miksy adopt`;
        // План до записи: что попадёт в слой (только ссылки), какие секреты уйдут в local/secrets.env, что осталось
        const file = adoptMcp(server, found, level, comment, undefined, true);
        console.log(`План: MCP ${name} → ${file}\n${mcpYaml(server, comment).replace(/^/gm, "    ")}`);
        if (Object.keys(found).length)
          console.log(`  в local/secrets.env (в слое — ссылки):\n${Object.entries(found).map(([k, v]) => `    ${k}  (${v.length} симв.)`).join("\n")}`);
        if (open.length)
          console.log(`  ВНИМАНИЕ: похоже на секрет, но не распознано — останется в слое открытым текстом: ${open.join(", ")}\n` +
            "  проверьте файл после записи и замените значение ссылкой ${ИМЯ}");
        if (elsewhere.length) console.log(elsewhereText(elsewhere).join("\n"));
        if ("dry-run" in flags) {
          console.log("\n--dry-run: ничего не записано.");
          break;
        }
        confirm("Записать в слой", flags);
        ensurePrivateLocal();
        adoptMcp(server, found, level, comment);
        // Исходные записи агентов с этим определением следующий sync заменит записью miksy (отметка с отпечатком; круг 13a)
        for (const m of mcps.filter((x) => x !== tableSource && meaning(name, x, machine, level) === meaning(name, src, machine, level))) markAdopted(manifest, m.agent, t.target, name, m.def);
        if (tableSource) ADAPTERS[tableSource.agent].adoptGlobal!(manifest, machine, name, tableSource.def);
        saveMoves(manifest, moves);
        saveManifest(manifest);
        if (tableSource) {
          console.log(`  ${ADAPTERS[tableSource.agent].title}: таблица ${ADAPTERS[tableSource.agent].mcpTable}.${name} взята под учёт с бэкапом; следующий sync --global не требует --force.`);
        }
        console.log(`✓ MCP ${name} → ${file}`);
        if (Object.keys(found).length) console.log(`  на другой машине эти секреты нужно добавить в её local/secrets.env`);
      } else {
        const src = skills[0];
        if (skills.length > 1) console.log(`Копий ${skills.length}, беру ${src.dir}`);
        const plan = adoptSkill(src.dir, name, level, undefined, true);
        console.log(`План: skill ${name} → ${plan.dir}\n  файлы: ${plan.files.join(", ")}`);
        if (plan.skipped.length) console.log(`  симлинки не копируются (могли вести за пределы skill): ${plan.skipped.join(", ")}`);
        // Слой уходит в git конфигурации: секреты и служебное не переносим, найденное в тексте — показываем с маской
        if (plan.secret.length)
          console.log(`  Не скопировано (похоже на секрет): ${plan.secret.join(", ")}\n` +
            `    слой уходит в git конфигурации; как передать skill секрет — docs/layers.md#секреты-в-skills. ` +
            `Если файл всё же нужен и в нём нет секретов — скопируйте его вручную из ${slash(src.dir)} в ${plan.dir}`);
        if (plan.junk.length)
          console.log(`  Не скопировано (служебное): ${plan.junk.join(", ")} — файлы ОС и каталоги программ; если нужно, скопируйте вручную из ${slash(src.dir)} в ${plan.dir}`);
        if (plan.naked.length)
          console.log(`  ВНИМАНИЕ: похоже на секреты открытым текстом — попадут в слой и в git конфигурации (значения скрыты):\n` +
            plan.naked.map((l) => `    ${l}`).join("\n") +
            `\n    уберите их из файлов skill (как передать skill секрет — docs/layers.md#секреты-в-skills), затем поправьте файл в ${plan.dir}`);
        if ("dry-run" in flags) {
          console.log("\n--dry-run: ничего не записано.");
          break;
        }
        confirm("Скопировать в слой", flags);
        const copied = adoptSkill(src.dir, name, level);
        // Копию из папки, куда miksy не пишет (Codex: ~/.codex/skills), уберёт следующий sync — если перенесена целиком (круг 13b)
        if ("also" in src && src.also && !copied.secret.length && !copied.skipped.length && !copied.junk.length) {
          markAdoptedDir(manifest, src.seenBy[0], name, src.dir);
          saveManifest(manifest);
          console.log(`  копию в ${src.dir} следующий sync --global уберёт (бэкап будет) — иначе у ${src.seenBy[0]} две копии`);
        }
        console.log(`✓ skill ${name} → ${plan.dir}`);
        // Префикс своих skills — skill_prefix в map.yaml конфигурации; не задан — miksy-
        const prefix = loadMap().skillPrefix ?? "miksy-";
        if (!name.startsWith(prefix)) console.log(`  совет: свои skills лучше называть с префиксом (${prefix}…), чтобы не совпадать с командными${loadMap().skillPrefix ? "" : "; свой префикс — skill_prefix в map.yaml"}`);
      }
      // В мастере setup запись и конфликты ведёт он сам (шаги 8–9: план, запись, замена «создан не miksy»)
      // Исходную запись MCP с тем же определением sync заменит сам (отметка «перенесено»; круг 13a); правленую до sync — нет
      if (hints) console.log(`\nДальше: miksy sync --all${level === "global" || isGlobal ? " и miksy sync --global" : ""}` +
        (mcps.length ? `\nИсходную запись агента sync заменит записью miksy (бэкап будет); если её до этого измените — останется ваша, sync подскажет команду замены.` : ""));
      break;
    }

    // Перенос MCP-сервера или skill между слоями (круг 12z, src/move.ts)
    case "move": {
      const machine = loadMachine();
      const root = configRoot();
      const name = positional[0];
      const toDir = layerDir(flags.to); // проверка уровня
      const all = findPlaces(name, root);
      const kinds = [...new Set(all.map((p) => p.kind))];
      if (!all.length) {
        if (name === BUILTIN_SKILL) throw new Error(`skill ${name} встроен в движок miksy — его не переносят; выключить — exclude: [skill.${name}] в layer.yaml слоя`);
        throw new Error(`«${name}» нет в слоях конфигурации (ни MCP-сервера, ни skill). Что где действует — miksy explain <путь>`);
      }
      if (kinds.length > 1) throw new Error(`«${name}» — и MCP, и skill; переименуйте одно из них`);
      const kind = kinds[0];
      const what = kind === "mcp" ? `MCP ${name}` : `skill ${name}`;
      const movable = all.filter((p) => p.level !== null);
      const special = all.filter((p) => p.level === null);
      const specialText = special.map((p) => `  ${p.label} — особый слой (${p.special}): переносится только вручную — переложите ${p.files.join(", ")} и выполните miksy sync`);
      const others = movable.filter((p) => pathKey(p.dir) !== pathKey(toDir));
      const cmdFor = (p: Place) => `miksy move ${quoteArg(name, true)} --from ${quoteArg(p.level!, true)} --to ${quoteArg(flags.to, true)}`;
      let from: Place | undefined;
      if ("from" in flags) {
        const fromDir = layerDir(flags.from);
        if (pathKey(fromDir) === pathKey(toDir)) throw new UsageError("--from и --to — один и тот же уровень");
        from = movable.find((p) => pathKey(p.dir) === pathKey(fromDir));
        if (!from) throw new Error(`${what}: на уровне ${flags.from} его нет. Где есть:\n${[...movable.map((p) => `  ${p.level} (${p.files.join(", ")})`), ...specialText].join("\n")}`);
      } else if (!others.length) {
        if (movable.length) throw new Error(`${what} уже на уровне ${levelOf(toDir, root)} (${movable[0].files.join(", ")})${specialText.length ? "\n" + specialText.join("\n") : ""}`);
        throw new Error(`${what} есть только в особом слое:\n${specialText.join("\n")}`);
      } else if (others.length === 1) from = others[0];
      else {
        const list = others.map((p) => `  ${p.level} (${p.files.join(", ")})\n    ${cmdFor(p)}`).join("\n");
        if (!ask) throw new UsageError(`${what} есть на нескольких уровнях — укажите, откуда переносить (--from):\n${list}`);
        const key = ask.choose(`${what} есть на нескольких уровнях. Откуда переносить?`, others.map((p, i) => ({ key: String(i + 1), label: `${p.level} (${p.files.join(", ")})` })));
        if (!key) throw new Cancelled();
        from = others[Number(key) - 1];
      }
      const targets = allTargets(machine, listGroups(machine)).map((t) => ({ key: targetKey(t), title: t.title, rel: t.target.scope === "project" ? t.target.rel : "" }));
      const p = planMove(name, kind, from, flags.to, all, machine, targets, root);
      if (pathKey(p.to.dir) === pathKey(from.dir)) throw new UsageError("--from и --to — один и тот же уровень");

      console.log(`План: ${what} — ${from.level} → ${p.to.level}`);
      for (const [a, b] of p.moves) console.log(`  перенести  ${a} → ${b}`);
      if (p.dest && p.same) console.log(`  на ${p.to.level} уже есть такое же определение (${p.dest.files.join(", ")}) — старое просто убирается: ${from.files.join(", ")}`);
      if (p.dest && !p.same) console.log(`  на ${p.to.level} уже есть другое определение: ${p.dest.files.join(", ")} — переносимое заменит его (копия — в local/backups)`);
      for (const l of p.problems) console.log(`  НЕЛЬЗЯ: ${l}`);
      if (!p.problems.length) {
        const ids = agentsFor(machine).map((a) => a.id);
        const skip = kind === "mcp" ? from.files.flatMap((f) => { try { const d = parseYaml(readFileSync(join(root, f), "utf8")) as { agents?: Record<string, unknown> }; return Object.entries(d?.agents ?? {}).filter(([, v]) => v === "skip").map(([k]) => agentId(k)); } catch { return []; } }) : [];
        const shown = ids.filter((a) => !skip.includes(a));
        if (!p.gain.length && !p.lose.length && !p.change.length) console.log("На этой машине ничего не изменится: те же места получают то же самое.");
        if (p.gain.length) console.log(`Получат (на этой машине):\n${listText(p.gain)}`);
        if (p.lose.length) console.log(`Потеряют:\n${listText(p.lose)}`);
        if (p.change.length) console.log(`Определение изменится:\n${listText(p.change)}`);
        if (p.gain.length || p.lose.length || p.change.length) console.log(`Агенты: ${shown.join(", ") || "—"}${skip.length ? ` (без ${skip.join(", ")}: в определении skip)` : ""}`);
      }
      if (p.notes.length || specialText.length) console.log(`Заметки:\n${[...p.notes.map((n) => `  ${n}`), ...specialText].join("\n")}`);
      if (p.problems.length) throw new Error(`${what}: перенос невозможен — причины выше, ничего не изменено`);
      if ("dry-run" in flags) {
        if (p.dest && !p.same && !("replace" in flags)) console.log(`\nЗапуск спросит, заменить ли ${p.dest.files.join(", ")} (без терминала — флаг --replace).`);
        console.log("\n--dry-run: ничего не записано.");
        break;
      }
      if (p.dest && !p.same && !("replace" in flags)) {
        const hint = `оставить то, что на ${p.to.level}: удалите ${from.files.join(", ")} вручную; заменить переносимым: miksy move ${quoteArg(name, true)} --from ${quoteArg(from.level!, true)} --to ${quoteArg(flags.to, true)} --replace`;
        if (!ask) throw new UsageError(`на ${p.to.level} уже есть «${name}» с другим определением (${p.dest.files.join(", ")}) — ${hint}`);
        if (!ask.yes(`Заменить ${p.dest.files.join(", ")} на ${p.to.level} переносимым?`, false)) { console.log(`Не заменено: ${hint}`); throw new Cancelled(); }
      }
      confirm("Перенести", flags);
      const done = applyMove(p, root, true);
      console.log(`✓ ${what}: ${from.level} → ${p.to.level}`);
      console.log(`Изменено в конфигурации (${slash(root)}):`);
      for (const [a, b] of p.moves) console.log(`  ${a} → ${b}`);
      for (const f of done.deleted) console.log(`  удалено ${f}${p.same ? " (то же, что на новом уровне)" : ""}`);
      const saved = runDir();
      if (done.deleted.length && !p.same && saved) console.log(`  копия заменённого — ${saved}`);
      if (hints) console.log(`\nДальше: miksy sync --all${from.level === "global" || p.to.level === "global" ? " и miksy sync --global" : ""}`);
      break;
    }

    case "trust": {
      const machine = loadMachine();
      const answer = "confirm" in flags ? "yes" as const : "deny" in flags ? "no" as const : undefined;
      // Без терминала ответ — только явным флагом и для названного проекта (агент спрашивает пользователя)
      if (!ask && !answer) throw new UsageError(`без терминала решение передаётся флагом: miksy trust <проект> --confirm (только после явного «да» пользователя) или --deny`);
      if (!ask && !positional[0]) throw new UsageError("без терминала укажите проект: miksy trust <проект> --confirm | --deny");
      const groups = listGroups(machine);
      const targets = positional[0]
        ? [(() => { const p = findProject(positional[0], machineRoots(machine)); return projectTarget(p.abs, p.rel, machine, p.nested, groups); })()]
        : allTargets(machine, groups);
      const { manifest, moves } = loadManifestMoved(machine, groups);
      saveMoves(manifest, moves);
      const secrets = loadSecrets();
      const list: { p: PendingTrust; adapter: Adapter; t: TargetSpec; adapters?: Adapter[] }[] = [];
      const all = agentsFor(machine, flags.agent);
      // Агент без доверия проекту (адаптер без trust): решать о доверии нечего; серверы команды (круг 12s) — у всех
      const deciding = all.filter((a) => a.trust);
      runAgents = new Set(all.map((a) => a.id));
      const team = new Map<string, { t: TargetSpec; list: TeamStatus[] }>();
      for (const adapter of all)
        for (const t of targets) {
          if (t.target.scope !== "project") continue;
          const id = targetId(adapter, t.target);
          const prev = trustState(manifest, id) ?? emptyState();
          const r = renderFor(adapter, t, machine, secrets, prev);
          if (r.result.team) {
            const k = fold(pathKey(t.target.dir));
            team.set(k, { t, list: [...(team.get(k)?.list ?? []), r.result.team] });
          }
          if (!adapter.trust) continue;
          plan(r.result, t.target, machine, prev, false, adapter.id, otherOwners(manifest, id), trustMark(manifest, id));
          let p = r.result.trustPending;
          // Названный проект — решение можно пересмотреть, даже если оно уже есть
          if (!p && positional[0]) {
            const dialog = remembersTrust(adapter) && dialogOwn(prev, t.target.dir, r.result.trust?.[adapter.id]?.item === true, trustMark(manifest, id));
            // Свои файлы — те же, что у sync в этом состоянии (с узнанными планом после «забыть»)
            const exec = executableSettings(t.target.dir, !!t.target.git, adapter.id as TrustAgent, { ...(r.result.trustOwn ?? ownFiles(prev, t.target.dir)), dialog });
            const mcp = adapter.trust?.approvals ? adapter.trust.approvals.servers(t.target.dir, !!t.target.git) : null;
            if (exec) p = { dir: t.target.dir, rel: t.target.rel, agent: adapter.id as TrustAgent, ...exec, ...(mcp && { mcp: { fingerprint: mcp.fingerprint } }) };
          }
          if (p && (!p.declined || positional[0])) list.push({ p, adapter, t });
        }
      // Серверы команды: без решения; названный проект — и решённые пользователем (пересмотреть)
      for (const { t, list: statuses } of team.values()) {
        const x = teamPending(statuses, !!positional[0]);
        if (x && (!x.p.declined || positional[0])) list.push({ p: x.p, adapter: ADAPTERS[x.agents[0]!]!, t, adapters: x.agents.flatMap((a) => (ADAPTERS[a] ? [ADAPTERS[a]] : [])) });
      }
      if (!list.length) {
        console.log(!deciding.length ? `У ${all.map((a) => a.title).join(", ")} нет доверия проекту — решать нечего.`
          : positional[0] ? "Исполняемых настроек агента не от miksy нет — решение не нужно: доверие ставит sync по умолчанию." : "Решения о доверии не ждёт ни один проект.");
        break;
      }
      const conflicts = decideTrust(list, machine, manifest, answer);
      code = runHadErrors() ? 1 : conflicts ? 3 : 0;
      break;
    }

    case "target": {
      // Пометка target: true в слое дерева: каталог без git становится целью (над проектами — группой)
      const machine = loadMachine();
      const remove = "remove" in flags;
      const { abs, rel } = targetDir(positional[0] ?? ".", machineRoots(machine), machine.home, remove);
      const p = markPlan(layerPath(rel), remove);
      const file = slash(relative(configRoot(), p.file));
      if (p.after === p.before) console.log(remove ? `${rel}: не помечен целью (${file}) — снимать нечего` : `${rel}: уже цель (${file}: target: true)`);
      else {
        console.log(`${rel}: ${remove ? "снять пометку цели" : "сделать целью"} — ${file}: ${p.before === null ? "создать с target: true" : p.after === null ? "удалить (в нём ничего не останется)" : remove ? "убрать строку target: true" : "target: true (остальное в файле — как было)"}`);
        if ("dry-run" in flags) {
          console.log("\n--dry-run: ничего не записано.");
          break;
        }
        applyMark(p);
        console.log("✓ записано");
      }
      if (remove && p.after === p.before) break;
      // Что записать или убрать: вложенные проекты — sync --all (правила Claude ниже пересчитаются с
      // группой или без неё; файлы бывшей группы он убирает сам); иначе — сама цель: записать — sync,
      // убрать — clean, как у бывшей группы (git-репо и без пометки проект — sync пересчитает его)
      const exists = existsSync(abs);
      const nested = exists && containsProjects(abs);
      let next: [string, Record<string, string>, string[], string];
      if (!remove) {
        const warns: string[] = [];
        if (!listGroups(machine, (w) => warns.push(w)).some((g) => samePath(g.abs, abs))) {
          for (const w of warns.filter((x) => x.toLowerCase().startsWith(`цель ${rel.toLowerCase()} (target: true)`))) console.log(`предупреждение: ${w}`);
          return 1;
        }
        next = nested ? ["sync", { all: "" }, [], "Записать настройки: miksy sync --all (цель и проекты ниже неё)?"]
          : ["sync", {}, [abs], `Записать настройки в ${rel} сейчас (miksy sync ${quoteArg(rel, true)})?`];
      } else {
        const { manifest } = loadManifestMoved(machine);
        if (!Object.keys(manifest.targets).some((id) => fold(id.slice(id.indexOf("|") + 1)) === fold(pathKey(abs)))) {
          console.log("miksy сюда ещё не писал — убирать нечего.");
          break;
        }
        next = nested ? ["sync", { all: "" }, [], "Убрать файлы бывшей группы и пересчитать проекты ниже: miksy sync --all?"]
          : exists && existsSync(join(abs, ".git")) ? ["sync", {}, [abs], `${rel} — git-репо, без пометки это проект. Пересчитать его настройки (miksy sync ${quoteArg(rel, true)})?`]
          : ["clean", {}, [abs], `Убрать то, что miksy записал в ${rel} (miksy clean ${quoteArg(rel, true)})?`];
      }
      const [cmd2, flags2, pos2, question] = next;
      const shown = `miksy ${cmd2} ${"all" in flags2 ? "--all" : `${quoteArg(abs)}`}`;
      if (!ask) {
        console.log(`Дальше: ${shown}`);
        break;
      }
      if (!ask.yes(question, true)) {
        console.log(`Позже: ${shown}`);
        break;
      }
      console.log("");
      resetRun();
      code = command(cmd2, flags2, pos2);
      // Каталог, где агент работал сам (его реестр проектов: запись не только от miksy), и без
      // пометки — проект: sync --all снова запишет туда настройки
      if (cmd2 === "clean" && exists && allProjects(machine).some((x) => samePath(x.abs, abs)))
        console.log(`\nВнимание: ${rel} и без пометки — проект: в нём работал агент (его реестр проектов), sync --all снова запишет туда настройки.`);
      break;
    }

    case "skill":
    case "mcp": {
      // Выключить skill или MCP-сервер и включить снова (круги 11c, 12r, 12u): без пути — на этой машине
      // (local/machine.yaml: skill_off, mcp_off), с путём — в проекте, на всех машинах (exclude в слое проекта,
      // src/offswitch.ts). Без имени — список выключенного: на машине и в слоях
      code = offOn(cmd, positional[0] as "off" | "on", positional[1], positional[2], flags);
      break;
    }
    case "agent": {
      // Подключить и отключить агента одной командой (круг 12j): agents в local/machine.yaml — правка строками
      // (rewriteAgents); add — затем sync --global и sync --all этого агента, remove — сначала clean этого агента,
      // потом строка из agents (при ошибке или конфликте clean агент остаётся подключённым)
      const machine = loadMachine();
      const file = join(configRoot(), "local", "machine.yaml");
      const text = readFileSync(file, "utf8");
      const raw = (parseYaml(text) as { agents?: unknown } | null)?.agents;
      const listed = Array.isArray(raw) ? raw.map(String) : null;
      const known = Object.keys(ADAPTERS);
      const found = detectAgents(machine.home, undefined, foundDirs({ home: machine.home, os: machine.os, setting: machine.dirSetting }));
      const onMachine = new Set([...found.inPath, ...found.dirOnly.map((d) => d.id)]);
      const [verb, name] = positional;
      if (verb === "dir") { code = agentDirCommand(name, positional[2], flags, file, text, machine); break; }
      if (verb === undefined) {
        const on = listed ? [...new Set(listed.map(agentId))] : known;
        console.log(listed ? `Подключены (agents в local/machine.yaml): ${on.join(", ") || "—"}` : `agents в local/machine.yaml не задан — подключены все: ${known.join(", ")}`);
        const off = known.filter((a) => !on.includes(a));
        const waiting = off.filter((a) => onMachine.has(a));
        if (waiting.length) console.log(`Найдены на этой машине, не подключены: ${waiting.join(", ")} — подключить: ${waiting.map((a) => `miksy agent add ${a}`).join(", ")}`);
        const absent = off.filter((a) => !onMachine.has(a));
        if (absent.length) console.log(`Не подключены и на этой машине не найдены: ${absent.join(", ")}`);
        console.log("\nПодключить — miksy agent add <имя>, отключить (убрать записанное ему) — miksy agent remove <имя>");
        break;
      }
      const id = agentId(name);
      if (!ADAPTERS[id]) throw new UsageError(`неизвестный агент «${name}»; есть: ${known.join(", ")}`);
      const dry = "dry-run" in flags;
      const was = listed?.filter((a) => agentId(a) === id) ?? [];
      const yes = "yes" in flags;
      if (verb === "add") {
        if (!listed || was.length) {
          console.log(!listed ? `${id} уже подключён: agents в local/machine.yaml не задан — подключены все. Ничего не меняю.`
            : `${id} уже подключён${was.some((a) => a !== id) ? ` (записан в agents как ${was[0]} — miksy понимает оба имени)` : ""}. Ничего не меняю.`);
          break;
        }
        if (!onMachine.has(id)) console.log(`предупреждение: ${id} на этой машине не найден (нет его команды в PATH и каталога настроек) — настройки запишутся, агент прочтёт их, когда появится`);
        const items = [...listed, id];
        const after = rewriteAgents(text, items);
        console.log(`local/machine.yaml: agents [${listed.join(", ")}] → [${items.join(", ")}]`);
        const syncs = `miksy sync --global --agent ${id} и miksy sync --all --agent ${id}`;
        if (dry) {
          console.log(`\nПлан записи настроек агенту ${id} (${syncs}):\n`);
          resetRun();
          code = command("sync", { global: "", agent: id, "dry-run": "" }, []);
          console.log("");
          resetRun();
          code = worstCode(code, command("sync", { all: "", agent: id, "dry-run": "" }, []));
          break;
        }
        backup(file);
        writeAtomic(file, after);
        console.log("✓ записано");
        if (!yes && !ask) {
          console.log(`Дальше: ${syncs} — записать ему настройки`);
          break;
        }
        if (!yes && !ask!.yes(`Записать настройки агенту ${id} сейчас (${syncs})?`, true)) {
          console.log(`Позже: ${syncs}`);
          break;
        }
        console.log("");
        resetRun();
        code = command("sync", { global: "", agent: id }, []);
        console.log("");
        resetRun();
        code = worstCode(code, command("sync", { all: "", agent: id, ...(yes && { yes: "" }) }, []));
        break;
      }
      // remove: сначала убрать записанное агенту (clean), потом строку из agents
      const { manifest } = loadManifestMoved(machine);
      const recorded = [...Object.keys(manifest.targets), ...Object.keys(manifest.forgotten ?? {})].some((t) => agentId(t.slice(0, t.indexOf("|"))) === id);
      const connected = !listed || was.length > 0;
      if (!connected && !recorded) {
        console.log(`${id} не подключён (его нет в agents в local/machine.yaml), и записанного им нет — убирать нечего.`);
        break;
      }
      const rest = connected ? (listed ?? known).filter((a) => agentId(a) !== id) : listed!;
      if (connected && !rest.length) throw new UsageError(`${id} — единственный агент в agents: без него список пуст, а пустой (не заданный) agents значит «все агенты». Отключить всех — miksy clean --global и miksy clean --all`);
      if (connected) console.log(`local/machine.yaml: agents [${(listed ?? known).join(", ")}] → [${rest.join(", ")}]${listed ? "" : " (agents не был задан — подключены были все)"}`);
      else console.log(`${id} уже не в agents (local/machine.yaml), но записанное им осталось — уберу его.`);
      const force: Record<string, string> = "force" in flags ? { force: "" } : {};
      console.log(`\nПлан: убрать записанное агенту ${id} (miksy clean --global --agent ${id} и miksy clean --all --agent ${id}):\n`);
      resetRun();
      let planned = command("clean", { global: "", agent: id, "dry-run": "", ...force }, []);
      console.log("");
      resetRun();
      planned = worstCode(planned, command("clean", { all: "", agent: id, "dry-run": "", ...force }, []));
      if (dry) { code = planned; break; }
      confirm(`Убрать записанное miksy агенту ${id}${connected ? ` и отключить его (убрать из agents)` : ""}`, flags);
      console.log("");
      resetRun();
      code = command("clean", { global: "", agent: id, ...force }, []);
      console.log("");
      resetRun();
      code = worstCode(code, command("clean", { all: "", agent: id, ...force }, []));
      if (code !== 0) {
        console.log(`\n${id} остаётся подключённым${connected ? " (в agents)" : ""} — следующий sync снова запишет ему настройки. Чтобы убрать до конца: исправьте или уберите отмеченные выше файлы (строки «КОНФЛИКТ» и «ОШИБКА») и повторите miksy agent remove ${id}, или miksy agent remove ${id} --force (правленные вручную файлы тоже уберутся, бэкап будет).`);
        break;
      }
      if (connected) {
        backup(file);
        writeAtomic(file, rewriteAgents(text, rest));
        console.log(`\n✓ ${id} отключён: записанное ему убрано, в local/machine.yaml agents: [${rest.join(", ")}]`);
      } else console.log(`\n✓ записанное агентом ${id} убрано`);
      break;
    }
    case "root": {
      // Корни workspace (local/machine.yaml → workspace): список, добавить, убрать. Пишется только ключ
      // workspace; учёт и записанное в проекты — только с согласия (root remove)
      const machine = loadMachine();
      const roots = machineRoots(machine);
      const warn = (w: string) => console.log("предупреждение: " + w);
      const file = join(configRoot(), "local", "machine.yaml");
      const text = readFileSync(file, "utf8");
      const items = rootItems((parseYaml(text) as { workspace?: unknown } | null)?.workspace);
      if (!positional.length) {
        console.log(`Корни workspace (${roots.length}):`);
        for (const [i, r] of roots.entries()) {
          const o = outerRoot(r, roots);
          console.log(`  ${rootText(r)}${i === 0 ? "  (основной)" : ""}${o ? `  (внутри корня ${o.path})` : ""}${rootExists(r) ? "" : `  — недоступен (${r.away ?? "каталога нет"})`}`);
        }
        if (machine.noScan?.length) console.log(`\nПоиск проектов не заходит в (no_scan): ${machine.noScan.join(", ")}`);
        console.log("\nДобавить — miksy root add <путь> --tree <раздел>, убрать — miksy root remove <путь>");
        break;
      }
      if (positional[0] === "skip") {
        code = rootSkip(machine, positional[1], flags);
        break;
      }
      const given = trimSlash(slash(resolve(process.cwd(), driveRoot(positional[1] ?? "."))));
      if (positional[0] === "add") {
        if (!existsSync(given) || !statSync(given).isDirectory()) throw new Error(`${given}: каталога нет — корнем workspace может быть только существующий каталог`);
        const real = canonical(given);
        const twin = roots.find((r) => rootKey(r.path) === rootKey(real));
        if (twin) throw new UsageError(`${given} — уже корень workspace${fold(twin.path) !== fold(given) ? ` (${twin.given ?? twin.path} — тот же каталог: повтор, junction или симлинк)` : ""}`);
        // Каталог, который сам проект: корнем он станет папкой с проектами, а не проектом. Справка с рекомендацией;
        // в терминале — вопрос («нет» по умолчанию), без терминала — не добавляется без --yes (рецензия 6x, B3)
        const project = projectRoot(real, machine, roots);
        const taken = roots.map((r) => r.tree).filter(Boolean);
        const suggestion = suggestTree(given, taken);
        // Совет с --yes — команда, которая дословно проходит: раздел — указанный или предложенный (круг 11x)
        const withYes = `miksy root add ${quoteArg(given)} --tree ${shellArg(flags.tree ?? suggestion)} --yes`;
        // --yes — «да» на все вопросы, но раздел дерева за пользователя не выбрать: без --tree — точная команда
        // с остальными флагами исходной (круг 11x)
        if ("yes" in flags && flags.tree === undefined)
          throw new UsageError(`--yes не выбирает раздел дерева слоёв — укажите его: ${withYes}${"dry-run" in flags ? " --dry-run" : ""} (слои корня будут в layers/tree/${suggestion}/; можно другое имя)`);
        if (project) {
          if ("yes" in flags) warn(project);
          // План — как настоящий запуск в этом же режиме (выпуск 0.2.1, A8): без терминала — отказ без --yes, в
          // терминале — вопрос с «нет» по умолчанию
          else if ("dry-run" in flags && !ask) {
            console.log(`${project}\nПлан: без терминала корень не будет добавлен — нужно согласие флагом: ${withYes}`);
            console.log("\n--dry-run: ничего не записано.");
            break;
          } else if ("dry-run" in flags) console.log(`${project}\nПлан: будет вопрос «Всё равно сделать ${given} корнем workspace?» — по умолчанию «нет» (корень не добавляется); ответ «да» — так:`);
          else if (!ask) throw new UsageError(`${project} Если такой корень всё-таки нужен — ${withYes}`);
          else {
            console.log(project);
            if (!ask.yes(`Всё равно сделать ${given} корнем workspace?`, false)) {
              console.log("Корень не добавлен.");
              break;
            }
          }
        }
        let answer = flags.tree;
        if (answer === undefined) {
          if (!ask) throw new UsageError(`укажите раздел дерева слоёв для нового корня: miksy root add ${quoteArg(given)} --tree <раздел> (например, --tree ${shellArg(suggestion)}) — его слои будут в layers/tree/<раздел>/`);
          answer = ask.line(`Раздел дерева слоёв для ${given} — его слои будут в layers/tree/<раздел>/ (Enter — ${suggestion}):`)?.trim() || suggestion;
        }
        const tree = checkTree(answer);
        if (!tree) throw new UsageError(`«${answer}» — не раздел дерева слоёв: имена каталогов через «/» (например, Clients), без «..», дисков и имён ${[...LAYER_PARTS].join(", ")}`);
        const busy = roots.find((r) => r.tree.toLowerCase() === tree.toLowerCase());
        if (busy) throw new UsageError(`tree: ${tree} уже у корня ${busy.given ?? busy.path} — выберите другое имя раздела (например, ${suggestion})`);
        const next: RootItem[] = [...items, { path: given, tree }];
        // Проверки — как при загрузке (дубль, раздел), затем текст файла
        const newRoots = parseRoots(next, slash(file), ledgerRoots());
        const after = rewriteRoots(text, next, [...items.keys(), -1]);
        const added = newRoots[newRoots.length - 1];
        const grown = { ...machine, roots: newRoots };
        console.log(`Новый корень: ${rootText(added)} — local/machine.yaml: workspace ${typeof (parseYaml(text) as { workspace?: unknown }).workspace === "string" ? "станет списком корней" : "— ещё один элемент списка"}`);
        // Предупреждения и справка: домашний каталог, корень в чужом проекте или группе, совпадение разделов
        const why = unsafeWorkspace(given, machine.home);
        if (why) warn(`${given} — ${why}: sync --all обойдёт все каталоги внутри (и спросит подтверждение)`);
        const before = new Set([...rootNotes(machine, listGroups(machine)), ...clashNotes(machine)]);
        for (const n of [...rootNotes(grown, listGroups(grown)), ...clashNotes(grown)]) if (!before.has(n)) warn(n);
        for (const r of newRoots) {
          const o = outerRoot(r, newRoots);
          if (o && (r === added || o === added)) console.log(`справка: ${nestedText(r, o)}`);
        }
        for (const n of branchNotes(grown)) if (n.includes(added.path)) console.log(`справка: ${n}`);
        // Пустая папка (проектов внутри нет) — обычный случай: место под будущие проекты. Без вопроса о самой папке;
        // вместо «Проектов в нём: 0» — что делать дальше (круг 11x, решение владельца). sync — как обычно: записанное
        // в другие корни и в сам каталог (проект, ставший корнем) он обновит
        const found = allProjects(grown).filter((p) => sameKey(p.root.path, added.path));
        const empty = `Проектов в нём пока нет: положите сюда git-репо (или создайте — git init в папке проекта) и запустите miksy sync --all — miksy их найдёт.`;
        const yes = "yes" in flags;
        if ("dry-run" in flags) {
          if (!found.length) console.log(empty);
          if (yes || ask || found.length)
            console.log(yes ? "После записи — сразу miksy sync --all (--yes: без вопроса)."
              : ask ? "После записи — вопрос «Записать настройки проектам workspace сейчас (miksy sync --all)?», по умолчанию «да»."
              : "После записи: miksy projects — проверить, что видно; miksy sync --all — записать настройки.");
          console.log("\n--dry-run: ничего не записано.");
          break;
        }
        backup(file);
        writeAtomic(file, after);
        console.log("✓ записано");
        console.log(found.length ? `Проектов в нём: ${found.length} — ${found.slice(0, 10).map((p) => p.rel).join(", ")}${found.length > 10 ? ", …" : ""} (весь список — miksy projects)` : empty);
        if (!ask && !yes) {
          if (found.length) console.log("Дальше: miksy projects — проверить, что видно; miksy sync --all — записать настройки");
          break;
        }
        if (!yes && !ask!.yes("Записать настройки проектам workspace сейчас (miksy sync --all)?", true)) {
          console.log("Позже: miksy sync --all");
          break;
        }
        console.log("");
        resetRun();
        // --yes: без вопроса «новых целей больше …»; вопрос о доме или корне диска остаётся (круг 11x)
        try { code = command("sync", { all: "", ...(yes && { "root-add": "" }) }, []); }
        catch (e) {
          if (!(e instanceof Cancelled)) throw e;
          console.log("Отменено: корень записан, настройки проектам — нет. Позже: miksy sync --all");
          code = 1;
        }
        break;
      }
      // remove: только дополнительный корень. Записанное в его проекты — с согласия (в терминале —
      // вопрос, без него — подсказка команд); учёт и файлы без согласия не трогаются
      const idx = roots.findIndex((r) => rootKey(r.path) === rootKey(given) || (r.given !== undefined && rootMemoryKey(r.given) === rootMemoryKey(given)));
      if (idx < 0) throw new UsageError(`${given} — не корень workspace. Корни: ${roots.map((r) => r.path).join(", ")} (список — miksy root)`);
      if (idx === 0) throw new UsageError(`${roots[0].path} — основной корень, его нельзя убрать: на нём \${WORKSPACE} и раздел дерева без префикса. Сменить основной — miksy setup --force`);
      const gone = roots[idx];
      const outer = outerRoot(gone, roots);
      let cleaned = false;
      const { manifest } = loadManifestMoved(machine);
      // Записанное в сам каталог корня (проект, ставший корнем, — root add … --yes) — не в его проектах: после
      // удаления корня каталог снова проект (внешнего корня), его не убираем и не забываем
      const dirs = [...new Set(Object.keys(manifest.targets).map((id) => id.slice(id.indexOf("|") + 1)))]
        .filter((d) => d !== "global" && locate(d, roots)?.root === gone && rootKey(d) !== rootKey(gone.path)).sort();
      const after = rewriteRoots(text, items.filter((_, i) => i !== idx), [...items.keys()].filter((i) => i !== idx));
      // Номер этой машины неизвестен (круг 10z-3): в проектах корня с git записанное этой машиной не убрать — корень не
      // убирается (иначе подсказка «повторите» уже ничего бы не дала); одна строка с причиной — в конце (runCommand)
      if (!("dry-run" in flags) && dirs.length && rootExists(gone) && dirs.some((d) => existsSync(join(d, ".git"))) && machineUnknown()) {
        noteSkipped();
        console.log(`Корень ${gone.path} не убран: в его проектах с git нельзя определить, что записала эта машина.`);
        code = 1;
        break;
      }
      console.log(`Убрать корень ${rootText(gone)} из local/machine.yaml (workspace)`);
      if (dirs.length) console.log(`miksy записывал в его проекты (${dirs.length}): ${dirs.map((d) => treeOf(d, roots)).join(", ")}`);
      // Корень недоступен (диск не подключён): тот же вопрос, что у clean, — забыть записанное туда (по
      // умолчанию «нет») или --forget; без согласия корень убирается, а учёт его проектов остаётся
      const away = !rootExists(gone);
      const all = Object.values(ADAPTERS);
      const far = (a: Adapter, d: string) => strandedPaths(splitState(manifest.targets[`${a.id}|${d}`] ?? emptyState(), d).far);
      const count = (agents: Adapter[]) => (dirs.length && away ? new Set(dirs.flatMap((d) => agents.flatMap((a) => [...far(a, d)]))).size : 0);
      // «Забыть» — все агенты (n); без него обещание «уберёт clean» — только агентам из agents (nOwn), остальным — clean
      // --agent: clean без --agent их не трогает (выпуск 0.2.2, A4)
      const enabled = new Set(agentsFor(machine).map((a) => a.id));
      // Общий файл (.git/info/exclude) правят оба — он в числе clean; «только агентами вне agents» — остаток: числа сходятся
      // (n = nOwn + nOther; круг 8b, C8)
      const n = count(all), nOwn = count(all.filter((a) => enabled.has(a.id))), nOther = n - nOwn;
      const otherCmds = dirs.length && away ? dirs.flatMap((d) => all.filter((a) => !enabled.has(a.id) && far(a, d).size > 0).map((a) => `  miksy clean ${quoteArg(d)} --agent ${a.id}`)) : [];
      const whenBack = `Когда диск вернётся — ${nOwn ? `miksy clean "<путь проекта>" уберёт ${files(nOwn)} (работает и без корня в workspace)` : "агентам из agents там убирать нечего"}${otherCmds.length ? ", записанное агентами, которых нет в agents, — команды ниже" : ""}`;
      const otherText = otherCmds.length ? `\nЗаписанное агентами, которых нет в agents, clean без --agent не убирает — когда диск вернётся:\n${otherCmds.join("\n")}` : "";
      // Записанное агентами, которых нет в agents (доступный корень): clean без --agent его не трогает — команды (выпуск 0.2.3, A4)
      const otherLive = dirs.flatMap((d) => all.filter((a) => !enabled.has(a.id) && manifest.targets[`${a.id}|${d}`]).map((a) => `  miksy clean ${quoteArg(d)} --agent ${a.id}`));
      const otherLiveText = otherLive.length ? `\nЗаписанное агентами, которых нет в agents, clean без --agent не убирает — убрать (работает и без корня в workspace):\n${otherLive.join("\n")}` : "";
      // Вложенный корень: его папки остаются внутри внешнего — там они обычные папки внешнего корня
      const outerText = (done: boolean) => `${gone.path} лежит внутри корня ${outer!.path}: после удаления его папки — обычные папки ${outer!.path}. Следующий sync --all пересчитает их проекты по месту в ${outer!.path} (layers/tree${outer!.tree ? `/${outer!.tree}` : ""}/…), а записанное в его цели target: true уберёт, как у бывших групп${dirs.length && !done ? `; убрать записанное сейчас — miksy clean "<путь>" до root remove` : ""}`;
      if ("dry-run" in flags) {
        // План для недоступного корня — что будет: вопрос или --forget, сколько файлов забудется или что останется
        // в учёте (как у clean … --forget --dry-run — по проектам)
        if (dirs.length && away) {
          console.log(`Корень недоступен (${gone.away ?? "каталога нет"}) — на нём записанное miksy: ${files(n)}${nOther ? `, из них только агентами, которых нет в agents, — ${files(nOther)}` : ""}.`);
          if ("forget" in flags) {
            regainRoot = gone;
            try {
              for (const d of dirs) {
                console.log("");
                resetRun();
                command("clean", { forget: "", "dry-run": "" }, [d]);
              }
            } finally { regainRoot = null; }
            console.log(`\nПлан: корень убирается из workspace, записанное в его проекты (${files(n)}) забывается.`);
          } else if (outer) console.log(`Корень лежит внутри корня ${outer.path}: без «забыть» он не убирается (его папки стали бы обычными папками ${outer.path}, и miksy не отличил бы неподключённый диск от удалённых данных). ${ask ? "Будет вопрос: забыть записанное в его проекты? «Нет» (по умолчанию) — корень не убран" : "Без терминала вопроса нет — корень не будет убран"}; забыть — --forget.`);
          else console.log(`${ask ? "Будет вопрос: забыть записанное в его проекты? «Нет» (по умолчанию)" : "Без терминала вопроса нет"} — корень убирается, а записанное в его проекты и учёт остаются. ${whenBack}; данных больше нет — miksy clean "<путь проекта>" --forget (или сразу root remove с --forget):\n${dirs.map((d) => `  ${d}`).join("\n")}${otherText}`);
        } else if (dirs.length) {
          // Доступный корень — как настоящий запуск (выпуск 0.2.1, A8): в терминале вопрос («да» по умолчанию), без
          // терминала записанное остаётся
          if (ask) console.log(`Будет вопрос «Убрать записанное miksy в эти проекты сейчас?» — по умолчанию «да»: miksy clean в каждом (${dirs.length}). Ответ «нет» — записанное в проекты и учёт останутся (убрать позже — miksy clean "<путь проекта>").${otherLiveText}`);
          // Вложенный корень без терминала — как настоящий запуск: только текст о вложенном корне (рецензия 0.2.1 A, п. 3)
          else if (!outer) console.log(`Без терминала вопроса нет — записанное в проекты и учёт останутся. Убрать позже (работает и без корня в workspace):\n${dirs.map((d) => `  miksy clean ${quoteArg(d)}`).join("\n")}${otherLiveText}`);
        }
        if (outer && !(dirs.length && away && !("forget" in flags))) console.log(outerText(!!ask || "forget" in flags));
        console.log("\n--dry-run: ничего не записано.");
        break;
      }
      if (dirs.length && away) {
        if ("forget" in flags || (ask && ask.yes(`Корень ${gone.path} недоступен (${gone.away ?? "каталога нет"}): диск не подключён или данных больше нет? Забыть записанное в его проекты (${files(n)})?`, false))) {
          regainRoot = gone;
          try {
            for (const d of dirs) {
              console.log("");
              resetRun();
              code = worstCode(code, command("clean", { forget: "" }, [d]));
            }
          } finally { regainRoot = null; }
          cleaned = true;
          console.log("");
          // Путь — как записан в machine.yaml (ссылка, junction — не путь назначения), «~» раскрыт: root add
          // принимает путь от каталога запуска
          const back = gone.given ? expandPath(gone.given, machine.home, process.cwd()) : gone.path;
          console.log(`Если диск найдётся: сначала верните папку корнем — miksy root add ${quoteArg(back)} --tree ${shellArg(gone.tree)}; затем miksy sync --all — файлы miksy в его проектах, совпадающие с нынешними, вернутся под учёт сами, изменённые — с miksy sync "<путь проекта>" --force (бэкап будет). Если они не нужны — после этого miksy root remove ${quoteArg(back)} с согласием убрать записанное (без терминала — miksy clean "<путь проекта>" в каждом проекте).`);
        } else if (outer) {
          // Вложенный корень: после удаления его каталоги — обычные каталоги внешнего, доступного корня, и miksy
          // уже не отличит неподключённый диск от удалённых данных — учёт забылся бы без вопроса. Не убираем
          console.log(`Корень ${gone.path} недоступен и лежит внутри корня ${outer.path}: после удаления его папки стали бы обычными папками ${outer.path}, и miksy не отличил бы неподключённый диск от удалённых данных — записанное туда (${files(n)}) забылось бы без вопроса. Корень не убран. Подключите диск и повторите miksy root remove ${quoteArg(gone.path)} или, если данных больше нет, — miksy root remove ${quoteArg(gone.path)} --forget`);
          code = 1;
          break;
        } else console.log(`Корень недоступен — записанное в его проекты и учёт не тронуты. ${whenBack}; данных больше нет — miksy clean "<путь проекта>" --forget:\n${dirs.map((d) => `  ${d}`).join("\n")}${otherText}`);
      } else if (dirs.length) {
        if (ask && ask.yes(`Убрать записанное miksy в эти проекты сейчас (miksy clean — ${dirs.length})?`, true)) {
          removingRoot = gone;
          try {
            for (const d of dirs) {
              console.log("");
              resetRun();
              code = worstCode(code, command("clean", {}, [d]));
            }
          } finally { removingRoot = null; }
          cleaned = true;
          console.log(otherLiveText ? `${otherLiveText}\n` : "");
        } else if (!outer) console.log(`Записанное в проекты и учёт не тронуты. Убрать позже (работает и без корня в workspace):\n${dirs.map((d) => `  miksy clean ${quoteArg(d)}`).join("\n")}${otherLiveText}`);
      }
      if (outer) console.log(outerText(cleaned));
      backup(file);
      writeAtomic(file, after);
      console.log(`✓ корень ${gone.path} убран из workspace`);
      break;
    }

    case "setup":
      // --yes или без терминала — только безопасная часть, без вопросов
      code = setup({ ask: "yes" in flags ? null : ask, force: "force" in flags, backup: "backup" in flags, run: runCommand });
      break;

    case "restore":
      code = runRestore(positional[0], flags, ask);
      break;

    case "version": {
      // Номер не выпуска — с пояснением (круг 11s; подробно — docs/troubleshooting.md, «Установка, окружение, обновление»)
      const v = engineVersion();
      const note = versionNote(v);
      console.log(`miksy ${v}${note ? ` (${note})` : ""}`);
      break;
    }

    case "update":
      code = "finish" in flags
        ? finishUpdate({ from: flags.from ?? "0.0.0", ask, run: runCommand })
        : update({ ask, yes: "yes" in flags, check: "check" in flags, main: "main" in flags });
      break;

    case "downgrade":
      code = downgrade({ version: positional[0], ask, yes: "yes" in flags, dryRun: "dry-run" in flags });
      break;

    case "doctor": {
      // Ошибки формы файлов настроек doctor показывает сам (все, проблемами) — загрузка их не останавливает
      openGate("ignore");
      const machine = loadMachine();
      const { text, problems } = doctor(agentsFor(machine, flags.agent), machine, "verbose" in flags);
      console.log(text);
      if (problems) code = 1;
      break;
    }
  }
  return code;
}
