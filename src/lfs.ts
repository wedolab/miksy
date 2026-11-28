// Файлы skills, лежащие в git LFS (круг 12h). В объектах коммита (импорт командных skills) LFS-файл — всегда указатель,
// и в рабочей копии без git-lfs — тоже. Указатель распознаётся; содержимое берётся из хранилища LFS репо
// (<git-common-dir>/lfs/objects/aa/bb/<oid>), если оно уже там и совпадает по sha256 и размеру. Своего smudge и сети нет:
// содержимого нет — файл не доставляется, предупреждение говорит, что сделать
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gitMemo, gitSpawn } from "./git";
import { slash } from "./paths";

export type LfsPointer = { oid: string; size: number };

// Указатель LFS: маленький текст «version https://git-lfs.github.com/spec/v1», «oid sha256:<64 hex>», «size N»
export function lfsPointer(raw: Buffer): LfsPointer | null {
  if (raw.length > 1024) return null;
  const text = raw.toString("utf8");
  if (!/^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\n/.test(text)) return null;
  const oid = text.match(/^oid sha256:([0-9a-f]{64})\r?$/m);
  const size = text.match(/^size (\d+)\r?$/m);
  return oid && size ? { oid: oid[1], size: Number(size[1]) } : null;
}

// Каталог git репо (общий для worktree); null — не репо или git не ответил
function commonDir(repo: string): string | null {
  return gitMemo(`lfs-common|${repo}`, () => {
    const r = gitSpawn(["-C", repo, "rev-parse", "--git-common-dir"], { readOnly: true });
    const out = r.code === 0 ? r.out.trim() : "";
    return out ? resolve(repo, out) : null;
  });
}

// Содержимое по указателю из хранилища LFS репо; null — его там нет или оно не совпадает с указателем
export function lfsContent(repo: string, p: LfsPointer): Buffer | null {
  // oid проверен как 64 hex до построения пути (lfsPointer) — путь не выйдет из хранилища
  if (!/^[0-9a-f]{64}$/.test(p.oid)) return null;
  const dir = commonDir(repo);
  if (!dir) return null;
  try {
    const data = readFileSync(join(dir, "lfs", "objects", p.oid.slice(0, 2), p.oid.slice(2, 4), p.oid));
    return data.length === p.size && createHash("sha256").update(data).digest("hex") === p.oid ? data : null;
  } catch {
    return null;
  }
}

// Файл — указатель, содержимого нет: что сказать (путь файла — от skill; репо — где выполнить git lfs pull)
export const lfsMissingText = (rel: string, repo: string) =>
  `файл ${rel} лежит в git LFS, а его содержимого на этой машине нет (в репо — только указатель) — не доставлен; установите git-lfs и выполните git lfs pull в ${slash(repo)}, затем miksy sync`;

// Файл skill: указатель LFS заменяется содержимым; null — указатель без содержимого (файл не доставлять)
export function lfsResolve(raw: Buffer, repo: string): Buffer | null {
  const p = lfsPointer(raw);
  return p ? lfsContent(repo, p) : raw;
}
