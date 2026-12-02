import type { Root } from "./roots";
import type { AgentDir } from "./agentdirs";

export type Os = "windows" | "macos" | "linux";

export interface McpServer {
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  os?: Os[];
  // Особенности конкретного агента: не подключать или подмешать сырые настройки
  agents?: Record<string, "skip" | { raw: Record<string, unknown> }>;
  // Ставит подстановка (src/vars.ts): в command, args или env подставлены HOME, WORKSPACE или переменные
  // machine.yaml — значения этой машины (в файл проекта такой сервер идёт через обёртку, src/launch.ts)
  machineVars?: string[];
  // Ставит подстановка (src/vars.ts, круг 13d): у stdio-сервера с секретами все значения непустые и без пробелов и переводов
  // строки по краям — агент, который читает файл сам ({file:} у opencode), получит их как есть
  fileSecrets?: true;
  // Ставит подстановка для переносимой цели (src/vars.ts, круг 11b): сервер записан в файл проекта, но на этой машине
  // не запустится — why (нет переменной, значение секрета не доставить, другая ОС); quiet — без ошибки (пустой сервер);
  // off — выключен на этой машине (mcp_off, круг 11c)
  unavailable?: { why: string; quiet?: boolean; off?: boolean };
  // Ставит renderFor для переносимой цели: у имени в слоях есть вариант для отдельной ОС (os:) — сервер идёт через miksy
  // на любой ОС, чтобы файл проекта был одинаков (кроме HTTP без секретов и переменных — он одинаков и так)
  perOs?: boolean;
  // Ставит renderFor: среди вариантов имени есть и HTTP, и stdio — команда miksy mcp без --bridge (одна на всех ОС),
  // miksy mcp сам находит, что записано на этой машине (круг 11b-3)
  anyKind?: boolean;
  // Сервер команды (круг 12s, src/teammcp.ts): из командного файла другого агента. Агенту в конфиг идёт «miksy mcp …»
  // (stdio) или url как есть (HTTP без ссылок); определение miksy mcp читает из файла команды при запуске и сверяет
  // хеш одобренного. source — файл команды (абсолютный путь), reader — id агента, чей это файл; env — имена переменных
  // окружения, которые сервер берёт у агента (ссылки ${…} и переданные как есть)
  // bridge — HTTP с заголовком со ссылкой: мост miksy через miksy mcp (круг 12v)
  // Сервер команды проекта (круг 12s): откуда и какое одобрено; def — определение (обёртка .cmd на Windows, круг 12x),
  // exe — команда, которую нашёл sync (её же должен найти запуск)
  team?: { source: string; reader: string; hash: string; dir: string; env: string[]; bridge?: true; def?: import("./adapter").TeamDef; exe?: string };
}

export interface Instruction {
  file: string;
  path: string;
}

export interface Skill {
  name: string;
  dir: string;
  team?: boolean; // импортирован из репо проекта
  patch?: Record<string, string>; // путь внутри skill → исправленное содержимое
  // Готовые файлы (импорт командных skills — из последнего коммита git); если заданы, dir не читается
  files?: { rel: string; content: string; executable: boolean; binary?: boolean }[];
}

// Импорт командных skills: auto — все, но не больше лимита на проект; all — все;
// список имён; false — выключен
export type ImportSkills = "auto" | "all" | string[] | false;
// Серверы команды для агентов, которые файл команды не читают (круг 12s): all — передавать без вопроса (решение слоя);
// список имён — только эти, без вопроса; false — не передавать. Нет настройки — спросить пользователя
export type ImportMcp = "all" | string[] | false;

export interface Layer {
  name: string;
  dir: string;
  description?: string;
  exclude: string[];
  importSkills?: ImportSkills;
  importMcp?: ImportMcp;
  trust?: TrustSetting; // доверие проектов слоя: false — miksy не ставит (и снимает своё)
  target?: boolean; // слой дерева: его каталог workspace — цель-группа (target: true в layer.yaml)
  skillSecrets?: string[]; // секреты, которые skills этого места могут получить через miksy secret (skill_secrets; круг 11k)
  instructions: Instruction[];
  skills: Skill[];
  mcp: McpServer[];
}

// id агента с доверием проектам (адаптер: trust) → ставить ли его доверие
export type TrustSetting = Record<string, boolean>;

export interface MapEntry {
  use: string;
  match?: string;
  os?: Os | Os[];
}

export interface MiksyMap {
  global: MapEntry[];
  layers: MapEntry[];
  skillPrefix?: string; // префикс своих skills (skill_prefix): подсказка adopt
  tools?: Record<string, Tool>; // программы машины, на которые ссылаются MCP слоёв (${ИМЯ}): ищет setup
}

// Программа машины: команды для поиска в PATH и как установить по ОС (команда или ссылка)
export interface Tool {
  find: string[];
  install?: Partial<Record<Os, string>>;
}

export interface Machine {
  workspace: string; // основной (первый) корень: ${WORKSPACE} у целей любого корня и в глобальных настройках
  // Все корни workspace (local/machine.yaml: workspace — строка или список); loadMachine задаёт всегда,
  // без него — один корень workspace (machineRoots)
  roots?: Root[];
  os: Os;
  home: string;
  vars: Record<string, string>;
  agents?: string[]; // агенты, установленные на этой машине (local/machine.yaml)
  trust?: TrustSetting; // по умолчанию добавлять доверие доставленным проектам
  // Серверы, выключенные на этой машине (local/machine.yaml mcp_off, miksy mcp off): в файле проекта — пустой сервер,
  // в остальные конфиги не пишутся (круг 11c)
  mcpOff?: string[];
  // Skills, выключенные на этой машине (local/machine.yaml skill_off, miksy skill off; круг 12u): не доставляются ни
  // глобально, ни в проекты, импорт командных skills с этим именем — тоже
  skillOff?: string[];
  // Папки, куда поиск проектов не заходит (local/machine.yaml no_scan, miksy root skip; круг 13f) — как записаны: путь
  // абсолютный, с ~ или от основного корня (src/load.ts noScanDirs)
  noScan?: string[];
  // Папки настроек агентов не в стандартном месте (src/agentdirs.ts; круг 12m): id → папка. Нет — стандартные
  agentDirs?: Record<string, AgentDir>;
  // Куда miksy писал прошлый раз (учёт: Manifest.agentDirs) — корень записи при переезде папки
  agentDirsWas?: Record<string, string[]>;
  // Справка и проблемы о папках агентов (doctor, sync)
  dirNotes?: string[];
  dirProblems?: string[];
  dirSetting?: Record<string, string>; // local/machine.yaml agent_dirs как записано (справка doctor, мастер)
}

export interface Sourced<T> {
  item: T;
  layer: string;
}

export interface Resolved {
  layers: string[];
  instructions: Sourced<Instruction>[];
  skills: Sourced<Skill>[];
  mcp: Sourced<McpServer>[];
  // Секреты для skills места (skill_secrets слоёв, объединение; слой — первый, где объявлен; круг 11k)
  skillSecrets?: Sourced<string>[];
  // Серверы только для других ОС (os: в слое) и порядок всех серверов по слоям: переносимая цель пишет их в файл
  // проекта (на этой ОС — пустой сервер), чтобы файл на машинах с разными ОС был одинаковым (круг 11b)
  elsewhere?: Sourced<McpServer>[];
  mcpOrder?: string[];
  perOs?: string[]; // имена, у которых в слоях есть определение с os:
  // Из них — имена, все определения которых одинаковые HTTP без секретов и переменных: пишутся как есть (круг 11b-3)
  perOsDirect?: string[];
  perOsMixed?: string[]; // из них — имена, у которых есть и HTTP-, и stdio-вариант (круг 11b-3)
  importSkills?: Sourced<ImportSkills>;
  importMcp?: Sourced<ImportMcp>;
  // Доверие по агентам — самый конкретный слой, где оно задано
  trust?: Record<string, Sourced<boolean>>;
  skillExcludes?: string[]; // exclude: skill.* — действует и на импорт командных skills
  mcpExcludes?: string[]; // exclude: mcp.* — действует и на серверы команды (круг 12s)
  below?: Below; // цель ниже цели-группы: что агенты, читающие родительские каталоги, получат от групп
  notes: string[];
}

// Цель ниже цели-группы (Р4). Агент, который сам читает файлы родительских каталогов, получает
// склеиваемое (правила) от групп выше; цель доставляет ему только свой отрезок — слои между
// ближайшей группой выше (не включая) и собой (включая). Сливаемое по имени (skills, MCP) — полным
// набором, но исключённое (exclude) в отрезке всё равно придёт из файлов группы — leaked
export interface Below {
  groups: { rel: string; dir: string; layers: string[]; instructions: boolean }[]; // группы выше, ближняя — последней
  layers: string[]; // слои отрезка
  instructions: Sourced<Instruction>[]; // инструкции отрезка
  // Исключено в цели (exclude отрезка), но лежит в файлах группы выше: kind.name и чья группа
  leaked: { kind: "instructions" | "skills" | "mcp"; name: string; group: string }[];
}
