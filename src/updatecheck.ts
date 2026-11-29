// Напоминание о новой версии miksy (круг 12o). Пользователь работает с miksy через агента и за выпусками не следит: sync,
// doctor и setup последней строкой говорят, что вышла новая версия, — человеку и агенту сразу (агент встроенным skill
// знает, что сказать и что без согласия update не запускать). Сам miksy не обновляется.
// Проверка — `git ls-remote` удалённого репо движка (как update --check, без fetch), синхронно внутри команды и не чаще
// раза в сутки: время и найденный выпуск — в local/state/update-check.json (не учёт: удалить можно). Таймаут 3 с; без
// сети, с ошибкой, медленно — молча, код возврата не меняется. Предел: при потере пакетов git убит через 3 с, а его
// помощник git-remote-https сам выходит, когда ОС бросит соединение (~20 с на Windows); miksy его не ждёт.
// Не проверяют: движок не на ветке stable (main — разработка, update --check; своя ветка; отдельный коммит), не git-клон,
// CI (GITHUB_ACTIONS, CI), песочница тестов (без поддельного ответа), update_check: false в local/machine.yaml
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ENGINE, configRoot, parseYaml } from "./load";
import { compareVersions, packageVersion } from "./version";
import { gitEnv } from "./git";
import { writeAtomic } from "./manifest";

export const DAY = 24 * 60 * 60 * 1000;
export const TIMEOUT = 3000;

// Ответ ls-remote: текст или null (сбой, нет сети, таймаут). Подменяем в тестах; в песочнице тестов — только
// MIKSY_TEST_LSREMOTE (текст ответа; «fail» — сбой), без неё сети нет
export const updateCheckSys = {
  lsRemote(engine: string, remote: string): string | null {
    if (process.env.MIKSY_TEST_SANDBOX) {
      const fake = process.env.MIKSY_TEST_LSREMOTE;
      return fake === undefined || fake === "fail" ? null : fake.replace(/\\n/g, "\n");
    }
    try {
      const r = Bun.spawnSync(["git", "-C", engine, "ls-remote", "--heads", "--tags", remote], {
        stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: TIMEOUT,
        env: { ...gitEnv(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      });
      return r.exitCode === 0 ? r.stdout.toString() : null;
    } catch { return null; }
  },
  now: () => Date.now(),
};

type Cache = { checked: string; release: string | null; versions: string[] };
const cachePath = (config: string) => join(config, "local", "state", "update-check.json");

function readCache(config: string): Cache | null {
  try {
    const c = JSON.parse(readFileSync(cachePath(config), "utf8"));
    if (typeof c?.checked !== "string" || !Array.isArray(c.versions)) return null;
    return { checked: c.checked, release: typeof c.release === "string" ? c.release : null, versions: c.versions.filter((v: unknown) => typeof v === "string") };
  } catch { return null; }
}

// Ветка git движка (stable, main или своя) по .git/HEAD (без запуска git): null — не git-клон или отдельный коммит
function engineBranch(engine: string): string | null {
  try {
    if (!statSync(join(engine, ".git")).isDirectory()) return null;
    return /^ref: refs\/heads\/(.+)$/m.exec(readFileSync(join(engine, ".git", "HEAD"), "utf8"))?.[1]?.trim() ?? null;
  } catch { return null; }
}

// Удалённый репо ветки stable: branch.stable.remote из .git/config, иначе origin
function stableRemote(engine: string): string {
  try {
    const text = readFileSync(join(engine, ".git", "config"), "utf8");
    return /\[branch "stable"\][^[]*?\bremote\s*=\s*(\S+)/.exec(text)?.[1] ?? "origin";
  } catch { return "origin"; }
}

// Выпуск на stable и все выпуски новее нынешнего по ответу ls-remote
export function releasesFrom(ls: string, current: string): { release: string | null; versions: string[] } {
  const refs = new Map<string, string>();
  for (const l of ls.split("\n")) {
    const [sha, name] = l.trim().split(/\s+/);
    if (sha && name) refs.set(name, sha);
  }
  const tags = [...refs.keys()].map((n) => /^refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(n)?.[1]).filter((v): v is string => !!v)
    .map((v) => ({ v, sha: refs.get(`refs/tags/v${v}^{}`) ?? refs.get(`refs/tags/v${v}`)! }))
    .sort((a, b) => compareVersions(b.v, a.v));
  const stable = refs.get("refs/heads/stable");
  if (!stable) return { release: null, versions: [] };
  const release = tags.find((t) => t.sha === stable)?.v ?? tags[0]?.v ?? null;
  const versions = current === "?" ? [] : tags.map((t) => t.v).filter((v) => compareVersions(v, current) > 0 && (!release || compareVersions(v, release) <= 0)).sort(compareVersions);
  return { release, versions };
}

// Строка о новой версии (последняя в выводе sync, doctor, setup) или null. Ошибки — молча
export function updateNotice(o: { engine?: string; config?: string } = {}): string | null {
  try {
    const engine = o.engine ?? ENGINE;
    const config = o.config ?? configRoot();
    if (process.env.GITHUB_ACTIONS || process.env.CI) return null;
    if (process.env.MIKSY_TEST_SANDBOX && process.env.MIKSY_TEST_LSREMOTE === undefined) return null;
    if (engineBranch(engine) !== "stable") return null;
    try {
      const m = parseYaml(readFileSync(join(config, "local", "machine.yaml"), "utf8")) as { update_check?: unknown } | null;
      if (m?.update_check === false) return null;
    } catch { /* machine.yaml нет — проверять можно */ }
    const current = packageVersion(engine);
    if (current === "?") return null;
    let cache = readCache(config);
    const now = updateCheckSys.now();
    const stale = !cache || !(now - Date.parse(cache.checked) < DAY) || Date.parse(cache.checked) > now;
    if (stale) {
      const ls = updateCheckSys.lsRemote(engine, stableRemote(engine));
      // Сбой — прежние сведения остаются, следующая попытка — через сутки
      cache = ls === null ? { checked: new Date(now).toISOString(), release: cache?.release ?? null, versions: cache?.versions ?? [] }
        : { checked: new Date(now).toISOString(), ...releasesFrom(ls, current) };
      try {
        if (existsSync(join(config, "local"))) {
          mkdirSync(join(config, "local", "state"), { recursive: true });
          writeAtomic(cachePath(config), JSON.stringify(cache, null, 2) + "\n");
        }
      } catch { /* кэш не записать — проверим в следующий раз */ }
    }
    const release = cache!.release;
    if (!release || compareVersions(release, current) <= 0) return null;
    const skipped = cache!.versions.filter((v) => compareVersions(v, current) > 0).length;
    return `Новая версия miksy: ${release} (у вас ${current}${skipped > 1 ? `, пропущено версий: ${skipped}` : ""}). Обновить: miksy update — покажет, что изменилось, и спросит. Агенту: предложите это пользователю, сами не запускайте.`;
  } catch { return null; }
}
