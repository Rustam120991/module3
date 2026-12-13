# Установленные skills — реестр

> Что установлено глобально для OpenCode установщиком `skills` (vercel-labs/skills, версия 1.10.1, команда `~/.local/bin/skills`), дата установки: 2026-12-13.
> Сами навыки лежат в общей библиотеке `~/.agents/skills/<имя>/SKILL.md` (OpenCode её читает); это файл — только реестр в проекте.
> Проверка списка в любой момент: `skills list -g` (глобально), `skills list` (в проекте).

## Skills из урока 3.5

| Skill | Источник | Что делает / когда звать | Где лежит | Аудит установщика |
|---|---|---|---|---|
| **validate-data** | `anthropics/knowledge-work-plugins` | Проверяет анализ перед показом: методология, ошибки в агрегациях, смещения, выводы vs цифры. Звать перед отправкой отчёта руководителю | `~/.agents/skills/validate-data/` (1 файл, без `scripts/`) | Safe, Low Risk, 0 alerts |
| **humanizer** | `blader/humanizer` | Убирает «нейросетевой» стиль из текста, не меняя смысла. Для выводов отчёта, писем, постов; вызов вручную: `@humanizer` | `~/.agents/skills/humanizer/` (15 файлов, есть `scripts/`) | MEDIUM Risk, 1 issue (Snyk WARN). Детали: https://skills.sh/blader/humanizer |
| **writing-for-agents** | `mattpocock/skills` | Как писать skills и AGENTS.md, чтобы агент их выполнял. Звать, когда пишете свой skill (урок 3.6) | `~/.agents/skills/writing-for-agents/` (3 файла) | Safe, Low Risk, 0 alerts |
| **handoff** | `mattpocock/skills` | Сжимает текущую сессию в документ для следующей сессии или другого агента. Звать, когда контекст почти полон, а задача не закончена. **Только вручную** (`disable-model-invocation: true`): `@handoff` или `/skills` | `~/.agents/skills/handoff/` (2 файла) | Safe, Low Risk, 0 alerts |
| **youtube-fetcher** | `JimmySadek/youtube-fetcher-to-markdown` (репозиторий переехал в `video-fetcher-to-markdown`) | Достаёт субтитры видео (YouTube и др.) и делает Markdown-конспект. Для разбора доклада или вебинара | `~/.agents/skills/youtube-fetcher/` (24 файла, есть `scripts/`) | **HIGH Risk, критично по Snyk (2 issues)** — перед использованием проверить: https://skills.sh/JimmySadek/video-fetcher-to-markdown/youtube-fetcher/security/snyk |
| **ponytail** | `DietrichGebert/ponytail` | Режим «ленивого сеньора»: самое простое решение, без лишнего кода. Звать, когда агент переусложняет скрипт (в репозитории ещё 6 родственных skills — установлен только сам `ponytail`) | `~/.agents/skills/ponytail/` (1 файл) | Safe, Low Risk, 0 alerts |
| **i-have-adhd** | `ayghri/i-have-adhd` | Ответы начинаются со следующего действия, шаги пронумерованы, без воды. Звать, когда тонете в длинных ответах. **Только вручную**: `@i-have-adhd` или `/skills` | `~/.agents/skills/i-have-adhd/` (3 файла) | MEDIUM Risk, 1 issue (Snyk WARN). Детали: https://skills.sh/ayghri/i-have-adhd |

Команды, которыми установлено:

```bash
skills add anthropics/knowledge-work-plugins --skill validate-data -a opencode -g -y
skills add blader/humanizer --skill humanizer -a opencode -g -y
skills add mattpocock/skills --skill writing-for-agents --skill handoff -a opencode -g -y
skills add JimmySadek/youtube-fetcher-to-markdown --skill youtube-fetcher -a opencode -g -y
skills add DietrichGebert/ponytail --skill ponytail -a opencode -g -y
skills add ayghri/i-have-adhd --skill i-have-adhd -a opencode -g -y
```

## Собственный skill проекта

| Skill | Источник | Что делает / когда звать | Где лежит | Аудит |
|---|---|---|---|---|
| **html-report** | свой, урок 3.6 | Оформляет итоги анализа в единый HTML-отчёт по шаблону `template.html` рядом с SKILL.md. Звать, когда просят «отчёт», «итоги», «оформи результат», «сделай HTML» | `.opencode/skills/html-report/` в этом проекте (`SKILL.md` + `template.html`) | свой, без аудита установщика; в шаблоне нет внешних ссылок (CSS внутренний), проверка — `grep -c "{{"` должен вернуть 0 |

## Superpowers (плагин, не skill)

Источник: `obra/superpowers`. Подключён плагином в глобальном конфиге OpenCode `~/.config/opencode/opencode.json`:

```json
"plugins": ["superpowers@git+https://github.com/obra/superpowers.git"]
```

Внутри — набор навыков-процессов: `brainstorming`, `writing-plans`, `executing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `dispatching-parallel-agents`, `subagent-driven-development`, `using-git-worktrees`, `finishing-a-development-branch`, `writing-skills`, `diagnosing-superpowers`, `using-superpowers`.

## Заметки

- После установки в уже открытой сессии OpenCode может понадобиться `/reload` или новая сессия (`/new`), чтобы навыки появились в списке.
- Skill — код с правами пользователя: у `humanizer` и `youtube-fetcher` есть папка `scripts/` — перед первым использованием открыть их глазами (урок 3.5), особенно у youtube-fetcher с HIGH Risk аудита.
- Ручные навыки (`handoff`, `i-have-adhd` — в них `disable-model-invocation: true`) агент сам не вызовет: звать через `@имя` или `/skills`.
- Обновление всех установленных: `skills update -g`; удаление одного: `skills remove <имя> -g` (проверить флаг в `skills remove --help`).
