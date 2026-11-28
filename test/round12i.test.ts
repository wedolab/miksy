// Круг 12i: внутренняя уборка. TOML без обхода Bun 1.3.14 (туда-обратно), причина «другой агент» в конфликте «файл
// переписала другая машина», отметки «доверие ставил miksy» (trustedBefore) по пропавшим папкам. Только временные каталоги
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { cliFixture, expectCode, put, said } from "./helpers";
import { git, yamlRoots } from "./rootshelp";
import { parseToml, tomlValue } from "../src/toml";

describe("12i п. 2: строки TOML", () => {
  test("табуляция, перевод страницы, DEL, кавычки и обратная косая — записываются и читаются обратно теми же", () => {
    const v = "a\tb\fc\u007fd\"e\\f\ng\rh";
    const text = `k = ${tomlValue(v)}\n`;
    expect(text).toContain("\\t");
    expect(text).toContain("\\f");
    expect(text).toContain("\\u007F");
    expect(text).not.toContain("\u007f");
    expect(parseToml(text).k).toBe(v);
  });
});

describe("12i п. 3: разные агенты не делят файлы", () => {
  // Инвариант, на котором держится rewrittenBy (src/apply.ts): блоки других машин читаются только этого агента, причины
  // «файл пишет другой агент» нет. Будущий адаптер начнёт писать файл другого — тест упадёт, ветку возвращать осознанно
  test("пути, которые miksy пишет (файлы, блоки, ключи, TOML, доверие), у разных агентов не пересекаются — дом и проект", () => {
    const agents = ["claude", "codex", "opencode", "antigravity"];
    const f = cliFixture({ agents, projects: ["Org/p1"], builtin: true });
    put(`${f.config}/layers/global/mcp/g.yaml`, "name: g\ncommand: echo\n");
    put(`${f.config}/layers/global/skills/gs/SKILL.md`, "---\nname: gs\ndescription: Does things\n---\nBody\n");
    put(`${f.config}/layers/tree/mcp/w.yaml`, "name: w\ncommand: echo\n");
    put(`${f.config}/layers/tree/skills/ws/SKILL.md`, "---\nname: ws\ndescription: Does things\n---\nBody\n");
    expectCode(f.run(["sync", "--global"]), 0);
    expectCode(f.run(["sync", `${f.ws}/Org/p1`]), 0);
    const targets = JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8")).targets as Record<string, Record<string, any>>;
    const byAgent = new Map<string, Set<string>>();
    for (const [id, st] of Object.entries(targets)) {
      const agent = id.slice(0, id.indexOf("|"));
      const paths = [...Object.keys(st.files ?? {}), ...Object.keys(st.blocks ?? {}), ...Object.keys(st.merges ?? {}), ...Object.keys(st.toml ?? {}),
        ...Object.keys(st.trust ?? {}).map((k) => JSON.parse(k)[0] as string), ...Object.keys(st.approvals ?? {})];
      const set = byAgent.get(agent) ?? new Set<string>();
      for (const p of paths) set.add(p.toLowerCase());
      byAgent.set(agent, set);
    }
    expect([...byAgent.keys()].sort()).toEqual([...agents].sort());
    for (const [a, set] of byAgent) expect(set.size, a).toBeGreaterThan(2);
    const shared: string[] = [];
    for (const [a, pa] of byAgent) for (const [b, pb] of byAgent) if (a < b) for (const p of pa) if (pb.has(p)) shared.push(`${a} и ${b}: ${p}`);
    expect(shared).toEqual([]);
  }, 90000);
});

describe("12i п. 4: отметки «доверие ставил miksy» по пропавшим папкам", () => {
  const ledger = (f: { config: string }) => JSON.parse(readFileSync(`${f.config}/local/state/manifest.json`, "utf8"));
  const marked = (f: { config: string }, dir: string) => Object.keys(ledger(f).trustedBefore ?? {}).some((id) => id.toLowerCase().endsWith(`|${dir.toLowerCase()}`));

  test("папка удалена в доступном корне — после clean отметки нет; папка на месте — отметка остаётся", () => {
    const f = cliFixture({ projects: ["Org/gone", "Org/kept"] });
    for (const p of ["gone", "kept"]) expectCode(f.run(["sync", `${f.ws}/Org/${p}`]), 0);
    expectCode(f.run(["clean", `${f.ws}/Org/kept`]), 0);
    expect(marked(f, `${f.ws}/Org/kept`)).toBe(true);
    rmSync(`${f.ws}/Org/gone`, { recursive: true, force: true });
    const r = f.run(["clean", `${f.ws}/Org/gone`]);
    expectCode(r, 0);
    expect(marked(f, `${f.ws}/Org/gone`), said(r)).toBe(false);
    expect(marked(f, `${f.ws}/Org/kept`)).toBe(true);
    // Следующий sync другой цели отметку живой папки не трогает
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    expect(marked(f, `${f.ws}/Org/kept`) || existsSync(`${f.ws}/Org/kept/CLAUDE.local.md`)).toBe(true);
  }, 90000);

  test("корень недоступен (диск не подключён) — отметка остаётся; папка вне workspace — тоже", () => {
    const f = cliFixture({ projects: [] });
    const extra = `${f.dir}/extra`;
    git(`${extra}/Org/q`);
    git(`${extra}/Org/w`);
    put(`${f.config}/local/machine.yaml`, `${yamlRoots([f.ws, { path: extra, tree: "X" }])}agents: [claude]\n`);
    for (const p of ["q", "w"]) expectCode(f.run(["sync", `${extra}/Org/${p}`]), 0);
    expectCode(f.run(["clean", `${extra}/Org/q`]), 0);
    expectCode(f.run(["clean", `${extra}/Org/w`]), 0);
    expect([marked(f, `${extra}/Org/q`), marked(f, `${extra}/Org/w`)]).toEqual([true, true]);
    // Диск с корнем не подключён: «папки нет» не значит «пропала»
    renameSync(extra, `${f.dir}/extra-away`);
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    expect([marked(f, `${extra}/Org/q`), marked(f, `${extra}/Org/w`)]).toEqual([true, true]);
    // Корень убран из workspace, папки нет — вне корней: тоже не трогаем
    put(`${f.config}/local/machine.yaml`, `${yamlRoots([f.ws])}agents: [claude]\n`);
    expectCode(f.run(["sync", "--all", "--yes"]), 0);
    expect([marked(f, `${extra}/Org/q`), marked(f, `${extra}/Org/w`)]).toEqual([true, true]);
  }, 90000);
});
