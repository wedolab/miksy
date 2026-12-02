# Установка: подробно

Как поставить агентов, что спрашивает мастер установки и как пройти установку командами по шагам — если мастер не
подходит (нестандартная машина, хочется сделать всё по отдельности). Обычная установка — в README.

← [README](../README.md)

Слова: **workspace** — папка с вашими проектами (например, `~/Projects`); **конфигурация** — ваш каталог настроек
`miksy-config`, в нём слои (папки с правилами, MCP-серверами и skills) и `local/` — то, что только для этой машины.
Подробнее — «[Как устроен miksy](../README.md#как-устроен-miksy)».

## Вопросы мастера по порядку

Мастер — `miksy setup`, его запускает установщик. Любой вопрос, кроме первого, можно пропустить; повторный
`miksy setup` продолжит с несделанного. Вопросы 7, 8 и 10 только ждут Enter. Где вопрос только создаёт своё (2, 3,
5), Enter значит «да» (`[Y/n]`); где что-то меняется у агентов (4, 6, 9 и «сделать конфигурацию git-репо» в 1) —
«нет» (`[y/N]`).

1. **Конфигурация** — цифрой (Enter — отмена). «1» — своя из git: дайте адрес, мастер скачает её рядом с движком.
   «2» — новая из примера, затем «Сделать конфигурацию git-репо…» — ответьте «y»: без git её не перенести на другую
   машину (удалённый репо заведите сами — мастер подскажет). В примере: общие правила для агентов и MCP-сервер context7
   (документация библиотек); skill `miksy`, который объясняет агентам, как менять конфигурацию, встроен в miksy и
   обновляется вместе с ним («[Skill miksy](layers.md#skill-miksy)»).
2. **Workspace и агенты** — папка с проектами (Enter — предложенная; путь можно вставить в кавычках, как копирует
   Проводник), по желанию — ещё папки («[Несколько корней workspace](roots.md#несколько-корней-workspace)»). Агентов
   мастер не ставит, только говорит, каких нет. При повторном запуске «Добавить … новых агентов» называет и тех, кого
   вы убрали из `agents` сами, — тогда «n». Подключить агента позже — `miksy agent add <имя>`.
3. **Копия настроек агентов** — один раз, до первой записи: в `local/backups/before-miksy-<метка>/`. Вернуть её —
   `miksy restore` после `miksy clean` («[Как удалить](uninstall.md#3-вернуть-копию-до-miksy)»).
4. **Программы для MCP-серверов** (`npx`, `uvx`, `docker`…) — покажет команду и выполнит после «y».
5. **Команда `miksy`** — `~/.bun/bin/miksy` (на Windows — `miksy.cmd` там же для cmd и PowerShell и `miksy` для Git
   Bash); если надо, добавит каталог в PATH:
   строкой в `~/.zshrc` (zsh), `~/.bash_profile` (bash на macOS) или `~/.bashrc` (bash на Linux), на Windows — в
   PATH пользователя. Действует в новых окнах терминала.
6. **Ручные настройки агентов** — MCP-серверы и skills, которые вы добавляли агентам сами (глобально, в проектах и в
   домашних папках skills агентов). Мастер покажет их одним списком и спросит один раз: «Сделать общими для всех
   агентов?» **Enter — да, все**: каждое ляжет в конфигурацию на уровень, где найдено (глобальное — для всех папок,
   из проекта — только для этого проекта), и его получат все агенты. Токены уйдут в `local/secrets.env`, в
   конфигурации останется ссылка. «2» — выбрать по одному (там же «оставить у агента — больше не спрашивать»), «0» —
   оставить всё у агентов (спросит при следующем setup). Если у агентов одно имя, но разные определения, мастер
   спросит, чьё взять. Skill, в папке которого лежат ключи (`.env` и т. п.), он не переносит — покажет команду.
   Поднять перенесённое выше (на всю организацию, на все проекты) — потом, `miksy move <имя> --to <уровень>`.
   Исходные записи агентов при записи (шаг 9) miksy заменит своими. Покажет, где первая запись столкнётся с вашими
   файлами. Свои правила мастер не переносит — «Свои правила» в [README, «Установка»](../README.md#установка); лучше
   до вопроса 9. Папки вне workspace miksy не смотрит: сначала `miksy root add <папка>`.
7. **Секреты** — каких токенов не хватает и куда вписать (`local/secrets.env` в конфигурации; путь мастер печатает).
   Заполните файл и нажмите Enter или «s» — позже (сервер без секрета `sync` пропустит с сообщением). Значения мастер
   не спрашивает и не показывает. Стартовой конфигурации секреты не нужны (context7 работает без токена).
8. **План** — что будет создано и обновлено (`v` — полный план).
9. **Запись** — «Записать настройки агентам сейчас? [y/N]»: для записи «y». О доверии проектам с хуками или своими
   MCP-серверами спросит по каждому («[Доверие проектам](trust.md)»).
10. **Проверка** — итог `miksy doctor` и вопрос, который задать агенту после перезапуска (пример —
   [README, «Установка»](../README.md#установка)); со своей конфигурацией спросите о своём правиле и своём сервере.

## Без вопросов: скрипты, CI, агенты

`miksy setup --yes` — только безопасные шаги, кроме копии настроек агентов и PATH: конфигурация из примера, `local/`,
`local/machine.yaml`, команда `miksy`; чего не хватает (программы, секреты, каталог в PATH) — напишет. `--yes
--backup` — ещё и копия настроек агентов. `setup --force` спрашивает workspace и агентов заново (прежние ответы — по
умолчанию).

## Установка агентов

miksy агентов не ставит. Команды — из официальной документации (проверено 2026-10-28); где способов два, первый —
официальный установщик.

| Агент | Windows | macOS | Linux | Вход после установки |
|---|---|---|---|---|
| [Claude Code](https://code.claude.com/docs/en/setup) | `irm https://claude.ai/install.ps1 \| iex` или `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` или `brew install --cask claude-code` | `curl -fsSL https://claude.ai/install.sh \| bash` | запустите `claude` и войдите в браузере |
| [Codex](https://github.com/openai/codex) | `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 \| iex"` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` или `brew install --cask codex` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` или `npm install -g @openai/codex` | `codex login` (или `codex` → Sign in with ChatGPT) |
| [opencode](https://opencode.ai/v2/docs/) (v2) | файл с [opencode.ai/download](https://opencode.ai/download) | `curl -fsSL https://opencode.ai/v2/install \| bash` или `brew install opencode` | `curl -fsSL https://opencode.ai/v2/install \| bash` или `npm install -g @opencode/cli` | `opencode auth login` (или `/connect` в opencode) |
| [Antigravity](https://antigravity.google/docs/getting-started) (CLI `agy`) | `irm https://antigravity.google/cli/install.ps1 \| iex` | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | запустите `agy` — вход в Google в браузере |

IDE Antigravity — [antigravity.google/download](https://antigravity.google/download). Поставили агента после
miksy — запустите `miksy setup` ещё раз в терминале: он спросит, подключить ли агента.

Antigravity в редакторе Zed — своей записью `agy acp`, не расширением из каталога Zed: [antigravity.md](antigravity.md).

### Добавить или убрать агента

Поставили нового агента — `miksy agent add <имя>` (например, `miksy agent add codex`): miksy допишет его в `agents` в
`local/machine.yaml` и спросит, записать ли ему настройки сейчас — в домашнюю папку и во все проекты. `--dry-run` —
только показать план, `--yes` — без вопроса. Кто подключён и кто найден на машине, но не подключён, — `miksy agent`.
То же умеет мастер: `miksy setup` и `miksy update` в терминале спрашивают «Найден агент codex. Подключить?».

Перестали пользоваться агентом — `miksy agent remove <имя>`: покажет, что уберёт, спросит, уберёт всё, что miksy
записал этому агенту, и только потом уберёт его из `agents`. Если что-то не убралось (файл правили вручную, ошибка),
агент остаётся подключённым — строка в конце скажет, что сделать; `--force` уберёт и правленные вручную файлы (копия
сохранится). Сам miksy агента в `agents` не вернёт: на вопрос мастера «Найден агент … Подключить?» отвечайте «n».
Убрали строку из `agents` руками, без `agent remove`, — `miksy doctor` перечислит, что осталось («Учёт агентов,
которых нет в agents»), и даст команды, которые это уберут (или выполните `miksy agent remove <имя>`).

## Установка вручную

Те же шаги, что у мастера, но командами. Ставили мастером — раздел не нужен.

**1. Поставьте git, Bun (1.4.3 или новее) и агентов** ([выше](#установка-агентов)).

| ОС | Bun | Или менеджером пакетов |
|---|---|---|
| Windows | `powershell -c "irm bun.sh/install.ps1 \| iex"` | `scoop install bun` |
| macOS | `curl -fsSL https://bun.sh/install \| bash` | `brew install oven-sh/bun/bun` |
| Linux | `curl -fsSL https://bun.sh/install \| bash` | — |

Откройте новое окно терминала, чтобы команда `bun` нашлась.

**2. Скачайте miksy** в папку с проектами:

```
mkdir -p ~/Projects && cd ~/Projects                                     # macOS, Linux
mkdir -Force $HOME/Projects; Set-Location $HOME/Projects                 # Windows (PowerShell)
git clone -b stable https://github.com/wedolab/miksy.git miksy
```

Нужна конфигурация с другой вашей машины — скачайте её рядом: `git clone <адрес вашего репо конфигурации>
miksy-config`, а папки разложите так же, как там («[Вторая машина](../README.md#вторая-машина)»). Новая — пропустите,
`setup` создаст её из примера.

**3. Сохраните нынешние настройки агентов** — чтобы вернуть всё как было даже без miksy:

```
tar czf ~/agents-before-miksy.tgz -C ~ \
  .claude.json .claude/CLAUDE.md .claude/settings.json .claude/skills \
  .codex/config.toml .codex/AGENTS.md .codex/AGENTS.override.md .agents/skills \
  .config/opencode .gemini/GEMINI.md .gemini/config \
  .gemini/antigravity-ide/mcp_config.json .gemini/antigravity-cli/mcp_config.json
```

Windows (PowerShell; `tar` есть в Windows 10 и новее):

```
tar czf "$HOME/agents-before-miksy.tgz" -C $HOME .claude.json .claude/CLAUDE.md .claude/settings.json .claude/skills .codex/config.toml .codex/AGENTS.md .codex/AGENTS.override.md .agents/skills .config/opencode .gemini/GEMINI.md .gemini/config .gemini/antigravity-ide/mcp_config.json .gemini/antigravity-cli/mcp_config.json
```

Каких-то файлов нет — tar об этом напишет, но архив создаст.

**4. Настройте машину без вопросов:**

```
cd ~/Projects/miksy
bun src/cli.ts setup --yes
```

Появятся конфигурация из примера (если её нет; по умолчанию — `miksy-config` рядом с движком), `local/machine.yaml`
(workspace — папка движка или выше: `~/Projects/miksy` → `~/Projects`; агенты — те, что нашлись) и команда `miksy`.
Workspace, агентов и пути к программам можно поправить в `local/machine.yaml`; секреты — в `local/secrets.env`
(переносите их через менеджер паролей, не через git или чат). Команда `miksy` не находится — добавьте `~/.bun/bin` в
PATH (Windows: Пуск → «Изменение переменных среды текущего пользователя» → Path → «Создать» →
`%USERPROFILE%\.bun\bin`) и откройте новое окно терминала.

**5. Посмотрите, что у агентов настроено руками:** `miksy doctor`.

- «Добавлено агентами в обход слоёв» — MCP-серверы и skills, добавленные вами. Сделать общими всё сразу:
  `miksy adopt --all` (сначала список — `miksy adopt --all --dry-run`; туда же входят домашние skills агентов).
  Только нужные — `miksy adopt --global <имя> --to global` (из проекта — `miksy adopt <проект> <имя> --to …`).
  Ключи и пароли из папок skills (`.env` и т. п.) в конфигурацию не переносятся: она уходит в git. Остальное miksy
  не удалит.
- «Конфликты первого sync» — ваши файлы там, куда miksy хочет писать (например, свой skill с тем же именем).
  Перенесите нужное из них в конфигурацию.

Что получит агент — `miksy explain --global` и `miksy explain ~/Projects/Acme/app`.

**6. Проверьте план, ничего не записывая:**

```
miksy sync --global --dry-run
miksy sync --all --dry-run
```

Сами файлы — `miksy sync --global --out ~/miksy-preview`: miksy сложит их в отдельную папку и покажет разницу с
нынешними настройками (секреты скрыты; папка — новая, пустая или созданная прежним `--out`). Повторяйте шаги 5–6, пока план не устроит.

**7. Запишите настройки:**

```
miksy sync --global
miksy sync --all
```

Первая — домашние настройки агентов (действуют во всех каталогах), вторая — настройки каждого проекта. Проектов
много — сначала покажет список и спросит подтверждение. В конце может спросить о доверии проектам, где команда
настроила хуки или свои MCP-серверы («[Доверие проектам](trust.md)»). Остались конфликты «файл существует и создан не
miksy», а нужное из файлов уже в конфигурации — повторите с `--force`: miksy заменит файл, оригинал сохранит.

**8. Проверьте:** `miksy doctor` пишет «Всё синхронизировано»; перезапустите сессии агентов; откройте проект и
спросите агента: «Процитируй первую строку раздела „## MCP“ в твоих инструкциях и вызови context7 для „bun“» (раздел —
из стартовой конфигурации, `layers/tree/instructions/`). Ответ «MCP-серверы подключает miksy по слоям…» и найденная
библиотека — всё работает.

**9. Вернуть всё как было** — «[Как удалить miksy](uninstall.md)», затем копия из шага 3:
`tar xzf ~/agents-before-miksy.tgz -C ~ --exclude=.claude.json` (Windows:
`tar xzf "$HOME/agents-before-miksy.tgz" -C $HOME --exclude=.claude.json`). `~/.claude.json` не возвращайте —
почему, сказано в «Как удалить miksy».

## Переименовать папку, сменив только регистр

macOS и Windows не различают регистр в именах: `miksy` и `Miksy` — одна папка, и `mv miksy Miksy/miksy` переносит
папку «в саму себя». Пригодится, когда раскладываете папки на второй машине так же, как на первой
(«[Вторая машина](../README.md#вторая-машина)»). Меняйте регистр через временное имя:

```
mv miksy miksy.tmp && mkdir Miksy && mv miksy.tmp Miksy/miksy                    # macOS, Linux
Rename-Item miksy miksy.tmp; mkdir Miksy; Move-Item miksy.tmp Miksy\miksy        # Windows (PowerShell)
```

Перенесли движок или конфигурацию — запустите `miksy setup` снова, затем `miksy doctor`.
