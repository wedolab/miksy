// Основная версия opencode по установке (сводка окружения: doctor, мастер) — src/adapter.ts programMajor
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { slash, realPath } from "../../src/paths";
import { real } from "../../src/environ";

const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

// Официальный установщик (opencode.ai/install — 1.x, opencode.ai/v2/install — 2.x) кладёт opencode в
// ~/.opencode/bin. Установщик 2.x рядом всегда пишет команду совместимости opencode2 — маленький скрипт,
// который запускает opencode из того же каталога; установщик 1.x её не пишет (а opencode2 — большая
// программа: так раньше ставили 2.x рядом с 1.x). Возвращает основную версию или null — не этот случай
function installerMajor(exe: string): number | null {
  for (const p of [slash(exe), (() => { try { return slash(realPath(exe)); } catch { return null; } })()]) {
    if (!p || !/\/\.opencode\/bin\/opencode(\.exe|\.cmd)?$/i.test(p)) continue;
    const dir = dirname(p);
    const shim = ["opencode2", "opencode2.cmd"].map((n) => join(dir, n)).find(isFile);
    let small = "";
    try { if (shim && statSync(shim).size < 4096) small = readFileSync(shim, "utf8"); } catch { /* нет доступа — как без скрипта */ }
    return /opencode(\.exe)?["\s]/.test(small) ? 2 : 1;
  }
  return null;
}

// Основная версия opencode — по пакету, из которого он установлен (npm: opencode-ai — 1.x, @opencode/cli
// — 2.x; Homebrew — по каталогу Cellar; официальный установщик — по команде opencode2 рядом); иначе —
// неизвестна. Сам opencode не запускается: проверка только читает (opencode 2.x при запуске поднимает
// фоновый сервис)
export function opencodeMajor(exe: string): number | null {
  const where = [slash(exe), slash(real(exe))];
  try { if (statSync(exe).size < 65536) where.push(readFileSync(exe, "utf8")); } catch { /* нет доступа — по пути */ }
  const text = where.join("\n").replaceAll("\\", "/");
  if (/node_modules\/opencode-ai\//.test(text)) return 1;
  if (/node_modules\/@opencode\/cli\//.test(text)) return 2;
  const brew = text.match(/Cellar\/opencode\/(\d+)\./);
  return brew ? Number(brew[1]) : installerMajor(exe);
}


// Версия opencode [основная, младшая] по установке (сам opencode не запускается): npm — package.json пакета @opencode/cli
// или opencode-ai (путь из команды или её скрипта-обёртки), Homebrew — каталог Cellar/opencode/<версия>; иначе null
export function opencodeVersion(exe: string): [number, number] | null {
  const real1 = (() => { try { return slash(real(exe)); } catch { return slash(exe); } })();
  let text = real1;
  try { if (statSync(exe).size < 65536) text += "\n" + readFileSync(exe, "utf8"); } catch { /* нет доступа — по пути */ }
  text = text.replaceAll("\\", "/");
  const brew = text.match(/Cellar\/opencode\/(\d+)\.(\d+)/);
  if (brew) return [Number(brew[1]), Number(brew[2])];
  for (const pkg of ["@opencode/cli", "opencode-ai"]) {
    if (!text.includes(`node_modules/${pkg}/`)) continue;
    const at = real1.indexOf(`node_modules/${pkg}/`);
    const files = [...(at >= 0 ? [`${real1.slice(0, at)}node_modules/${pkg}/package.json`] : []), join(dirname(exe), "node_modules", pkg, "package.json")];
    for (const f of files) {
      try {
        const v = String((JSON.parse(readFileSync(f, "utf8")) as { version?: unknown }).version ?? "").match(/^(\d+)\.(\d+)/);
        if (v) return [Number(v[1]), Number(v[2])];
      } catch { /* нет файла */ }
    }
  }
  return null;
}

// opencode этой машины отдаёт серверу секрет из файла сам ({file:} в environment и command, круг 13d): 2.1 и новее —
// проверено вживую 2.1.4 (путь с пробелом и кириллицей, " и \, перевод строки в конце срезается, отсутствующий файл — пустое
// значение, конфиг цел). До 2.1 отсутствующий файл ломал весь конфиг, " — JSON. Неизвестная версия — нет (обёртка)
const versions = new Map<string, [number, number] | null>();
export function opencodeFileStdio(): boolean {
  // Песочница тестов: версия — из MIKSY_TEST_OPENCODE_VERSION (нет — неизвестна)
  const v = process.env.MIKSY_TEST_SANDBOX ? (process.env.MIKSY_TEST_OPENCODE_VERSION?.match(/^(\d+)\.(\d+)/)?.slice(1).map(Number) as [number, number] | undefined) ?? null
    : (() => { const exe = Bun.which("opencode"); if (!exe) return null; if (!versions.has(exe)) versions.set(exe, opencodeVersion(exe)); return versions.get(exe)!; })();
  return !!v && (v[0] > 2 || (v[0] === 2 && v[1] >= 1));
}

// opencode этой машины (первый в PATH) — 1.x (круг 12y: MCP-серверы тогда пишутся в прежней форме mcp.<имя>; 1.18.19
// на Windows с новой формой не запускается). Нет opencode или версия неизвестна — нет
const majors = new Map<string, number | null>();
export function opencodeV1(): boolean {
  // Песочница тестов: настоящий opencode не смотрится, версия — из MIKSY_TEST_OPENCODE_MAJOR (нет — неизвестна)
  if (process.env.MIKSY_TEST_SANDBOX) return process.env.MIKSY_TEST_OPENCODE_MAJOR === "1";
  const exe = Bun.which("opencode");
  if (!exe) return false;
  if (!majors.has(exe)) majors.set(exe, opencodeMajor(exe));
  return majors.get(exe) === 1;
}
