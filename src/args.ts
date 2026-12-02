// Разбор аргументов CLI: у каждой команды свой список флагов. Неизвестный флаг, флаг без значения,
// повтор или лишний аргумент — ошибка до любых действий: опечатка в --dry-run не должна приводить к записи.

export class UsageError extends Error {}

// Код выхода двух шагов одной команды: ошибка (1, 2…) важнее конфликта (3), конфликт — успеха (0) (круг 12h)
export const worstCode = (a: number, b: number) => { const rank = (c: number) => (c === 0 ? 0 : c === 3 ? 1 : 2); return rank(b) > rank(a) ? b : a; };

interface Spec {
  valued?: string[]; // --name <значение> или --name=<значение>
  bool?: string[]; // --name
  positional: [number, number]; // сколько позиционных аргументов допустимо
  check?: (flags: Record<string, string>, positional: string[]) => void;
  tail?: true; // после «--» — команда с аргументами как есть (miksy secret ИМЯ -- <команда>; круг 11n)
}

// Цель sync/clean: ровно одно из — путь, --global, --all
const oneTarget = (flags: Record<string, string>, positional: string[]) => {
  const given = [positional.length > 0 && "<путь>", "global" in flags && "--global", "all" in flags && "--all"].filter(Boolean);
  if (given.length > 1) throw new UsageError(`укажите что-то одно: ${given.join(", ")}`);
};

export const COMMANDS: Record<string, Spec> = {
  setup: { bool: ["yes", "force", "backup"], positional: [0, 0] },
  explain: {
    bool: ["global"], positional: [0, 1],
    check: (f, p) => { if ("global" in f && p.length) throw new UsageError("укажите что-то одно: <путь> или --global"); },
  },
  projects: { valued: ["agent"], positional: [0, 0] },
  skills: {
    valued: ["agent"], bool: ["all"], positional: [0, 1],
    check: (f, p) => { if ("all" in f && p.length) throw new UsageError("укажите что-то одно: <путь> или --all"); },
  },
  sync: {
    valued: ["agent", "out", "machine-was", "machine-other", "take", "drop"], bool: ["global", "all", "dry-run", "force", "yes"], positional: [0, 1],
    check: (f, p) => {
      if ("out" in f && ("all" in f || "force" in f)) throw new UsageError("--out — одна цель (путь или --global) и без --force");
      // Круг 12t: заменить или убрать записи пользователя в файлах агентов — в одной цели, по именам
      if (("take" in f || "drop" in f) && ("all" in f || "out" in f)) throw new UsageError("--take и --drop — для одной цели: miksy sync <путь проекта> --take <имя> или miksy sync --global --take <имя>");
      for (const k of ["machine-was", "machine-other"])
        if (k in f && !/^[0-9a-f]{6,32}$/.test(f[k])) throw new UsageError(`--${k} <номер> — номер из подсказки miksy doctor (знаки 0-9a-f)`);
      if ("machine-was" in f && "machine-other" in f) throw new UsageError("--machine-was и --machine-other — что-то одно (какое — подскажет miksy doctor)");
      oneTarget(f, p);
    },
  },
  // --forget — забыть записанное в каталог, которого нет (диск не подключён или данных больше нет)
  clean: { valued: ["agent"], bool: ["global", "all", "dry-run", "force", "forget"], positional: [0, 1], check: oneTarget },
  // adopt --all (круг 13a): всё найденное у агентов — на уровень, где найдено
  adopt: {
    valued: ["agent", "to"], bool: ["global", "all", "dry-run", "yes"], positional: [0, 2],
    check: (f, p) => {
      if ("all" in f) {
        if (p.length || "global" in f || "to" in f || "agent" in f)
          throw new UsageError("miksy adopt --all [--dry-run] [--yes] — без пути, имени, --global, --to и --agent: уровень у каждой добавки — где она найдена");
        return;
      }
      if (p.length !== ("global" in f ? 1 : 2))
        throw new UsageError("использование: miksy adopt <путь проекта> <имя> --to <уровень>  |  miksy adopt --global <имя> --to <уровень>  |  miksy adopt --all");
    },
  },
  // move <имя> --to <уровень> [--from <уровень>]: перенос между слоями (круг 12z)
  move: {
    valued: ["to", "from"], bool: ["replace", "dry-run", "yes"], positional: [1, 1],
    check: (f) => { if (!("to" in f)) throw new UsageError("использование: miksy move <имя> --to <уровень> [--from <уровень>] — уровень: global, workspace или путь в дереве (Acme, Acme/app)"); },
  },
  doctor: { valued: ["agent"], bool: ["verbose"], positional: [0, 0] },
  // secret <ИМЯ> — значение в трубу; --show — человеку в терминал
  secret: { valued: ["line", "env"], bool: ["show"], positional: [1, 1], tail: true },
  target: { bool: ["remove", "dry-run"], positional: [0, 1] },
  // skill off|on [<имя>] [<путь проекта>] — без пути на этой машине, с путём в проекте (круги 12r, 12u)
  skill: {
    bool: ["dry-run"], positional: [1, 3],
    check: (f, p) => {
      if (p[0] !== "off" && p[0] !== "on") throw new UsageError("использование: miksy skill off <имя> [<путь проекта>]  |  miksy skill on <имя> [<путь проекта>]  |  miksy skill off (список выключенных)");
      if (p[0] === "on" && p.length < 2) throw new UsageError("miksy skill on <имя> [<путь проекта>] — укажите, какой skill включить");
      if ("dry-run" in f && p.length < 2) throw new UsageError("--dry-run — для miksy skill off|on <имя>");
    },
  },
  // root — список корней; root add [<путь>] [--tree <раздел>]; root remove <путь>; root skip [<путь>] [--remove] — папки,
  // куда поиск проектов не заходит (no_scan, круг 13f)
  root: {
    valued: ["tree"], bool: ["dry-run", "forget", "yes", "remove"], positional: [0, 2],
    check: (f, p) => {
      const usage = "использование: miksy root add [<путь>] [--tree <раздел>]  |  miksy root remove <путь>  |  miksy root skip <путь> [--remove]  |  miksy root (список корней)";
      if (p.length && p[0] !== "add" && p[0] !== "remove" && p[0] !== "skip") throw new UsageError(usage);
      if ("remove" in f && p[0] !== "skip") throw new UsageError("--remove — только для miksy root skip <путь> (снова просматривать папку); убрать корень — miksy root remove <путь>");
      if (p[0] === "skip" && ("remove" in f || "dry-run" in f) && p.length !== 2) throw new UsageError("miksy root skip <путь> [--remove] [--dry-run] — укажите папку");
      if (p[0] === "remove" && p.length !== 2) throw new UsageError("miksy root remove <путь> — укажите, какой корень убрать");
      if ("tree" in f && p[0] !== "add") throw new UsageError("--tree — только для miksy root add");
      if ("forget" in f && p[0] !== "remove") throw new UsageError("--forget — только для miksy root remove");
      if ("yes" in f && p[0] !== "add") throw new UsageError("--yes — только для miksy root add («да» на все вопросы)");
      if ("dry-run" in f && !p.length) throw new UsageError("--dry-run — для miksy root add, root remove и root skip");
    },
  },
  // mcp off|on [<имя>] [<путь проекта>] — без пути на этой машине, с путём в проекте (круги 11c, 12u); запуск агентом —
  // быстрый путь src/cli.ts
  mcp: {
    bool: ["dry-run"], positional: [1, 3],
    check: (f, p) => {
      if (p[0] !== "off" && p[0] !== "on") throw new UsageError("использование: miksy mcp off <имя> [<путь проекта>]  |  miksy mcp on <имя> [<путь проекта>]  |  miksy mcp off (список выключенных)");
      if (p[0] === "on" && p.length < 2) throw new UsageError("miksy mcp on <имя> [<путь проекта>] — укажите, какой сервер включить");
      if ("dry-run" in f && p.length < 2) throw new UsageError("--dry-run — для miksy mcp off|on <имя>");
    },
  },
  // agent [add|remove <имя>]: подключить и отключить агента (круг 12j); agent dir <имя> [<путь>|standard|--unset] —
  // папка настроек агента (круг 12m)
  agent: {
    bool: ["dry-run", "yes", "force", "unset"], positional: [0, 3],
    check: (f, p) => {
      const usage = "использование: miksy agent  |  miksy agent add <имя>  |  miksy agent remove <имя>  |  miksy agent dir <имя> [<путь>|standard|--unset]";
      if (p.length && p[0] !== "add" && p[0] !== "remove" && p[0] !== "dir") throw new UsageError(usage);
      if (p.length === 1) throw new UsageError(`miksy agent ${p[0]} <имя> — укажите агента`);
      if (p.length === 3 && p[0] !== "dir") throw new UsageError(usage);
      if ("unset" in f && (p[0] !== "dir" || p.length === 3)) throw new UsageError("--unset — для miksy agent dir <имя> без пути: убрать настройку папки из local/machine.yaml");
      if (p[0] === "dir" && p.length === 2 && !("unset" in f) && ("dry-run" in f || "yes" in f)) throw new UsageError("--dry-run и --yes — для miksy agent dir <имя> <путь> (или --unset)");
      if (!p.length && ("dry-run" in f || "yes" in f || "force" in f)) throw new UsageError("--dry-run, --yes и --force — для miksy agent add <имя> и miksy agent remove <имя>");
      if ("force" in f && p[0] !== "remove") throw new UsageError("--force — только для miksy agent remove (убрать и правленные вручную файлы, бэкап будет)");
    },
  },
  trust: {
    valued: ["agent"], bool: ["confirm", "deny"], positional: [0, 1],
    check: (f) => { if ("confirm" in f && "deny" in f) throw new UsageError("укажите что-то одно: --confirm или --deny"); },
  },
  // --finish --from <версия> — шаги после обновления: их запускает сам update новым кодом движка
  update: {
    valued: ["from"], bool: ["yes", "check", "main", "finish"], positional: [0, 0],
    check: (f) => {
      if ("check" in f && "yes" in f) throw new UsageError("--check только проверяет и ничего не меняет — без --yes");
      if ("from" in f !== "finish" in f) throw new UsageError("--from — только вместе с --finish (их передаёт сам miksy update)");
      if ("finish" in f && ("check" in f || "main" in f || "yes" in f)) throw new UsageError("--finish — внутренний шаг miksy update, без других флагов");
    },
  },
  // downgrade [<версия>]: откат движка на прежний выпуск
  downgrade: { bool: ["dry-run", "yes"], positional: [0, 1] },
  // restore [<метка или путь копии>]: вернуть копию «до miksy»
  restore: { bool: ["dry-run", "yes"], positional: [0, 1] },
  version: { positional: [0, 0] },
};

export function parseArgs(cmd: string, args: string[]): { flags: Record<string, string>; positional: string[]; tail?: string[] } {
  const spec = COMMANDS[cmd];
  if (!spec) throw new UsageError(`неизвестная команда «${cmd}»`);
  const valued = new Set(spec.valued ?? []);
  const bool = new Set(spec.bool ?? []);
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  const known = () => [...valued].map((f) => `--${f} <значение>`).concat([...bool].map((f) => `--${f}`)).join(", ") || "нет";

  let tail: string[] | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--" && spec.tail) {
      tail = args.slice(i + 1);
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      positional.push(a);
      continue;
    }
    if (!a.startsWith("--")) throw new UsageError(`неизвестный флаг «${a}» для ${cmd}; допустимы: ${known()}`);
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    if (name in flags) throw new UsageError(`флаг --${name} указан дважды`);
    if (valued.has(name)) {
      const value = eq < 0 ? args[++i] : a.slice(eq + 1);
      if (value === undefined || value === "" || (eq < 0 && value.startsWith("--")))
        throw new UsageError(`флагу --${name} нужно значение: --${name} <значение> или --${name}=<значение>`);
      flags[name] = value;
    } else if (bool.has(name)) {
      if (eq >= 0) throw new UsageError(`флаг --${name} не принимает значение`);
      flags[name] = "";
    } else {
      throw new UsageError(`неизвестный флаг «${a}» для ${cmd}; допустимы: ${known()}`);
    }
  }
  const [min, max] = spec.positional;
  if (positional.length > max) throw new UsageError(`лишние аргументы для ${cmd}: ${positional.slice(max).join(" ")}`);
  if (positional.length < min) throw new UsageError(`${cmd}: не хватает аргументов`);
  spec.check?.(flags, positional);
  return { flags, positional, ...(tail && { tail }) };
}
