# Antigravity — возможности и каналы

Идентификатор в miksy — `antigravity` (прежнее `gemini` — синоним во всех входных данных). Каталог
настроек самого агента — `~/.gemini`.

Antigravity — агент Google в двух режимах: CLI `agy` и графический клиент (Antigravity IDE —
форк VS Code, и Antigravity 2.0). Оба читают общие правила и skills из `~/.gemini/`, а
настройки MCP и состояние хранят раздельно. Адаптер `antigravity` пишет в оба режима.

Проверено на версиях:

- `agy` 1.3.3, 1.4.2, 1.4.3–1.4.7 — Windows 11; `agy` 1.4.0, 1.4.2, 1.4.7 — macOS 26.6;
  `agy` 1.4.12 — Linux (Ubuntu 24.04; процессор без AES-NI/AVX — через обёртку qemu, не miksy);
- `agy` 1.5.9 — Windows 11 и Linux, в том числе `agy acp` в Zed 1.28.1 (Windows) и тем же ACP-клиентом (Linux);
- Antigravity IDE и Antigravity 2.0 — Windows; IDE 2.6.0 — Windows (2026-11-14);
- ACP-адаптер `antigravity-acp` 1.4.5 и 1.5.0 из реестра Zed — настройки miksy не получает (ниже).

Источники: документация `https://antigravity.google/docs` (customizations, rules, skills,
MCP, plugins), встроенные руководства CLI
`~/.gemini/antigravity-cli/builtin/skills/agy-customizations/`, разбор бинарника `agy.exe` и
бандла `jetskiAgent/main.js` IDE, живые проверки (см. «История проверок»).

## Возможности и как их использует miksy

«Вживую» — запуск агента в изолированном HOME (модельные пункты — `agy -p`); «документация»
и «разбор» — без запуска.

| Возможность | Механизм агента (файл/ключ) | Как использует miksy | Проверено |
|---|---|---|---|
| Глобальные правила | `~/.gemini/GEMINI.md` — always-on, общий для CLI и IDE (`globalMemoriesPathSegments` в IDE) | Управляемый блок `<!-- miksy:begin … -->`; текст до и после блока (в том числе память агента) сохраняется | Вживую: agy 1.4.2 Windows — маркеры до/внутри/после блока, «запомни» дописывает в конец файла, блок цел |
| Правила проекта | `AGENTS.md`, `GEMINI.md` в корне; `rules/` плагина | Own-файл `.agents/plugins/miksy/rules/AGENTS.md`; командный `AGENTS.md` не трогается, агент читает оба | Вживую: agy 1.3.3 и 1.4.2 Windows; агент соблюдает правила обоих файлов; `agy -p` 1.4.7 Windows и 1.4.12 Linux — правило «## MCP» в контексте |
| Подсказка о MCP | Инструменты MCP — не отдельные, а через общий `call_mcp_tool`; сервер плагина — `<плагин>_<имя>` | У цели с MCP в конце `rules/AGENTS.md` — раздел «MCP-серверы проекта (Antigravity)»: «вызываются через `call_mcp_tool`, имя сервера — `miksy_<имя>`» со списком; MCP без правил — файл правил с одной подсказкой | Причина — вживую: интерактивный agy 1.4.7 Windows (Gemini 3.8 Flash) без подсказки отвечал «инструмент не подключён», с подсказкой вызвал `miksy_context7` |
| Плагин проекта | `.agents/plugins/<имя>/` с `plugin.json`; обнаруживается автоматически, включён по умолчанию | Свой плагин `.agents/plugins/miksy/` (`plugin.json` = `{"name":"miksy"}`), создаётся, если есть правила, skills или MCP | Вживую: agy (Windows), IDE и 2.0 (Windows); macOS — в изолированном HOME без входа плагин не загружается |
| Skills глобально | `~/.gemini/config/skills/<имя>/SKILL.md` (единственный рабочий путь) | Own-файлы там же | Вживую: agy 1.4.2 Windows |
| Skills проекта | `.agents/skills/<имя>/` (командные; первый уровень, skill — по папке при любом `name`, и с пробелами: agy 1.5.20 Mac, ACP, круг 12r), `skills/` плагина | Own-файлы `.agents/plugins/miksy/skills/<имя>/`; копии нет, если skill от miksy уже лежит в `.agents/skills` (12r); агент активирует skill по запросу | Вживую: agy 1.3.3 Windows |
| Импорт командных skills | Агент видит только `.agents/skills` | Skills команды из других каталогов (`.claude/skills` и т. п.) копируются в `skills/` плагина (`import_skills`) | По коду; читатель `.agents/skills` — вживую |
| MCP глобально, CLI | `~/.gemini/config/mcp_config.json` → `mcpServers` (сюда пишет `agy mcp add`); также `~/.gemini/antigravity-cli/mcp_config.json` | Merge по именам в `~/.gemini/config/mcp_config.json` | Вживую: agy 1.4.2 Windows, macOS |
| MCP глобально, IDE и 2.0 | `~/.gemini/config/mcp_config.json` (тот же файл, что у CLI); `~/.gemini/antigravity-ide/mcp_config.json` не читает | Отдельно не пишется (круг 11z); записанное туда раньше снимается по учёту: свои серверы уходят, файл, созданный miksy, удаляется | IDE 2.6.0 вживую (2026-11-14); IDE 2.7.0 и 2.0 — разбор бандла (2026-11-27) |
| MCP проекта | `mcp_config.json` плагина; также `.agents/mcp_config.json` | Own-файл `.agents/plugins/miksy/mcp_config.json` | Вживую: agy (Windows), IDE и 2.0 (Windows), вызов инструмента моделью |
| Формат сервера | stdio: `command`, `args`, `env`; HTTP (Streamable): `url`, `headers`; `disabled` | Пишет эти поля; `agents.antigravity` слоя может дополнить или выключить (`skip`) | Вживую: `agy mcp list` |
| stdio с секретом | Подстановок в `env`/`headers` нет (`${V}`, `$V`, `%V%`, `{env:V}`, `{file:…}` — литерал); у плагинов agy 1.5.9 — только `${PLUGIN_ROOT}`/`${PLUGIN_DATA}` в `args`, `env`, `cwd` (не в `command`) | глобально — `command` — обёртка `local/run/antigravity/<цель>/<сервер>-stdio-<хеш>.cmd\|.sh`, `args: []`; в плагине проекта — `miksy mcp` (ниже) | Вживую: agy 1.4.3–1.4.7 Windows, 1.4.2 macOS; IDE Windows |
| HTTP с секретом | То же | Мост: `command` — обёртка `<сервер>-bridge-<хеш>.cmd\|.sh` (stdio-сервер, пересылающий на HTTP) | Вживую: agy 1.4.3–1.4.7 Windows, 1.4.2 и 1.4.7 macOS (`tools/list`); вызов инструмента — Windows; IDE Windows |
| Каталоги-группы | Без git `AGENTS.md` и плагин читаются только из каталога сессии, вниз не наследуются | Группа получает свой плагин с полным набором слоёв до своего уровня, разности нет | Чтение — вживую agy 1.4.2 Windows; поведение группы заново не проверялось |
| Реестр проектов | `~/.gemini/projects.json` | Источник `knownDirs` для `sync --all` | По коду |

`GEMINI_CLI_HOME` Antigravity не читает (круг 12m): строки нет в agy 1.5.9 (Windows), agy 1.5.14 (macOS) и в Antigravity IDE
(Windows, macOS); agy 1.5.14 с ней берёт MCP из `~/.gemini/config/mcp_config.json`. Папка настроек — всегда `~/.gemini`.

## Куда пишет адаптер

| Что | Глобально (`~`) | Проект (не коммитится) |
|---|---|---|
| Манифест плагина | — | `.agents/plugins/miksy/plugin.json` (own) |
| Правила | блок в `~/.gemini/GEMINI.md` | `.agents/plugins/miksy/rules/AGENTS.md` (own) |
| Skills | `~/.gemini/config/skills/<имя>/` (own) | `.agents/plugins/miksy/skills/<имя>/` (own) |
| MCP | `~/.gemini/config/mcp_config.json` (merge `mcpServers`) | `.agents/plugins/miksy/mcp_config.json` (own) |
| Обёртки секретов | `local/run/antigravity/global/` | `local/run/antigravity/<проект>-<хеш>/` |

До 0.2.0 обёртки лежали в `local/run/gemini/`, а учёт вёлся под `gemini|…`: учёт переходит к новому
имени при загрузке, первый `sync` после обновления переписывает обёртки в новый каталог, прежние
удаляет и заменяет блок `miksy:gemini` в `.git/info/exclude` блоком `miksy:antigravity`.

- Шапка сгенерированных файлов: «Сгенерировано miksy (слои: …). Не править вручную —
  изменения вносить в конфигурацию miksy (слои).»
- Плагин скрывается от git одной строкой `/.agents/plugins/miksy/` в `.git/info/exclude`.
  Если внутри лежит чужой файл с конфликтом (например, свой `rules/AGENTS.md`) — точными
  строками файлов miksy.
- Ручная правка внутри блока `GEMINI.md` — конфликт; `--force` заменяет только блок, `clean`
  удаляет только блок.
- Файлы плагина, закоммиченные командой, и каталог `.agents/plugins`, который версионирует
  команда, — конфликт: личный файл не кладётся среди командных. Личные и импортированные skills
  в такие коллекции тоже не доставляются; метка `team` защиту не обходит.
- Глобальный `mcp_config.json` сливается только как строгий JSON: Antigravity не читает комментарии, запятую в
  конце и BOM — такой файл он не разбирает целиком (agy 1.5.9: «failed to parse JSON config», серверов нет;
  проверено вживую 2026-11-27). Пустой файл (0 байт — так его заводит Antigravity) считается `{}`. Нестрогий —
  предупреждение «уберите их», серверы miksy не записываются. Строгий JSON правится на месте — оформление файла
  сохраняется. Пользовательские поля и токены OAuth не затрагиваются.
- Пропущенный сервер (нет переменной) остаётся в `mcp_config.json` плагина как был (keep), старая
  версия сверяется по хешу. Ради keep плагин рендерится, только если его `mcp_config.json` уже в
  учёте: на первом sync пропущенный сервер пустой плагин не создаёт.
- MCP-файлы дома и проекта получают права 0600 на macOS/Linux. Запись через отслеживаемую
  командой ссылку запрещена.

## CLI и IDE

| | CLI (`agy`) | IDE и Antigravity 2.0 |
|---|---|---|
| Состояние | `~/.gemini/antigravity-cli/` (`settings.json`, `history.jsonl`, `conversations/`, `brain/`, `log/`) | `~/.gemini/antigravity-ide/` (`user_settings.pb`, `antigravity_state.pbtxt`, `conversations/`, `brain/`) |
| Глобальный MCP | `~/.gemini/config/mcp_config.json`, `~/.gemini/antigravity-cli/mcp_config.json`; `antigravity-ide/` и `~/.gemini/antigravity/` не читает | `~/.gemini/config/mcp_config.json` (IDE 2.7.0, бандл); `antigravity-ide/mcp_config.json` не читает |
| Общее | `~/.gemini/GEMINI.md`, `~/.gemini/config/skills/`, `~/.gemini/projects.json` | то же |
| MCP плагина | работает | работает; серверы — потомки `language_server_windows_x64.exe`, окон консоли нет |

IDE 2.6.0 (Windows, 2026-11-14): беседа легла в `~/.gemini/antigravity/brain/`, не в `antigravity-ide/`; сервер
только из `~/.gemini/config/mcp_config.json` IDE увидела и вызвала. IDE 2.7.0 (бандл, 2026-11-27): путь к MCP —
`userHome/.gemini/config/mcp_config.json` (просмотр, сохранение, чтение сервера); `antigravity-ide/mcp_config.json`
нет ни в IDE, ни в `agy.exe`, ни в `language_server.exe` 2.0 — miksy этот файл больше не пишет (круг 11z).

## Поведение MCP

- Серверы плагина агент видит с префиксом `<плагин>_<сервер>`: `context7` из плагина
  `miksy` — `miksy_context7`. Имена инструментов не меняются; модель вызывает их через
  `call_mcp_tool(ServerName=…, ToolName=…)`. Панель MCP в `agy` показывает `✓ miksy_context7`, но
  модель Flash без подсказки этого не сопоставляет — отсюда подсказка в правилах плагина (выше).
- Серверы стартуют асинхронно. Первый промпт сессии может уйти без секции `mcp_servers` (в логе
  `~/.gemini/antigravity-cli/log/cli-*.log` — `empty component: prompt section "mcp_servers"`);
  инструменты доступны со второго сообщения. В IDE агент иногда долго ищет способ вызова.
- `agy plugin list` показывает только плагины из `~/.gemini/config/plugins/`; для проектного
  «No imported plugins» — штатно. Проверка проектного: `agy plugin validate .agents/plugins/miksy`.
- Нет файла секрета у обёртки — сервер не стартует, сессия продолжается.
- Legacy HTTP+SSE (протокол 2024-11-05) не поддерживается — нужен Streamable HTTP endpoint
  (документация).
- Удалённый OAuth-сервер в проверке не поднялся — вероятно, нужна авторизация в Antigravity.

## Через ACP в Zed

В Zed у Antigravity два пути — с разным результатом.

### `agy acp` — своя запись в Zed (работает)

С `agy` 1.5.0 сам CLI умеет быть ACP-сервером: `agy acp` (stdio, «Antigravity ACP Server»). В Zed — своя запись
`agent_servers` (`"type": "custom"`, `command` — путь к `agy`, `args: ["acp"]`; пошагово — `docs/antigravity.md`,
«Antigravity в Zed»). Агент, инструменты, вход и настройки — от `agy`: состояние в `~/.gemini/antigravity-cli/`
(`brain/`, `log/acp-server-*.log`), вход общий с `agy`.

Проба 2026-11-14 (`agy` 1.5.9; метки во всех местах, свои stdio-MCP; Windows — Zed 1.28.1 руками владельца и
своим ACP-клиентом теми же вызовами, что у Zed; Linux — тем же клиентом):

| Место | `agy acp` | `agy -p` | IDE 2.6.0 |
|---|---|---|---|
| `~/.gemini/GEMINI.md` | да | да | да |
| `AGENTS.md`, `GEMINI.md`, `.agents/{AGENTS,GEMINI}.md`, `.agents/rules/*.md` (`always_on`) | да | да | да |
| `rules/AGENTS.md` плагина `.agents/plugins/<имя>/` | да | да | да |
| skills: `~/.gemini/config/skills/`, `.agents/skills/`, `skills/` плагина (описание) | да | да | да |
| MCP `~/.gemini/config/mcp_config.json` | да, с 1-го сообщения | да | да |
| MCP `mcp_config.json` плагина и `.agents/mcp_config.json` | да; Windows — со 2-го сообщения сессии, Linux — с 1-го | да | да |
| MCP, переданный клиентом (`mcpServers` в `session/new`) | да, инструменты «eager» (`mcp_<сервер>_<инструмент>`) | — | — |
| Вызов инструмента MCP (`call_mcp_tool`) | да, все три | — | да |

- Доверие к папке не понадобилось: проект без записи в списках доверия грузится полностью.
- Возможности (`initialize`): `loadSession`, `resume`, режимы `default`, `accept-edits`, `auto`, `plan`;
  `mcpCapabilities` пустые (HTTP-серверы от клиента — флаг `--process-per-session`, не проверялось).
- Итог: miksy доставляет всё уже сейчас, правок адаптера не нужно.

### Расширение `antigravity-acp` из реестра Zed (не работает)

«Google Antigravity» в каталоге агентов Zed — **отдельная программа** `antigravity-acp` (1.4.5 — 2026-11-02, 1.5.0 —
2026-11-10; Python в PyInstaller `agy_acp_server.exe`/`.par` и движок `localharness_external`; Zed скачивает её в
`external_agents/registry/antigravity-acp/`), а не `agy`. Свой каталог — `~/.gemini/antigravity-acp/` (способ входа,
`trusted_workspaces.json`, `conversations/`, `brain/`), вход отдельный (`oauth-personal`).

- **Правила** — не грузит никакие: ни плагин проекта, ни `AGENTS.md`/`GEMINI.md`/`.agents/rules/*.md`
  проекта (даже в доверенной папке), ни глобальные `~/.gemini/GEMINI.md`. Проверено маркерами 1.4.5: Windows и
  Linux, 2026-11-01…02; 1.5.0 — владелец 2026-11-14: агент сказал, что MCP-инструментов нет, и нарушил глобальные
  правила. В коде 1.5.0 системный промпт — только `_meta.antigravity.systemPrompt.append` от клиента; Zed его не
  передаёт.
- **MCP** — по коду 1.5.0 только глобальный `~/.gemini/config/mcp_config.json` (путь от `~`, `GEMINI_HOME` не
  учитывает) и серверы клиента; проектных `mcp_config.json` и плагинов в коде нет.
- **Skills** (по коду 1.5.0) — `.agents/skills/`, `.gemini/skills/` проекта, `~/.gemini/config/skills/`,
  `~/.gemini/antigravity-cli/skills/`; **hooks** — `config/hooks.json` и проектные (только при доверии).
- Итог: miksy писать для него некуда; поддержку не заявляем, следим за обновлениями (реестр
  `agentclientprotocol/registry`, `antigravity-acp/agent.json`) — при новой версии повторить пробу.
- Linux: на процессоре без AES-NI/AVX скачанный Zed бинарник падает (`go/sigill-fail-fast`) — лечится
  обёрткой qemu, как `agy`; к miksy не относится.

## Мост для HTTP с секретом

Antigravity не подставляет в `mcp_config.json` ничего, поэтому любой HTTP-сервер с секретом
(в заголовках или URL) идёт через мост `src/bridge.ts`. Токена нет ни в проекте, ни дома;
OAuth не нужен.

- Обёртка запускает `bun --no-env-file --config=<движок>/src/bridge.bunfig.toml
  <движок>/src/bridge.ts …` из `local/secrets`. Bun — по пути без каталога версии: обновление
  Bun обёртки не ломает. `.env` и `bunfig.toml` каталога сессии в процесс не попадают.
- Сбрасываются `HTTP(S)_PROXY`, `ALL_PROXY`, `NO_PROXY` (оба регистра),
  `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`,
  `BUN_OPTIONS`, `BUN_CONFIG_VERBOSE_FETCH`, `NODE_OPTIONS` — если не заданы в `env` сервера.
  Из `env` HTTP-сервера мосту передаются только они; другой ключ с секретом — пропуск сервера,
  без секрета — предупреждение.
- Мост читает файлы секретов сам: длинные значения (1500 байт, JWT) и значения с `"`/`\`
  доставляются и на Windows. Секрет в `env` моста (прокси) идёт через `.cmd`: на Windows — до
  1023 байт.
- Редиректы не выполняются (3xx — ошибка JSON-RPC): заголовок с секретом не уходит на адрес из
  `Location`.
- Значения секретов не попадают в stdout/stderr: маскируются как есть, в JSON- и URL-форме;
  `id`, `jsonrpc`, `method` не меняются; значение короче 4 символов — только целой строкой.
- Ответ на каждый запрос с id; 404 на запрос с сессией — один повторный `initialize` на истёкшую
  сессию и повтор запроса (неудача повторяется не чаще раза в 5 с); 202/204 на запрос, битый или
  оборванный поток — ошибка. Таймаут
  ответа — 600 с (`--timeout`). После EOF stdin — до 5 с, затем отмена и `DELETE` сессии.
- Поток сообщений сервера (GET; круг 12w): мост его открывает — уведомления и запросы сервера вне ответа на POST
  (`notifications/tools/list_changed`, sampling) доходят до агента; 405 — без потока.
- Память на мост (приватная, после 50 вызовов): Windows — 35,6 → 37,4 МБ (+ cmd.exe 3 МБ;
  пустой Bun — 29,4 МБ); macOS — 7,3 → 7,8 МБ (пустой Bun — 3,9 МБ). `bun --smol` не меняет.

## Не поддерживается

- `.gemini/skills`, `~/.gemini/skills`, `~/.agents/skills`, `antigravity-cli/skills`,
  `antigravity/skills` — агент их не читает.
- `.gemini/mcp_config.json` в проекте — не читается.
- `.agents/rules/*.md` без frontmatter — не подхватились (не разбиралось).
- Отдельного инструмента памяти (`save_memory`) нет: «запомни» — правка `GEMINI.md` моделью; в
  `-p` нужен `--dangerously-skip-permissions`.
- Открытые вопросы: hooks (`hooks.json` в плагине), политики и allowlist инструментов в
  `settings.json`.

## История проверок

- Первая проверка, `agy` 1.3.3 (Windows): плагин проекта, правила, skills, вызов Context7
  моделью из `mcp_config.json` плагина без глобальной установки. Вывод по разбору сборки IDE
  от 13.08.2026 («MCP плагина не запускается») позже не подтвердился.
- 2026-10-10: sync реального проекта — MCP из нескольких слоёв в CLI и Antigravity 2.0
  (сервер из слоя проекта виден только в нём).
- 2026-10-17…20: agy 1.4.2 Windows, 1.4.0 macOS, IDE и 2.0 Windows — пути чтения, подстановки,
  обёртки, маркеры блока; на Windows для модели нужен VPN («User location is not supported»).
- 2026-10-24: секреты без значений в конфигах — `bun test/live/r1.ts antigravity`, IDE —
  `test/live/gui-antigravity.ts prep|report`, память моста — `test/live/bridge-memory.ts`.
- Отказы моста — `bun test/live/g1.ts bridge` (agy 1.4.7, Windows и macOS, 15/15);
  длинные значения и кавычки — `bun test/live/g2.ts wrappers` (Windows).
- 2026-11-01: Linux (Ubuntu 24.04), `agy -p` 1.4.12 — правила и MCP плагина (`miksy_context7`:
  resolve-library-id, query-docs) и в git-репо, и в папке-группе; `agy plugin list`/`mcp list` проектные
  плагины не показывают ни на Windows, ни на Linux — не показатель.
- 2026-11-01…02: интерактивный agy 1.4.7 Windows — нужна подсказка `call_mcp_tool` (выше); ACP-адаптер
  1.4.5 в Zed (Windows, Linux) — настроек miksy не видит.
- 2026-11-14: `agy` 1.5.9 (Windows, Linux) — `agy acp` в Zed видит правила, skills и MCP miksy (таблица в
  «Через ACP в Zed»); `agy -p` 1.4.12 и 1.5.9 — то же; IDE 2.6.0 — то же; `antigravity-acp` 1.5.0 — по коду и
  со слов владельца настроек не видит.
- 2026-11-27 (круг 11z, Windows): agy 1.5.9 в песочнице (свой HOME, без входа, `agy mcp list`) — `mcp_config.json` с
  `//`, `/* */`, запятой в конце или BOM не читается целиком («failed to parse JSON config»); сервер только в
  `antigravity-ide/mcp_config.json` не виден. IDE 2.7.0 и Antigravity 2.0 — разбор бандла (путь MCP —
  `~/.gemini/config`; у `language_server.exe` та же ошибка разбора, библиотек JSONC нет). Подсказка
  `call_mcp_tool` в глобальном `GEMINI.md` не нужна: у глобальных серверов нет префикса `miksy_`, а
  `~/.gemini/GEMINI.md` читает и Gemini CLI.
  **Не проверено** (нужен вход в аккаунт или окно IDE): IDE 2.7.0 и 2.0 вживую — откуда грузят MCP и как разбирают
  JSONC (вывод по бандлу); нужна ли модели подсказка `call_mcp_tool` для глобальных серверов; macOS и Linux вживую
  (код общий).
- Базовая проверка адаптера — `bun test/antigravity-live.ts` (все вызовы `agy` с временным HOME).

## MCP проекта без путей машины (`miksy mcp`, круги 10u–10w)

В `.agents/plugins/miksy/mcp_config.json`: `{"command": "miksy", "args": ["mcp", "antigravity", "<место>", "<сервер>"]}`,
HTTP с секретом — `…, "--bridge"`.

- agy 1.5.9 запускает stdio без оболочки, с поиском по PATH и PATHEXT: `miksy` на Windows находит `miksy.cmd` (10t,
  опыт). `${PLUGIN_ROOT}` и `${PLUGIN_DATA}` раскрываются только в `args`, `env`, `cwd` — путь обёртки ими не
  задать, поэтому команда miksy. IDE и Antigravity 2.0 на macOS берут окружение оболочки входа (10t, код).
- Вживую с серверами проекта в 10w не проверено: без входа в аккаунт agy не открывает сессию (`agy -p` просит
  авторизацию; `agy acp` на `session/new` — «Authentication required»), а серверы плагина поднимаются только в сессии.
  На Windows agy берёт вход владельца из хранилища — там запуск в режиме сессии не делался. Форма файла и запуск через
  `miksy mcp` — те же, что у Codex и opencode (проверены вживую), плюс тесты.

## Серверы команды (круг 12s)

- Своего командного файла серверов у Antigravity нет: серверы `.mcp.json`, конфига opencode и `.codex/config.toml`
  команды он получает в плагине miksy проекта (`.agents/plugins/miksy/mcp_config.json`):
  `{ "command": "miksy", "args": ["mcp", "antigravity", "<место>", "<сервер>"] }` — подстановок у него нет, ссылки
  `${…}` раскрывает `miksy mcp`.
- Вживую не проверено: agy 1.5.9 (Windows) и 1.5.20 (macOS) в песочнице без входа плагин проекта не загружает
  (`mcp list` — «No MCP servers configured»; на macOS и с домом стенда — серверы плагина поднимаются только в сессии
  с моделью), как в 3б и 11z. Форма записи и запуск через `miksy mcp` — те же, что у Codex и opencode (проверены
  вживую), плюс тесты.

## Файл настроек, сделанный вручную (круг 12t)

- Глобальный `~/.gemini/config/mcp_config.json`: записи пользователя — как у остальных (то же — под учёт, другое —
  остаётся, повтор — `--drop`). Запись в общей форме — `entryDef` (`serverUrl` или `url`). Файлы плагина проекта —
  папка miksy, там по-прежнему «конфликт / --force».

## HTTP-серверы команды со ссылками (круг 12v)

- Подстановок у Antigravity нет: HTTP команды с переменной только в адресе — не получает (справка); с токеном в
  заголовке — мостом miksy в плагине проекта. Вживую не проверено: agy в песочнице без входа плагин не загружает.

## Меньше процессов рядом с сервером (круг 12x)

- В плагине проекта по-прежнему `miksy mcp …`: подстановок у Antigravity нет, `${PLUGIN_ROOT}` — только в `args`, `env`,
  `cwd`, поэтому точка входа — команда без путей машины. Но процесс miksy рядом с сервером не остаётся: macOS и Linux —
  `execve` обёртки, Windows — шим `miksy.cmd` выполняет обёртку сам.
- HTTP с токеном (и слоя с секретом, и команды) — только мостом: helper-а заголовков и подстановок нет.
- Вживую не проверено: agy в песочнице без входа плагин проекта не загружает; запуск — тот же, что у Codex и opencode.
