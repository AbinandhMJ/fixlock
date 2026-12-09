---
title: Configuration
---

# Configuration reference

All settings live in `.fixlock/config.json`. `init` writes it; you can edit it by hand. Locks live in `.fixlock/registry.json`. Don't edit that by hand; use the commands.

```json
{
  "project": "Fluxo ERP",
  "team": [
    { "name": "Abi", "github": "abinandhmj", "emails": ["abi@fluxo.dev"], "role": "lead" },
    { "name": "Ravi", "github": "ravik", "emails": ["ravi@fluxo.dev"], "role": "developer" }
  ],
  "policies": {
    "bug":     { "onEdit": "ask",  "approval": "owner" },
    "feature": { "onEdit": "warn", "approval": "owner-or-lead" }
  },
  "aiTools": ["claude-code", "codex", "cursor"],
  "stableCode": { "enabled": true, "onEdit": "ask", "olderThanDays": 7, "minLines": 3 },
  "autoLock": { "enabled": true, "lockFeatures": true, "maxLines": 40 },
  "tracker": { "type": "linear", "onFix": "Done", "onRegression": "In Progress" },
  "protectedPaths": [],
  "changelog": true,
  "ignoreTrivialLines": true,
  "matching": { "mode": "structural", "renames": "warn", "moves": "review" }
}
```

## `team`

| Field | Meaning |
|---|---|
| `name` | Display name |
| `github` | GitHub username, used for PR approvals and CODEOWNERS |
| `emails` | Git commit emails, used to recognise who is editing or committing |
| `role` | `lead`, `developer` or `reviewer` |

Team members can also have a `gitlab` username, a `bitbucket` nickname and a `slack` member ID (`fixlock team add --gitlab … --bitbucket … --slack …`), used for [GitLab](gitlab.md) and [Bitbucket](bitbucket.md) approvals and [Slack mentions](alerts.md).

## `policies.bug` / `policies.feature`

| Field | Values |
|---|---|
| `onEdit` | `warn`, `ask`, `block` (what happens before an AI edit) |
| `approval` | `owner`, `lead`, `owner-or-lead`, `none` (who must approve the PR) |

## `aiTools`

Tool ids to write rules files for: `claude-code`, `codex`, `cursor`, `copilot`, `windsurf`, `gemini`, `cline`, `roo`, `continue`, `aider`, `amazonq`, `junie`. Manage with `npx fixlock tools add|remove`.

## `aiContext`

What the rules files hold. Assistants load them at the start of every session, so they cost tokens every time ([Token usage](token-usage.md)).

| Value | Meaning |
|---|---|
| `"compact"` (default) | The rules and an index of locked files (up to 40, then a count). An assistant gets a lock's details when it's about to touch it: from the hook, `fixlock_check_edit` or `fixlock why`. |
| `"full"` | Every lock, with its reason and the lines it must keep, as before 0.13. The rules grow with every lock. |

## `stableCode` (working-code guard)

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Turn the guard on or off |
| `onEdit` | `ask` | `warn`, `ask` or `block` for AI edits that rewrite working code |
| `olderThanDays` | `7` | Your own committed code counts as "working" after this many days |
| `minLines` | `3` | Ignore edits that rewrite fewer lines than this |

## `autoLock`

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Lock lines from fix/feature commits |
| `lockFeatures` | `true` | Also lock `feat:` commits |
| `maxLines` | `40` | Skip blocks bigger than this |
| `bugPattern` | conventional `fix:`/`bugfix:`/`hotfix:` + words fix/fixed/bug/hotfix/issue | Regex for bug-fix commit messages |
| `featurePattern` | `^feat(\(.+\))?!?:` | Regex for feature commit messages |
| `ignore` | lock files, `.md`, `.json`, images, `.fixlock/` | Files never auto-locked |

## `launcher`

How hooks, MCP configs and AI rules start fixlock. Unset (the default): the project's installed npm package, or `npx -y @abinandhmj/fixlock@<version>`. `"fixlock"`: the native `fixlock` command (installed with `pipx install fixlock`, `uv tool install fixlock` or `pip install fixlock`). `fixlock init` sets it when you run it from the native command. Every developer then needs `fixlock` on their PATH. Set `FIXLOCK_LAUNCHER` to override it on one machine.

## `matching`

How locks are compared with the current code.

| Field | Default | Meaning |
|---|---|---|
| `mode` | `structural` | `structural` compares tokens, so formatting, comments, quote style, semicolons, trailing commas and line wrapping are ignored. Used for JS/TS, Python, Java, Go, C#, Kotlin, Rust, C/C++, Swift, PHP, Ruby and similar; other files fall back to text. `text` compares lines of text (whitespace-insensitive), as before v0.6. |
| `renames` | `warn` | What a consistent rename of variables inside a lock means: `allow` (ignore it), `warn` (report, don't block), `ask` / `block` (treat it like a change: the AI asks first and the PR needs approval). Renaming a field or object key is always a change. |
| `moves` | `review` | What it means when a locked fix leaves its file and turns up, unchanged, in another file the same PR adds or edits (a refactor that splits a module). The check reports it as a move, with where the code went, instead of a removal. `review`: the owner still approves, because moved code may no longer run. `warn`: report it, don't block. A fix that is moved *and* edited is a change either way. |

## `tests`

[Test-linked locks](tests-and-lifecycle.md).

| Field | Default | Meaning |
|---|---|---|
| `run` | `false` | Run each changed lock's test in `fixlock check` (same as `--run-tests`) |
| `satisfies` | `true` | A passing test the change didn't edit counts as approval |
| `timeout` | `600` | Seconds per test file |
| `commands` | `{}` | Command per file extension, or `"*"`; `{files}`, `{dir}`, `{class}` are filled in. Without one, fixlock picks pytest, vitest/jest/mocha/node --test, go test, Gradle/Maven, phpunit, rspec or cargo test |

## `lifecycle`

| Field | Default | Meaning |
|---|---|---|
| `reviewAfterDays` | `null` | `fixlock review` lists locks not reviewed for this many days |

## `rules`

[Rules for AI agents](rules.md): `[{ name, paths, ai, agents, approval, approvers, aiOnly, reason }]`.

## `alerts`

[Slack and Teams alerts](alerts.md): `enabled` (`false`; or `check --alert`), `on` (default `blocked`, `approved`, `test-failed`, `ai-broken`, `merged-blocked`). Webhook URLs come from `FIXLOCK_SLACK_WEBHOOK`, `FIXLOCK_TEAMS_WEBHOOK`, `FIXLOCK_ALERT_WEBHOOK`.

## `judge`

[AI review of changed locks](ai-judgment.md): `enabled` (`false`), `provider` (`anthropic` | `openai` | `command`), `model`, `url`, `command`, `timeout` (`60`), `maxLines` (`400`). Advice only: it never approves or blocks.

## `tracker`

See [Issue trackers](trackers.md). Tokens are never stored here.

## `dependencies`

A locked fix often relies on a helper: `if (!isValidAmount(x)) throw …`. A PR that rewrites `isValidAmount()` in another file leaves the locked lines alone and can still undo the fix. fixlock finds the functions and methods a change rewrites or deletes, and the locks that call them: in the lock's own file, in a file it imports, or (Go) in the same package. Reformatting or comments don't count as a rewrite.

| Value | Meaning |
|---|---|
| `"warn"` (default) | Report it on the lock (*Depends on changed code*), don't block. |
| `"review"` | The lock's owner approves, as for a change to the lock itself. |
| `"off"` | Don't look. |

With a [linked test](tests-and-lifecycle.md), the test decides: if it passes, the lock shows *Test passes*. Replayed over the last 150 commits of the 11 benchmark repositories, with their past fixes locked, 128 of 1,650 commits (7.8%) got a dependency warning ([`bench/deps-noise.js`](https://github.com/AbinandhMJ/fixlock/blob/main/bench/deps-noise.js)).

## `override` (emergency override)

Off unless you turn it on. For the night a fix has to ship and nobody who can approve the lock is reachable.

```json
"override": { "enabled": true, "label": "fixlock-override", "who": "team" }
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Turn the override on. Like every setting, it's read from the base branch, so a PR can't turn it on for itself. |
| `label` | `fixlock-override` | The PR label that asks for it. For the GitHub App to re-check when it's added, keep "fixlock" in the name. |
| `who` | `team` | Who may use it: `team` (any PR author on the fixlock team) or `leads`. |

The PR needs the label **and** a line `fixlock-override: <why this can't wait>` in its description. Locked changes that still need approval then pass as **Overridden**. The PR comment and the check start with an *emergency override used* banner saying who, why and which locks, and alerts go out (`overridden`). That comment is the audit record. Owners review the change after the merge and restore or relock each fix. Changes to the locks themselves, to fixlock's settings and rules, and to the CI workflow can't be overridden.

With the GitHub Action, add `labeled`, `unlabeled` and `edited` to the workflow's `pull_request` types so adding the label re-runs the check:

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled, edited]
```

## `onError`

What happens when the check itself can't run (a broken lock in the registry, an unreadable file): `"block"` (default for the CLI and the Action: the check fails) or `"allow"` (the check passes with a warning). The GitHub App's default is a neutral check, which doesn't block a merge; `"block"` makes it fail. Read from the base branch, so a PR can't set it and then break the check on purpose.

A base branch that isn't in the checkout always stops the check: without it, fixlock would compare the PR with its own locks. In GitHub Actions, check out with `fetch-depth: 0`.

## Other

| Field | Meaning |
|---|---|
| `protectedPaths` | Path prefixes, e.g. `["src/app/core/"]`; any change there is reported (warning only) |
| `changelog` | `false` to stop updating `CHANGELOG.md` |
| `ignoreTrivialLines` | Ignore blank and brace-only lines |

## Environment variables

| Variable | Used for |
|---|---|
| `GITHUB_TOKEN` / `GH_TOKEN` | Reading PR approvals in CI |
| `LINEAR_API_KEY`, `CLICKUP_TOKEN`, `NOTION_TOKEN` | Tracker sync |
| `FIXLOCK_WEBHOOK_URL`, `FIXLOCK_WEBHOOK_SECRET` | Webhook tracker |
| `FIXLOCK_BASE` | Default `--base` for `check` |
| `FIXLOCK_USER` | Override who you are (email or GitHub username) |
| `NO_COLOR` | Plain output |
