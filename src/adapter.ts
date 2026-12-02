import type { Launcher } from "./launch";
import type { OwnFiles, PendingTrust } from "./trust";
import type { HttpDelivery, SkippedMcp } from "./vars";
import type { Machine, Resolved } from "./types";
import type { Manifest } from "./manifest";

// nested — внутри цели есть другие проекты: файлы, которые агент наследует вниз по дереву
// (у Claude — CLAUDE.local.md), адаптер туда не пишет. git — цель является git-репо.
// group — цель-группа (target: true в layer.yaml): наследуемые файлы пишутся и при nested —
// цели ниже получают от неё свой отрезок слоёв (Resolved.below)
export type Target =
  | { scope: "global" }
  | { scope: "project"; dir: string; rel: string; nested?: boolean; git?: boolean; group?: boolean };

// Что агент сам читает из родительских каталогов каталога сессии (проверено вживую): rules —
// склеиваемые правила (цель ниже группы получает только свой отрезок), skills и mcp — сливаемое
// по имени (ближний перекрывает; исключённое в цели придёт из файлов группы — предупреждение)
export type Inherits = { rules?: boolean; skills?: boolean; mcp?: boolean };

// base: куда относится path — домашний каталог, каталог проекта или local/ конфигурации miksy
// (сгенерированные обёртки и helper-ы секретов, src/launch.ts; не в проекте и не в доме).
// Проектный конфиг может требовать записи в домашний каталог (локальные каналы агента).
// merge: data — объект, которым владеем поимённо; optional — не создавать, если родителя по key нет.
// executable — файлу нужен +x (скрипт skill); права существующего файла ядро сохраняет.
// sensitive (ставит ядро) — в файле MCP или подставленный секрет: 0600 (исполняемому — 0700).
// secretKeys (ставит ядро для merge) — имена внутри data, которым нужны секреты (обёртка/helper).
// team — файл импортированного командного skill (копия командного содержимого, не личный файл).
// skillSecret — копия файла-секрета skill слоя («<skill>/<файл>»; skillFiles): секрет хранится не только в local/ (круг 11i-2).
export type RenderedFile = { sensitive?: boolean } & (
  | { base: "home" | "project" | "local"; path: string; mode: "own"; content: string; block?: boolean; executable?: boolean; team?: boolean; skillSecret?: string;
      // MCP в своём файле: формат и где серверы — ключ верхнего уровня или путь (opencode 2: ["mcp", "servers"])
      // legacy — прежнее место серверов (оттуда keep берёт пропущенный сервер, записанный раньше)
      mcp?: { format: "json" | "toml"; key: string | string[]; legacy?: string[] } }
  | { base: "home" | "project"; path: string; mode: "merge"; format: "json" | "toml"; key: string[]; data: unknown; optional?: boolean; secretKeys?: string[];
      // Прежнее место тех же имён в этом файле (JSON; круг 12y — opencode: mcp.<имя> → mcp.servers.<имя>): свои записи
      // оттуда переносятся (прежние убираются), запись пользователя с тем же именем — по правилам 12t (та же — под учёт и
      // переносится, другая — остаётся его, своя не пишется, справка с --take)
      legacy?: string[];
      // TOML (круг 12t): ключи верхнего уровня, которыми miksy владеет в файле пользователя (Codex — правила), и как их
      // назвать человеку
      fields?: Record<string, { value: string; title: string }> });

// keep — MCP, пропущенные ядром (не хватает переменных, секрет нельзя доставить): уже записанные
// определения не удаляются. noKeep (ставит адаптер) — пропущенные, которые оставлять нельзя
// (opencode: {file:} на несуществующий файл сделал бы невалидным весь конфиг).
// secrets (ставит ядро) — имена секретов, файлы которых нужны записанным конфигам цели
export interface RenderResult {
  clean?: boolean; // явная очистка (доверие снимается только при clean)
  files: RenderedFile[];
  warnings: string[];
  keep?: string[];
  noKeep?: string[];
  secrets?: string[];
  // Секреты по серверам (ставит ядро): доставленные сейчас и оставленные keep-ом — по записанной версии
  servers?: Record<string, string[]>;
  // Серверы цели запускает команда miksy (miksy mcp) — ставит ядро; doctor тогда проверяет команду
  portable?: boolean;
  // Предупреждения, которые doctor считает проблемой: сами не уйдут (Claude: инструкции не записаны — их версионирует команда)
  persistent?: string[];
  // Предупреждения, которые doctor показывает справочно (действие пользователя в агенте, не miksy)
  advice?: string[];
  // Сведения для doctor («Справочно»), sync их не печатает: делать ничего не нужно (круг 12y — записи пользователя в
  // прежней форме opencode)
  info?: string[];
  // Справка плана: что miksy сознательно не записал и почему, когда делать пользователю нечего (skills через ссылку
  // команды; круг 12q) — заполняет plan; sync печатает «справка: …», doctor — в «Справочно», код выхода не меняется
  notes?: string[];
  // Доверие проекта из слоёв (trust в layer.yaml) — заполняет ядро после рендера адаптера
  trust?: Resolved["trust"];
  // Доверие ждёт решения пользователя (исполняемые настройки агента) — заполняет plan (src/trust.ts)
  trustPending?: PendingTrust;
  // Свои файлы и одобрения цели, как их считал план доверия (с файлами miksy, узнанными после «забыть»): по ним
  // смотрит miksy trust <проект>
  trustOwn?: OwnFiles;
  // Отпечатки значений своих имён слияний после этого плана (TargetState.mergeValues; круг 12k) — заполняет plan,
  // в учёт их пишет sync/clean: после записи, а без изменений — тихо
  mergeValues?: Record<string, Record<string, Record<string, string>>>;
  // Серверы команды проекта для этого агента (круг 12s, src/teammcp.ts) — заполняет ядро: решения, doctor, explain
  team?: TeamStatus;
  // Записи пользователя в файлах агента (круг 12t, src/userentries.ts). Ставит ядро: runDefs — что запускают серверы,
  // которые miksy даёт агенту (для «повтор под другим именем»), origins — откуда сервер (слой, команда); take, drop —
  // sync --take / --drop. Заполняет plan: userEntries — справки и вопросы, taken — что заменено или убрано
  runDefs?: Record<string, TeamDef[]>;
  origins?: Record<string, string>;
  take?: string[];
  drop?: string[];
  userEntries?: UserEntry[];
  taken?: string[];
}

// Запись пользователя в файле агента, которую miksy не меняет (круг 12t): differs — то же имя, другое содержимое (своя
// не пишется); field — свой ключ агента (правила Codex); dupe — запись повторяет сервер miksy под другим именем. cmd —
// команда замены (--take) или удаления (--drop) целиком, с путём
// where — адрес записи в файле (как у конфликта: «<файл> ["ключ"].<имя>» или «<файл> <таблица>.<имя>»)
// fields — какими полями запись отличается (имена, без значений: в них бывают секреты); extra — запись та же по смыслу, но в
// ней есть поля, которых нет у записи miksy (переписать — потерять их)
export type UserEntry = { kind: "differs" | "field" | "dupe"; file: string; name: string; agent: string; of?: string; origin?: string; title?: string; same?: boolean; cmd: string; where?: string; fields?: string[]; extra?: string[] };

// Серверы команды проекта для агента: state — TeamState (src/teammcp.ts); line — что выполнится (без значений env и
// заголовков); errors — командные файлы, которые не разбираются
// layer — передаётся по import_mcp слоя (решение пользователя не нужно)
// notes — справки «не передаю» (сервер, файл, причина): sync показывает новые, doctor — все
export type TeamStatus = { dir: string; rel: string; agent: string; errors: string[]; notes: { name: string; file: string; why: string }[]; picks: { name: string; file: string; state: string; hash: string; line: string; why?: string; layer?: string; unset?: string[]; vars?: string }[] };

// Что агент видит сейчас из ручных конфигов — для сравнения при миграции
export interface CurrentState {
  instructionFiles: string[];
  instructionTexts?: { source: string; text: string }[]; // инструкции из полей конфига
  mcp: Record<string, { source: string; def: Record<string, unknown> }>;
}

// Что miksy уже записал для этой цели и агента (по учёту): адаптер решает «наш ли файл»
// по учёту, а не по содержимому. ownedFiles — абсолютные пути через «/»
// launch — доставка секретов (обёртки, helper-ы, мост): без неё сервер с секретом — ошибка
// skipped — пропущенные ядром серверы (со ссылками на секреты): для решения о keep
export interface RenderContext {
  ownedFiles: string[];
  keep?: string[]; // пропущенные MCP: рендер own-конфига нужен даже без остальных серверов
  launch?: Launcher;
  skipped?: SkippedMcp[];
}

export interface Adapter {
  id: string;
  render(cfg: Resolved, target: Target, machine: Machine, ctx?: RenderContext): RenderResult;
  // Определение MCP в формате агента; секреты — через launch (без него сервер с секретом — DeliveryError)
  nativeMcp(s: Resolved["mcp"][number]["item"], launch?: Launcher): Record<string, unknown> | null;
  current?(target: Target, machine: Machine): CurrentState;
  // Каталоги проекта, где агент сам находит skills (<dir>/<имя>/SKILL.md); только проверенные вживую
  skillDirs?: string[];
  // Как агент ищет в этих каталогах (круг 12r, проверено вживую): skillsDeep — каталоги из skillDirs, где он находит
  // SKILL.md и глубже (<dir>/<группа>/<имя>/SKILL.md); skillNames "any" — находит skill по папке при любом name во
  // frontmatter (без поля — только с допустимым name: a-z, 0-9, дефис, до 64). По ним считается, какие командные skills
  // агент видит сам (src/teamskills.ts) и какую копию skill от miksy он уже видит (src/placement.ts)
  skillsDeep?: string[];
  skillNames?: "any";
  // Командные файлы MCP-серверов, которые агент читает сам (круг 12s): files — относительно проекта, по порядку
  // важности; read — разбор (файл не разбирается — исключение). Серверы из них miksy передаёт агентам, которые этот
  // файл не читают (src/teammcp.ts); сам агент из чужих командных файлов получает только имена, которых нет в его файлах
  teamMcp?: { files: string[]; read(text: string, file: string): TeamRead };
  // Запись сервера в конфиге агента (его родная форма) в общей форме TeamDef (круг 12t): совпадение записи пользователя
  // с записью miksy по смыслу и повтор под другим именем; null — запись не разобрать
  entryDef?(entry: unknown): TeamDef | null;
  // Адрес HTTP-сервера команды со ссылками ${ИМЯ} / ${ИМЯ:-значение} (общая форма) — в форме агента, который раскрывает
  // переменные в url сам (круг 12v: сервер без заголовков со ссылкой, вход — OAuth агента); null — эту ссылку агент не
  // раскроет. Нет метода — переменных в url агент не раскрывает
  teamUrl?(url: string): string | null;
  // Заголовки HTTP-сервера команды со ссылками (общая форма) — в форме агента, который раскрывает переменные в заголовках
  // сам (круг 12x: без моста miksy, DESIGN §1): headers — в обычное поле заголовков агента, raw — особые поля записи
  // (Codex: bearer_token_env_var, env_http_headers). null — хоть одну ссылку агент не раскроет: мост. Нет метода — мост
  // Свой файл на диске и тот, что miksy запишет сейчас, — одно и то же по смыслу, отличается только представление (круг 12y:
  // форма серверов opencode другой версии на машине с общей папкой) — не правка: перезаписывается без конфликта
  sameOwn?(disk: string, content: string): boolean;
  teamHeaders?(headers: Record<string, string>): { headers: Record<string, string>; raw?: Record<string, unknown> } | null;
  // MCP, которые агент заводит сам для своей работы (не пользовательские) — doctor их не показывает
  internalMcp?: string[];
  // Каталоги, где агент уже работал (кандидаты в проекты помимо git-репо)
  knownDirs?(machine: Machine): string[];
  // Наследование из родительских каталогов для проектной цели (нет — агент читает только свою цель)
  inherits?(target: Extract<Target, { scope: "project" }>): Inherits;
  // Файлы правил проекта (относительно цели), которые агент наследует вниз: по ним ядро решает,
  // получила ли группа правила (Inherits.rules)
  rulesFiles?: string[];
  // Как агент получает секрет заголовка HTTP-сервера: от способа зависят ограничения значения
  httpSecrets?: HttpDelivery;
  // stdio-сервер с секретами на этой цели агент получает, читая файл секрета сам (без .cmd-обёртки Windows; opencode
  // 2.1+ — круг 13e): ограничения обёртки (", \ в конце аргумента, длина) тогда к значению не применяются. Решение — то
  // же, по которому адаптер пишет сервер (значения сервера ещё должны быть пригодны для файла: McpServer.fileSecrets)
  stdioFile?(launch: Launcher): boolean;
  // MCP проектной цели агент читает из файла в папке проекта (а не из домашнего конфига): "portable" — в файл
  // идёт команда «miksy mcp …» без путей этой машины, обёртку своей машины она находит сама (src/mcprun.ts),
  // и одна папка проекта на двух машинах даёт одинаковый файл
  projectMcp?: "portable";
  // Глобальные файлы и каталоги настроек агента (относительно ~): то, что miksy меняет глобально, и
  // настройки рядом — setup копирует их до первой записи (local/backups/before-miksy-<метка>/)
  homeConfig?: string[];

  // ---- Особенности агента для общего кода (круг 10x): данные — полями, поведение — методами ----
  // Название в сообщениях («Claude», «Codex»)
  title: string;
  // Прежние имена — рабочие синонимы во входных данных и учёте (src/agentid.ts); aliasNote — пояснение к подсказке
  // переименовать (doctor)
  aliases?: string[];
  aliasNote?: string;
  // Как найти агента на машине: команда в PATH или (агент только в редакторе) каталог настроек в доме
  detect: { commands: string[]; dirs: string[] };
  // Программа для сводки окружения (несколько установок — doctor, мастер): название и команды
  program: { name: string; commands: string[] };
  // Сводка окружения про установку программы (exe — первая в PATH): что не так (например, старая версия)
  programNote?(exe: string, shown: string): string | null;
  // Основная версия программы для сводки установок («(2.x)») — если её можно узнать, не запуская программу
  programMajor?(exe: string): number | null;
  // Переменные окружения с дополнительным конфигом агента поверх over(home): его ключи перекрывают настройки miksy
  // (справка doctor)
  envVars?: { name: string; title: string; over(home: string): string }[];
  // Папка настроек агента, которую задаёт переменная окружения (круг 12m; src/agentdirs.ts): env — имя переменной;
  // parts — что из путей «от ~» переезжает куда внутри папки (".codex" → "" — ~/.codex/x становится <папка>/x);
  // creates — агент сам создаёт папку при первом запуске (текст совета, когда её нет)
  configDir?: { env: string; parts: Record<string, string>; creates?: boolean };
  // Глобальный каталог skills агента (относительно ~): doctor ищет в нём чужие регистрации, adopt --all берёт их в слой
  homeSkillsDir?: string;
  // Skill домашней папки не от пользователя (круг 13a): встроенный агента, положенный установщиком, который обновляет его
  // сам, и т. п. — не предлагается к переносу. name — имя папки, dir — папка skill, base — папка skills; строка — почему
  homeSkillForeign?(name: string, dir: string, base: string, home: string): string | null;
  // Ещё домашние папки, откуда агент читает skills пользователя, но куда miksy не пишет (круг 13b: Codex — прежнее место
  // ~/.codex/skills). doctor и adopt смотрят и их; перенесённое оттуда adopt убирает следующий sync (иначе две копии)
  homeSkillsAlso?: string[];
  // Импорт командных skills проекта проверен для агента
  teamImport?: boolean;
  // Разбор командных skills в репо проекта (src/teamskills.ts): корневые каталоги агента (git ls-files), приоритет
  // места как источника импорта (меньше — раньше), нестандартные места агента с понятным названием, каталоги команд
  // (слэш-команды, не skills) — частью регулярного выражения
  teamScan?: { roots: string[]; priority?: Record<string, number>; nonstandard?: { id: string; rx: RegExp }[]; commands?: string };
  // Каталоги-коллекции в проекте, куда агент пишет skills или плагины (<каталог>/<имя>/…): exclude — каталогом,
  // командная коллекция — по ним
  collections?: string[];
  // Skills проекта — в основном каталоге, а при командной коллекции в нём — в запасном (Codex: .agents/skills →
  // .codex/skills): файлы основного при переходе --force не удаляет
  skillsFallback?: { from: string; to: string };
  // Таблица MCP-серверов в общем TOML-конфиге агента (merge format: toml, key: [mcpTable]; Codex: mcp_servers). Нужна и
  // без рендера: clean и проверка записанного (verifyMerges) знают таблицу по агенту
  mcpTable?: string;
  // Свой файл проекта узнаётся по содержимому без учёта (учёт забыт — clean --forget, диск вернулся)
  ownFile?(path: string, text: string): boolean;
  // Копия «до miksy» (miksy restore): что мастер когда-либо копировал (относительно ~) и что не возвращается
  // никогда — вход и рабочее состояние агента
  restore?: { everCopied: string[]; notRestored: string[] };
  // Перенести ручной сервер из домашнего конфига агента под учёт miksy при adopt --global (Codex: таблица TOML)
  adoptGlobal?(manifest: Manifest, machine: Machine, name: string, def: unknown, dryRun?: boolean): void;
  // Доверие проектам (src/trust.ts): у агента есть «доверенные проекты», и доверие загружает исполняемые настройки проекта
  trust?: TrustSpec;
  // Домашний файл агента, который miksy restore не возвращает целиком (в нём вход, список проектов), а дописывает в него
  // недостающее из копии «до миksy» (Claude: MCP-серверы в ~/.claude.json): план, запись и тексты вывода
  restoreHome?: RestoreHome;
}

// Запись, которую restore дописывает в домашний файл агента: project — запись проекта (её перенос ждёт clean --all, если
// в учёте есть проекты агента), liveKey — ключ проекта в нынешнем файле, newProject — проекта в нём нет
export type HomeItem = { project?: string; name: string; liveKey?: string; newProject?: boolean };
// add — недостающие (допишутся), same — уже на месте, clash — на месте другое с тем же именем (не трогается); problem —
// перенос не идёт, исправимо (код 1); warning — не идёт, исправлять нечего; data — что дописывать (адаптеру)
// shown — как назвать домашний файл в выводе (папка настроек агента не стандартная — его путь; круг 12p)
export type HomeMerge = { add: HomeItem[]; same: HomeItem[]; clash: HomeItem[]; problem?: string; warning?: string; data?: unknown; shown?: string };
export interface RestoreHome {
  file: string; // относительно ~ (и копии)
  plan(copyFile: string, liveFile: string): HomeMerge;
  apply(m: HomeMerge, liveFile: string, save: (path: string) => void): { added: HomeItem[]; error?: string };
  describe(m: HomeMerge, later: HomeItem[]): string[]; // раздел плана в выводе
  doneNote(m: HomeMerge): string; // дополнение к «Всё из копии уже на месте»
  added(items: HomeItem[], m?: HomeMerge): string; // строка итога: что дописано
  failed(error: string): string; // строка итога: что не перенесено
}

// Сервер командного файла в общей форме (круг 12s; src/teammcp.ts). Строки — со ссылками ${ИМЯ} и ${ИМЯ:-значение}
// (правила Claude): их раскрывает miksy mcp при запуске из окружения, которое агент дал серверу. pass — переменные,
// которые сервер получает из окружения как есть (Codex: env_vars); cwd — каталог запуска (относительный — от проекта)
export type TeamDef = { command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string>; cwd?: string; pass?: string[] };
// Разбор командного файла: имя → определение или почему его не передать другим агентам
export type TeamRead = Record<string, TeamDef | { why: string }>;

// Учтённый файл исполняемых настроек: строки показа и данные отпечатка (null — исполняемого нет)
export type Inspected = { lines: string[]; data: unknown } | null;

// Доверие проектам агента. Ядро (src/trust.ts) решает, ставить ли доверие, спрашивает пользователя, помнит решения
// (local/trust.json) и отпечатки; адаптер говорит, где и как агент его хранит и что доверие выполнит без вопроса
export interface TrustSpec {
  // Файл доверия (относительно ~), формат, таблица записей проектов (ключ доверия — [table, <проект>, field]), поле
  // записи проекта и значение «доверяю»
  file: string;
  format: "json" | "toml";
  table: string;
  field: string;
  value: true | "trusted";
  // Значение поля, которое значит «вопрос ещё не задавался» (Claude: false — по умолчанию новой записи проекта): его
  // miksy меняет и при clean возвращает (previous). Другие значения пользователя — его решение, не меняются
  unasked?: false;
  // Ключи записи проекта в файле доверия: первый — канонический, остальные — те же каталоги в другом написании
  keys(dir: string, machine: Machine, existing: string[]): string[];
  // Файлы проекта, которые доверие загружает без вопроса (относительно цели). shared — без git считается командным
  // (целиком); personal — личный файл агента: в нём ответы пользователя в окне агента (dialog) и одобрения miksy
  // (approvals); read — строки показа и данные отпечатка (skip — убрать из документа своё)
  settings: { rel: string; read(file: string, rel: string, skip?: (doc: any) => any): Inspected; shared?: boolean; personal?: boolean }[];
  // Основание поставить доверие — только этот свой файл проекта (Codex: .codex/config.toml); без поля — любой файл
  // проекта или свои ключи проекта в домашнем конфиге агента (merge под projects)
  projectFile?: string;
  // Ответы пользователя в окне агента (Claude: «да, больше не спрашивать», одобрения серверов) в личном файле проекта:
  // strip — убрать их из документа; print — отпечаток ответов (own — свои одобрения miksy, не входят); title —
  // заголовок в вопросе. Агент с ними помнит, что доверие ставил miksy (отметки в учёте), и наследует доверие группы
  // на подкаталоги без git (groupSkip — каталог агента, который обход пропускает)
  dialog?: { file: string; strip(doc: any): any; print(dir: string, own: string[]): string; title: string; groupSkip: string };
  // Одобрение серверов командного файла (Claude: .mcp.json) в личном файле проекта: servers — серверы команды
  // (имена, строки показа, отпечаток); title — название решения; ask — вопрос; also — дополнение к вопросу о доверии;
  // advice — тексты справки (без доступа к файлу одобрений; проект не доверенный)
  approvals?: {
    file: string;
    source: string;
    // Ключи личного файла: одобренные серверы, отклонённые, «одобрить все» (Claude: enabledMcpjsonServers и т. п.)
    keys: { enabled: string; disabled: string; all: string };
    servers(dir: string, git: boolean): { names: string[]; lines: string[]; fingerprint: string } | null;
    title: string;
    ask: string;
    also: string;
    adviceRefused(where: string, why: string): string;
    adviceUntrusted(where: string, names: string[]): string;
  };
  // Справка, когда проект останется без доверия (Claude: headersHelper не выполнится — сервер получит 401)
  untrustedAdvice?(result: RenderResult): string | null;
}
