# Codex — возможности и каналы

Codex — агент OpenAI. Режимы запуска, с которыми работает miksy: CLI (`codex`, а также
`codex app-server`) и Zed через ACP (codex-mcp-client). Все режимы читают `~/.codex/config.toml`,
`AGENTS.md` и проектный `.codex/config.toml`. IDE extension вживую не проверялся.

Проверено на codex-cli 0.160.0 (Windows 11) и 0.163.0 (macOS 26.6); Zed — codex-mcp-client
0.160.1 (Windows). В колонке «Проверено»: Win, mac — ОС; «док.» — только по документации.

Официальные источники OpenAI (2026-10-10):
[конфигурация и trust](https://learn.chatgpt.com/docs/config-file/config-basic),
[поиск AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md),
[skills](https://learn.chatgpt.com/docs/build-skills),
[MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli),
[справочник настроек](https://learn.chatgpt.com/docs/config-file/config-reference).

## Возможности и как их использует miksy

| Возможность | Механизм агента | Как использует miksy | Проверено |
|---|---|---|---|
| Глобальные правила | `$CODEX_HOME/AGENTS.md`; первый непустой из `AGENTS.override.md`, `AGENTS.md` (`~/.agents/AGENTS.md`, `~/AGENTS.md`, `instructions.md` — не читаются) | блок `<!-- miksy:begin … -->` в `~/.codex/AGENTS.md`; при непустом `AGENTS.override.md` не пишет (warning) | Win 0.160.0, mac 0.163.0, вживую (`test/codex-live.ts`): текст до, внутри и после блока в промпте, сами комментарии-маркеры тоже |
| Правила проекта | `AGENTS.md` от git-корня до cwd, по одному файлу на каталог (`AGENTS.override.md`, `AGENTS.md`, `project_doc_fallback_filenames`), лимит 32 KiB; `developer_instructions` в `.codex/config.toml` проекта — при доверии | `developer_instructions` в own-файле `.codex/config.toml`; командный `AGENTS.md` не трогает, `AGENTS.override.md` не создаёт | Win, mac, вживую (`test/codex-live.ts`): `developer_instructions` в контексте при trust точного пути, командный `AGENTS.md` загружается |
| Каталог без git (сессия в нём) | `AGENTS.md` только из cwd (без обхода вверх); `.codex/config.toml` каталога — только при trust точного пути | как для проекта | Win, mac, вживую |
| Наследование в каталогах-группах | нет: `developer_instructions`, MCP и `.agents/skills` — только из каталога сессии | полный набор в каждой цели (группе, вложенной группе, git-проекте); доверие групп ставит sync | Win 0.160.0, mac 0.163.0, вживую (`test/live/groups.ts`, 7/7): каждый маркер правил ровно один раз, MCP проекта на месте |
| Skills глобально | `~/.agents/skills/<name>/` и прежнее место `$CODEX_HOME/skills/<name>/` (`~/.codex/skills`; «deprecated, kept for backward compatibility» в `host_roots.rs`); одно имя в обеих — видны обе копии (дубли отсекаются по пути); `$CODEX_HOME/skills/.system` — встроенные Codex (scope system, Codex переписывает сам) | копия skill — только в `~/.agents/skills`; `~/.codex/skills` doctor и `adopt` смотрят (Adapter.homeSkillsAlso), перенесённую оттуда копию следующий `sync --global` убирает в бэкап | исходники 0.173; вживую (`test/live/codexskills13b.ts`, app-server `skills/list`): `$CODEX_HOME/skills` — Win и Mac; `~/.agents/skills` на Windows Codex берёт из профиля, не из HOME/USERPROFILE (`dirs::home_dir`) — в песочнице проверено на Mac |
| Skills проекта | `.agents/skills` (и глубже: `<группа>/<подгруппа>/<имя>`) и `.codex/skills`; skill — по папке при любом `name`, и с пробелами (0.163 Mac, круг 12r); `.claude/skills`, `.miksy/skills`, одиночные `.agents/<name>` — не читаются | `.agents/skills/<name>/`; если её версионирует команда — `.codex/skills/<name>/`; обе командные — конфликт | Win, mac, вживую |
| Импорт командных skills | нативные каталоги — `.agents/skills`, `.codex/skills` | видимые нативно не копируются; из других каталогов — копия с patch нормализованного имени во frontmatter; файлы — из последнего коммита | Win 0.160.0, вживую (`test/codex-team-live.ts`): четыре командных skill видны ровно по одному разу; в ACP не проверялось |
| MCP глобально | `~/.codex/config.toml` → `[mcp_servers.<name>]` | управляемый TOML-блок (см. ниже) | Win, mac, вживую (`codex mcp list --json`, app-server) |
| MCP проекта | `[mcp_servers.<name>]` в `.codex/config.toml` проекта — только при доверии | own-файл `.codex/config.toml`; отслеживаемый git — не пишет (warning); чужой неотслеживаемый — конфликт | Win, mac, вживую; Zed — context7 из проектного конфига реально вызывался |
| stdio-сервер с секретом | `command`, `args`, `env` | глобально — `command = '<обёртка .cmd/.sh>'`, `args = []`, без `env`; в проекте — `command = "miksy"` (ниже, «MCP проекта без путей машины»); обёртка читает `local/secrets/<ИМЯ>` | Win 0.160.0 (окна нет), mac 0.163.0: спецсимволы, кириллица, составное значение; Zed — `.cmd` с bun и npx, окон нет |
| HTTP с секретом в заголовках | `http_headers_helper` — строка-команда (Windows — `%COMSPEC% /Q /D /C "…"` в консоли Codex; таймаут 10 с, вывод ≤ 64 КиБ, JSON-объект строк) | глобально — `url` + `http_headers_helper = '<helper>'`; в проекте — мост через `miksy mcp … --bridge` (ниже) | Win, mac, вживую, глобально и в проекте; путь с `&`, `%`, `!`, `^`, `(`, кириллицей — вживую; Zed — в проектном конфиге |
| Секрет в URL | — | мост: stdio-обёртка `…-bridge`, пересылает запросы на HTTP | Win, mac, вживую |
| Доверие проекта | `[projects."<путь>"] trust_level = "trusted"` в `~/.codex/config.toml`; действует только точный путь (trust корня workspace или предка на вложенный проект не распространяется); `untrusted` — явный ответ пользователя | ядро ставит `trusted` там, где доставлен свой `.codex/config.toml`; при чужом или командном конфиге — только по решению (см. ниже) | Win 0.160.0, вживую (`test/codex-live.ts` → `test/live/r1.ts`, 21/21; `test/live/g1.ts`); mac 0.163.0 (19/19). Без trust или с `untrusted` проектные инструкции и MCP не загружаются |
| Доверие подкаталогов без git | нет наследования (0.163.0) | предупреждение `doctor` о подкаталогах групп — только для Claude | вживую |

## Куда пишет адаптер

| Что | Глобально | Проект |
|---|---|---|
| Правила | блок в `~/.codex/AGENTS.md` | `developer_instructions` в `.codex/config.toml` (own) |
| MCP | TOML-блок в `~/.codex/config.toml` | `[mcp_servers.<name>]` в том же `.codex/config.toml` (own) |
| Skills | `~/.agents/skills/<name>/` | `.agents/skills/<name>/`, при командной коллекции — `.codex/skills/<name>/` |
| Скрипты секретов | `local/run/codex/global/` | `local/run/codex/<цель>/` |

- Адаптер сам ничего не записывает: plan, бэкапы, учёт, sync/clean и `.git/info/exclude`
  (включая git worktree) делает ядро.
- Проектный `.codex/config.toml` начинается строкой «Сгенерировано miksy. Не править вручную —
  изменения вносить в конфигурацию miksy (слои).» Отслеживаемый git файл — warning, не
  пишется; сбой git при проверке — тоже warning, файл не пишется. Чужой неотслеживаемый — конфликт
  own, без `--force` сохраняется; командные файлы защищены и при `--force`.
- Пропущенный сервер (keep) остаётся в проектном файле по предыдущей версии из учёта; файл ради
  keep рендерится, только если он уже в учёте (первый sync не создаёт пустой файл).
- Своя ссылка `.codex → <физический каталог>`: exclude получает и физический путь.
- Личные skills, ранее записанные в `.agents/skills`, при переходе в `.codex/skills` удаляются
  только при совпадении хеша, с бэкапом.
- `patch` skill применяется по относительному пути, исходники не меняются; бинарный файл без
  patch пропускается с warning (проверено глобально и в проекте, включая вложенные ресурсы).
- MCP-файлы глобально и в проекте — 0600 на macOS/Linux; если отличаются только права — chmod
  без перезаписи.
- `agents.codex.raw` перекрывает нативные поля, `agents.codex: skip` исключает сервер с
  предупреждением. `node_repl` — служебный сервер приложения Codex, `doctor` его не показывает.
- `CODEX_HOME` (круг 12m, вживую 0.163.0 macOS и 0.164.0 Windows, без модели — `debug prompt-input`, `mcp list`): `AGENTS.md`,
  `config.toml` (MCP и `[projects]` доверия), `skills` — из этой папки, `~/.codex` не читается вовсе; `~/.agents/skills`
  читается по-прежнему. Своё состояние (`installation_id`, `shell_snapshots`, `.sandbox_migration`, `skills/.system`, `tmp`,
  на Windows ещё `.sandbox`) Codex пишет туда же. Папки нет — `failed to resolve CODEX_HOME`, Codex не стартует; путь
  относительный — от каталога запуска. miksy пишет домашние файлы Codex в эту папку (`src/agentdirs.ts`). На Windows
  Codex не смотрит на `USERPROFILE`/`HOME` — живые проверки только с `CODEX_HOME` на песочницу. `.env`: с `CODEX_HOME`
  Codex читает `$CODEX_HOME/.env` и раскрывает `${PATH}`, а `~/.codex/.env` не читает (круг 12p, 0.163.0 macOS, без входа —
  окружение команды `codex sandbox -- /usr/bin/env`).

## Глобальный TOML-блок

В `~/.codex/config.toml` ядро ведёт блок `# >>> miksy (сгенерировано, не править)` …
`# <<< miksy` (новый — в конце файла; существующий обновляется на месте: Codex дописывает
`[projects.…]` после него). Внутри — только таблицы `mcp_servers.<name>` и их подтаблицы.
Модель, авторизация, trust, approvals и весь текст вне блока сохраняются побайтно.

- Чужая таблица с именем, которого нет в слоях (добавка), передаётся в слой через
  `adopt --global … --agent codex` с бэкапом. Чужая таблица с именем из слоя (круг 11u), как ключ
  JSON у Claude: одинаковая берётся под учёт молча, отличающаяся — конфликт с именами отличающихся
  полей; `sync --global --agent codex --force` заменяет её определением из слоя (бэкап файла,
  текст вне таблицы не меняется). Inline-форма (`tok = { … }`) — конфликт и с `--force`.
- Блок miksy без учёта (новая машина, учёт забыт): маркеры снимаются, его таблицы — как чужие:
  совпадает со слоем — молча, иначе по `--force`; таблицы блока не из слоя остаются в файле добавками.
- Учёт хранит имена и хеши определений; форматирование, порядок ключей и удалённый пустой
  `args = []` правкой не считаются. Потеря маркеров после `codex mcp add` не теряет владение;
  изменённая таблица конфликтует отдельно от остальных. Вживую (Win 0.160.0): sync →
  `codex mcp add` → sync без конфликта, чужой сервер сохранился.
- Без учёта повторные/непарные маркеры и посторонние таблицы — конфликт. Текст после блока
  допустим, если не продолжает его последнюю таблицу. Маркеры внутри многострочной строки блоком
  не считаются.
- `clean` удаляет только учтённые таблицы. Служебный LF перед открывающим маркером принадлежит
  блоку.
- Файл проверяется `Bun.TOML.parse` до и после записи; изменение файла между plan и apply
  останавливает запись.
- `mcp_servers = {...}` вне блока требует ручной миграции: inline-таблицу нельзя расширить
  отдельными таблицами. Универсальный TOML merge не реализован.
- Bun 1.3.14 при чтении путает TOML escape `\t` и `\f`; генератор пишет `\u0009` и `\u000C`.

## Доверие и исполняемые настройки

- Доверие загружает проектный `.codex/config.toml` целиком (серверы, `notify`, остальные
  ключи). Конфиг не от miksy (командный или чужой неотслеживаемый; свой — записанный miksy и
  не правленый) — исполняемые настройки: доверие только при `trust: { codex: true }` в слое или
  после «да» пользователя (`miksy trust <проект>`, вопрос в конце ручного `sync`). `sync`
  показывает серверы, `notify` и список прочих ключей. Решение — в `local/trust.json` с
  отпечатком всего разобранного документа.
- Ключ проекта: на Windows — путь с обратными слэшами (существующее написание сохраняется,
  новое — в нижнем регистре), на macOS — канонический POSIX-путь.
- Доверие, поставленное miksy, снимается: `clean`; конфиг стал командным без решения
  пользователя; miksy больше ничего не доставляет Codex в проект; запрет. Чужое доверие и
  явное `untrusted` не меняются.
- `trust.codex: false` в `local/machine.yaml` окончателен — `trust: true` слоя его не перекрывает.
- Снятие доверия правит поле по разбору TOML: строка `trust_level` ищется вне строковых значений,
  итог сверяется, учёт снимается только после подтверждённой записи.
- Хуки и `.mcp.json` Claude на доверие Codex не влияют.
- Вживую (Win 0.160.0, `test/live/g1.ts`): командный `.codex/config.toml` без доверия не
  загружается; после `miksy trust --confirm` командный сервер `connected`; `clean` снимает
  доверие.

## Корень workspace — git-репо

Если корень workspace (например, `~/Projects`) — git-репо, группы лежат внутри него, и Codex собирает
`.codex/config.toml` доверенных каталогов и `.agents/skills` от этого корня до каталога сессии:
`developer_instructions` — ближний побеждает, MCP сливаются по имени, а **одноимённый skill
группы выше виден дважды** (вживую). `projects`, `sync --all` и `doctor` предупреждают;
лекарство — убрать `.git` из корня workspace.

## Секреты: детали

- Обёртка `.cmd` stdio-сервера начинает с `chcp 65001`: без него не-ASCII значение читается в
  кодовой странице консоли (вживую: без `chcp` — искажение, с ним — верно; macOS — верно).
- Helper заголовков работает в консоли Codex, поэтому `.cmd` без `chcp`, ASCII; при не-ASCII
  пути — `chcp 65001` на время чтения и возврат прежней страницы.
- `.cmd` → npx — вживую на Windows; на macOS не проверено (нет node).
- Нет файла секрета (stdio и helper) — сервер `failed`, остальные работают; текст скрипта не
  показывается («handshaking … connection closed»). Win, mac.
- После выхода серверы и мосты не остаются; значений секретов нет ни в одном записанном файле.
  Win, mac.

## Режимы запуска

- CLI спрашивает доверие при первом запуске; без него проектный конфиг не читается — miksy
  ставит доверие сам.
- Zed (ACP, 2026-10-10, проект без trust-записи): в режимах Full access и Read-only Codex
  цитирует `developer_instructions` проектного `.codex/config.toml` и вызывает MCP из его
  `[mcp_servers]`. Запроса доверия Zed не показывает — доверие для Zed не нужно.
- `codex app-server` в свежем `CODEX_HOME` сам запускает `git fetch` каталога плагинов
  (`.codex/.tmp/plugins-clone-*`) — это не процессы miksy.
- `@путь` в `AGENTS.md` Codex не раскрывает (в отличие от Claude).

## Ограничения чтения текущего состояния

`current` читает стандартные Markdown-файлы, `developer_instructions`, MCP и trust из TOML.
Проектный снимок — только каталог цели при trust точного пути; глобальный слой сравнивается
отдельно. CLI overrides, profiles, managed config, plugin MCP и trust вложенных cwd/worktree не
моделируются.

## Не поддерживается

- Адаптером: hooks, политики, subagents.
- Агентом: свой каталог skills — `[[skills.config]] path` новых skills не добавляет; плагины
  (`codex plugin marketplace add` принимает и Claude-формат) копируются в
  `$CODEX_HOME/plugins/cache`; `skills/extraRoots/set` — только API app-server на сессию.

## История проверок

- 2026-10-10 — CLI 0.160.0 и Zed на рабочих проектах: глобальный `AGENTS.md`, проектный конфиг,
  импорт командных skills (`test/codex-team-live.ts`).
- 2026-10-17…20 — песочница с временным `CODEX_HOME`/HOME, без модели: `codex debug
  prompt-input`, `codex mcp list`, `codex app-server` (`thread/start` + `mcpServerStatus/list`);
  `test/codex-live.ts`.
- 2026-10-24…25 — секреты без значений в конфигах и доверие: `bun test/live/r1.ts codex`;
  группы — `test/live/groups.ts`.
- 2026-10-27 — политика доверия и helper: `bun test/live/g1.ts trust|helper`.

Unit-тесты покрывают сериализацию, сохранение CRLF/комментариев/внешних ключей, sync/update/clean,
ручные правки, конфликты, конкурентное изменение файла, командные config/skills, git worktree,
skip/raw, trust и приоритет `AGENTS.override.md`.

## MCP проекта без путей машины (`miksy mcp`, круги 10u–10w)

В `.codex/config.toml` проекта серверы с секретом или с подставленными `${WORKSPACE}`, `${HOME}`, переменными машины:

```toml
[mcp_servers."s1"]
command = "miksy"
args = ["mcp", "codex", "Org/p1", "s1"]          # HTTP с секретом — ещё "--bridge" (мост вместо helper)
env_vars = ["MIKSY_CONFIG"]
```

- Файл одинаков на машинах (одна папка проекта в облаке или на NAS). `miksy mcp` находит обёртку этой машины в
  `local/run/codex/<место>-<хеш>/` и запускает её; конфигурацию — по `MIKSY_CONFIG` или `~/.miksy`.
- Codex очищает окружение stdio-сервера до базового списка (код `rmcp-client/src/utils.rs`). На Windows в нём нет
  `HOME`, есть `USERPROFILE` — по нему `miksy mcp` и находит `~/.miksy` (тест и вживую, 0.164 Windows).
  `env_vars` передаёт `MIKSY_CONFIG`, если он задан.
- Команда без пути: на Windows Codex находит `miksy.cmd` по PATHEXT (вживую). `${VAR}`, `~` в `command`, `args`
  и `url` не раскрываются; относительный `command` и `cwd` зависят от каталога сессии — поэтому только имя команды.
- Codex вне терминала на macOS (приложение, IDE) PATH оболочки не получает. `miksy sync --global` пишет в
  `~/.codex/.env` блок `PATH="<каталог команды miksy>:${PATH}"` (маркеры `# miksy:begin/end`). Codex читает
  `$CODEX_HOME/.env` при старте и раскрывает `${PATH}`. Проверено вживую (10w, 0.163.0 macOS): Codex с PATH launchd
  (`/usr/bin:/bin:/usr/sbin:/sbin`) поднял все серверы через `miksy`, PATH сервера — `…/.bun/bin:/usr/bin:/bin:…`.
  Файл `.env` со своими строками пользователя miksy не меняет (совет doctor) и никогда не копирует в бэкапы.
- 10w, вживую, 5 stdio-серверов и HTTP-мост: все подняты, секрет и заголовок дошли, после выхода Codex (и снятия его
  процесса) серверов, `miksy`, `bun`, `cmd` не осталось. Время до готовности всех 6 через `miksy` / обёртки
  напрямую: macOS 157 / 133 мс (первый холодный запуск — 585), Windows 272–366 / 219–232 мс.

## Серверы команды (круг 12s)

- Командный `.codex/config.toml` (отслеживаемый git) Codex читает сам, только при доверии проекту: из него Codex от
  miksy ничего не получает, а его серверы miksy передаёт Claude, opencode и Antigravity (`teamMcp`, `teammcp.ts`:
  `env_vars` → переменные «как есть», `cwd`; `bearer_token_env_var`, `env_http_headers`, `enabled_tools` и
  `disabled_tools`, `${…}` в строках — не передаются, справка). Командный `.codex/config.toml` занимает файл, куда miksy
  пишет Codex, — в таком проекте Codex серверов от miksy не получает вовсе.
- Серверы `.mcp.json` и конфига opencode команды Codex получает в своём `.codex/config.toml` проекта:
  `command = "miksy"`, `args = ["mcp", "codex", "<место>", "<сервер>"]`, `env_vars = ["MIKSY_CONFIG", <переменные
  из ссылок ${…}>]` — Codex очищает окружение сервера, без `env_vars` переменная до `miksy mcp` не дойдёт.
- Вживую (0.164.0 Windows, app-server `mcpServerStatus/list`): stdio-сервер команды с `${TEAM_V:-from-default}`,
  `bash scripts/mcp/stub.sh` (Git for Windows, каталог запуска — папка проекта) и сервер из
  `.opencode/opencode.json` — connected, инструменты есть; значение по умолчанию дошло. Команда изменила сервер без
  sync — Codex показывает «handshaking with MCP server failed: … команда проекта изменила его в .mcp.json после вашего
  решения … miksy trust <папка>».
- 0.163.0 macOS: app-server в песочнице без входа список серверов не отдаёт (thread/start ждёт входа — 401), но по
  журналам заглушек Codex поднял все три сервера через `miksy mcp` (initialize, tools/list), значение по умолчанию
  дошло, bash-скрипт запущен из папки проекта; изменённый командой сервер при следующем запуске не стартовал.

## Файл настроек, сделанный вручную (круг 12t)

- `.codex/config.toml` проекта, который сделал пользователь (не miksy, не в git), — не конфликт: серверы miksy
  дописываются таблицами блоком, правила — ключом `developer_instructions` перед первой таблицей, если его там нет
  (свой у пользователя остаётся, справка: `--take developer_instructions`). Остальное в файле не меняется. Доверие
  Codex этому файлу — по-прежнему решение пользователя (файл не от miksy), но записи miksy в нём в отпечаток не входят.
- Запись в общей форме для сравнения — `entryDef` (тот же разбор, что у командного файла 12s).
- Вживую (0.164.0 Windows, CODEX_HOME песочницы, `codex debug prompt-input` после `miksy trust --confirm`): правило из
  слоя, дописанное в ручной файл, — в контексте Codex; свои таблица и комментарий пользователя — на месте.

## HTTP-серверы команды со ссылками (круг 12v)

- Переменных в url Codex не раскрывает: HTTP команды с переменной только в адресе (обычно вход через браузер) Codex не
  получает — справка. С токеном в заголовке (`Bearer ${TOKEN}`) — мостом miksy: `miksy mcp codex <место> <сервер>`,
  `env_vars` — имена переменных ссылок (Codex очищает окружение сервера). Вживую (0.164 Windows, 0.163 macOS,
  песочница, app-server `mcpServerStatus/list`, локальная заглушка с проверкой заголовка): connected, инструмент есть,
  токена в конфигах нет.

## Меньше процессов рядом с сервером (круг 12x)

- `miksy mcp` в `.codex/config.toml` проекта не ждёт сервер: macOS и Linux — `execve` обёртки (между Codex и сервером
  нет процессов miksy), Windows — шим `miksy.cmd` выполняет обёртку сам (`cmd.exe` → сервер). Файл проекта прежний.
- HTTP команды с токеном — родной формой: `Authorization: Bearer ${X}` → `bearer_token_env_var = "X"`, заголовок
  целиком из переменной → `env_http_headers`, без ссылок → `http_headers`; `${X:-…}` или текст вокруг ссылки
  (`Token ${X}`) — по-прежнему мост. Переменную Codex берёт из своего окружения.
- Вживую (Windows, 0.164, песочница, `test/live/procs12x.ts`): сервер слоя с секретом и сервер команды — родитель
  `cmd.exe`, дед `codex.exe` (до 12x — `cmd ← bun ← cmd` и `bun ← cmd`); два HTTP команды с токеном — до заглушки с
  верным заголовком, мостов 0 (до 12x — 2). macOS (песочница): родитель сервера слоя и сервера команды — сам `codex`
  (до 12x — Bun miksy), мостов 0 (до 12x — 2). Без переменной токена до сервера ничего не доходит, остальные серверы
  работают.
