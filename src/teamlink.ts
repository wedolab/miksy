// Ссылка команды на пути файла проекта (круг 12q): каталог, который команда записала в git симлинком (или junction) на
// общую папку, например .claude/skills → ../.agents/skills. Цель внутри того же репо — miksy пишет файлы skill в неё (учёт,
// бэкап и exclude — по настоящему пути); наружу, в другое репо, битая или выгружена файлом-заглушкой — не пишет и
// объясняет почему. Общий код: какие каталоги чьи — решают адаптеры (collections), здесь только устройство ссылки
import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { canonical, inside } from "./bounds";
import { slash } from "./paths";
import { gitSpawn, indexLink } from "./git";

export type TeamLink = {
  rel: string; // ссылка относительно проекта (.claude/skills)
  to: string; // куда она ведёт, как записано в ней
  real?: string; // настоящий каталог (абсолютный), если писать туда можно
  shown?: string; // настоящий каталог относительно проекта (.agents/skills)
  refuse?: string; // почему не пишем (текст справки без «не кладу»)
  stub?: true; // git выгрузил ссылку файлом с путём
};

// Проверки среды для совета о заглушке (подменяются в тестах)
export const linkSys = {
  // Можно ли создать ссылку на каталог (Windows: режим разработчика или права администратора)
  canSymlink(): boolean {
    if (process.platform !== "win32") return true;
    let d = "";
    try {
      d = mkdtempSync(join(tmpdir(), "miksy-link-"));
      symlinkSync(join(d, "a"), join(d, "b"), "dir");
      return true;
    } catch { return false; }
    finally { if (d) try { rmSync(d, { recursive: true, force: true }); } catch { /* временная папка */ } }
  },
  // core.symlinks в репо: где задано и значение («local\tfalse»); null — не задано или git не ответил
  symlinksSetting(dir: string): { scope: string; value: string } | null {
    const r = gitSpawn(["-C", dir, "config", "--show-scope", "--get", "core.symlinks"], { needOut: true });
    const m = r.code === 0 ? r.out.trim().match(/^(\S+)\s+(\S+)$/) : null;
    return m ? { scope: m[1], value: m[2] } : null;
  },
};

// Совет к заглушке: причину называем, если её видно (локальное core.symlinks=false, Windows без режима разработчика)
export function stubAdvice(dir: string, rel: string): string {
  const s = linkSys.symlinksSetting(dir);
  const off = s && /^(false|no|off|0)$/i.test(s.value) ? s.scope : null;
  const noLinks = !linkSys.canSymlink();
  const again = `затем удалите файл ${rel} и выполните в проекте git checkout -- ${rel}`;
  const steps: string[] = [];
  if (off === "local") steps.push("в этом репо git записано не создавать ссылки (core.symlinks=false) — уберите это: git config --local --unset core.symlinks");
  else if (off) steps.push(`git настроен не создавать ссылки (core.symlinks=false, ${off}) — включите: git config --${off === "global" ? "global" : off} core.symlinks true`);
  if (noLinks) steps.push("Windows не даёт создавать ссылки — включите режим разработчика (Параметры → Система → Для разработчиков)");
  if (!steps.length) steps.push("проверьте, что git создаёт ссылки (git config core.symlinks — должно быть true)");
  return `${steps.join("; ")}; ${again}`;
}

// Первая ссылка команды на пути файла (от проекта вниз); null — ссылок команды на пути нет. nested — вложенное репо
// на пути (как в плане: каталог с .git между файлом и проектом)
export function teamLinkOn(dir: string, path: string, nested: (p: string) => string | null): TeamLink | null {
  if (!inside(path, dir)) return null;
  const parts = slash(relative(dir, path)).split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const rel = parts.slice(0, i).join("/");
    const abs = join(dir, rel);
    let st;
    try { st = lstatSync(abs); } catch { return null; }
    if (st.isDirectory() && !st.isSymbolicLink()) continue;
    // Ссылка или файл на пути, но не ссылка из git — не наше дело (своя ссылка пользователя, просто файл): как раньше
    if (!indexLink(dir, rel)) return null;
    if (st.isFile()) {
      let to = "";
      try { to = readFileSync(abs, "utf8").trim(); } catch { /* не прочитать — без пути */ }
      return { rel, to, stub: true, refuse: `ссылка ${rel} из git выгружена файлом с путём${to ? ` (${to})` : ""}, а не настоящей ссылкой — агент не видит skills команды по ней` };
    }
    let to = "";
    try { to = slash(readlinkSync(abs)); } catch { /* junction без прав — без пути */ }
    const base = { rel, to };
    if (!existsSync(abs)) return { ...base, refuse: `ссылка ${rel} из git ведёт в несуществующую папку${to ? ` ${to}` : ""}` };
    let real: string;
    try { real = canonical(abs); } catch { return { ...base, refuse: `ссылку ${rel} из git не раскрыть` }; }
    if (!inside(real, dir) || inside(real, join(dir, ".git"))) return { ...base, refuse: `ссылка ${rel} из git ведёт за пределы проекта (${real})` };
    const repo = nested(join(real, "x"));
    if (repo) return { ...base, refuse: `ссылка ${rel} из git ведёт в другое git-репо (${repo})` };
    if (!statSync(real).isDirectory()) return { ...base, refuse: `ссылка ${rel} из git ведёт не в папку` };
    return { ...base, real, shown: slash(relative(dir, real)) };
  }
  return null;
}
