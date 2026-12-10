<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://abinandhmj.github.io/fixlock/fixlock-logo-dark.svg">
    <img alt="fixlock" src="https://abinandhmj.github.io/fixlock/fixlock-logo.svg" height="72">
  </picture>
</p>
<p align="center"><b>fixed stays fixed.</b><br>Stop AI coding assistants (and teammates) from silently undoing bug fixes.<br><sub>A product of <a href="https://www.linkedin.com/company/algotricz"><b>Algotricz</b></a></sub></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@abinandhmj/fixlock"><img alt="npm" src="https://img.shields.io/npm/v/@abinandhmj/fixlock?color=B8F23A&labelColor=0E1116"></a>
  <a href="https://github.com/marketplace/actions/fixlock-by-algotricz"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/Marketplace-fixlock%20by%20Algotricz-B8F23A?logo=github&labelColor=0E1116"></a>
  <a href="https://github.com/AbinandhMJ/fixlock/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/AbinandhMJ/fixlock/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/AbinandhMJ/fixlock"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/AbinandhMJ/fixlock/badge"></a>
  <img alt="zero dependencies" src="https://img.shields.io/badge/dependencies-0-B8F23A?labelColor=0E1116">
  <img alt="node" src="https://img.shields.io/node/v/@abinandhmj/fixlock?labelColor=0E1116">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-B8F23A?labelColor=0E1116"></a>
  <a href="https://abinandhmj.github.io/fixlock/"><img alt="docs" src="https://img.shields.io/badge/docs-abinandhmj.github.io%2Ffixlock-B8F23A?labelColor=0E1116"></a>
</p>

<p align="center"><b>Works with</b> Claude Code · Cursor · GitHub Copilot · OpenAI Codex · OpenCode · Gemini CLI · Windsurf · Cline · Aider · any MCP client · local models (Ollama, LM Studio, llama.cpp)</p>

---

<p align="center"><img src="https://abinandhmj.github.io/fixlock/demo.svg" alt="fixlock demo: a bug fix is locked, an AI edit that would undo it is stopped, and the pull request is blocked until the owner approves" width="860"></p>

<p align="center"><b>See it yourself in 60 seconds</b> (throwaway repo, nothing to set up):<br><code>npx @abinandhmj/fixlock demo</code></p>

You fix a bug. Weeks later an AI assistant ports a feature from an old codebase, rewrites the file, and your fix is gone. Git merges it with **no conflict**, because to git it's just a normal edit.

**fixlock** lets a team **lock** the lines that hold a bug fix or a finished feature, each with an owner. Then:

| When | What happens |
|---|---|
| **Before the AI edits** | The assistant checks with fixlock (MCP server, rules file, or Claude Code hook) and is told what it would break, why the code exists and who owns it. Depending on your policy it warns, asks the developer, or doesn't touch the lines. |
| **Before a commit** | The same warning shows in the terminal (it never blocks). |
| **On the pull request** | CI fails until the lock's owner (or a lead) approves. |
| **In your tracker** | Locking a fix moves the Linear / ClickUp / Notion issue to *Done*; a PR that reverts it reopens it. |

Locks are created automatically from `fix:` / `feat:` commits, and a **working-code guard** also covers code nobody locked: an AI rewrite of committed, working code asks the developer first.

## Quick start

Pick one. Each takes about a minute and asks no questions.

**On GitHub, one click.** [Install the fixlock GitHub App](https://github.com/apps/fixlock-by-algotricz/installations/new) on your repositories. Each one gets a **Set up fixlock** pull request with your team and the past fixes worth locking already filled in. Merge it and every PR is checked.

**In your terminal, one command.** In any git repository:

```bash
npx @abinandhmj/fixlock quickstart       # no Node.js? pipx install fixlock && fixlock quickstart
```

Using pnpm, Yarn or Bun? `pnpm dlx @abinandhmj/fixlock quickstart`, `yarn dlx @abinandhmj/fixlock quickstart` or `bunx @abinandhmj/fixlock quickstart`: fixlock writes your package manager's command into the hooks it sets up (Yarn Plug'n'Play and Bun-only machines included).

It sets up the team, locks the past fixes it's surest about, connects your AI assistants (with pre-edit hooks for Claude Code, Cursor and Windsurf), installs the commit hooks and adds the PR check: a GitHub workflow, or the merge request job on [GitLab](https://abinandhmj.github.io/fixlock/gitlab). Then commit and push.

**In VS Code or Cursor.** Install the [fixlock extension](https://marketplace.visualstudio.com/items?itemName=algotricz.fixlock), open your repository and click **Set up fixlock**.

**In IntelliJ IDEA, PyCharm, WebStorm or another JetBrains IDE.** Install the [fixlock plugin](https://abinandhmj.github.io/fixlock/integrations/jetbrains) (awaiting JetBrains Marketplace approval; [install it from disk](https://abinandhmj.github.io/fixlock/integrations/jetbrains#install) meanwhile), open your repository and click **Set up fixlock**.

**On a WordPress site.** The [fixlock WordPress plugin](https://abinandhmj.github.io/fixlock/integrations/wordpress) tells you when an update undoes a fix you patched into a plugin or theme.

Want to choose every setting yourself? `npx fixlock init` asks about team, roles, policies and hooks one by one.

**Any language.** Structural matching reads [63 languages and formats](https://abinandhmj.github.io/fixlock/languages): TypeScript, Python, Java, Kotlin, Go, Rust, C#, Swift, PHP, Ruby, SQL, Terraform, YAML, Angular/Vue/Svelte templates and more. Not a JavaScript project? Use `pipx install fixlock` (or `npx @abinandhmj/fixlock init`) and the [GitHub Action or pre-commit hook](https://abinandhmj.github.io/fixlock/any-language).

Already have fixes in your history? `npx fixlock discover` finds and ranks them so you're protected from day one.

Then connect your assistant:

```bash
npx fixlock setup claude-code   # or: cursor · copilot · codex · gemini · windsurf · all
```

Using VS Code, Cursor or Windsurf? Install the **fixlock** extension ([guide](https://abinandhmj.github.io/fixlock/integrations/vscode)) to see locks in the editor, get warned as you type, and connect Copilot agent mode automatically.

**[Full docs](https://abinandhmj.github.io/fixlock/)**: [How it works](https://abinandhmj.github.io/fixlock/how-it-works) · [Getting started](https://abinandhmj.github.io/fixlock/getting-started) · [Team lead](https://abinandhmj.github.io/fixlock/team-lead-guide) · [Developer](https://abinandhmj.github.io/fixlock/developer-guide) · [AI assistants](https://abinandhmj.github.io/fixlock/integrations/) · [CI](https://abinandhmj.github.io/fixlock/ci-setup) · [Recipes](https://abinandhmj.github.io/fixlock/recipes) · [FAQ](https://abinandhmj.github.io/fixlock/faq) · [Commands](https://abinandhmj.github.io/fixlock/cli-reference)

## AI assistants

| Assistant | MCP check before edit | Rules file | Pre-edit hook | Guide |
|---|:-:|---|:-:|---|
| Claude Code | Yes: `.mcp.json` | `CLAUDE.md` | Yes | [→](https://abinandhmj.github.io/fixlock/integrations/claude-code) |
| Cursor | Yes: `.cursor/mcp.json` | `.cursor/rules/fixlock.mdc` | | [→](https://abinandhmj.github.io/fixlock/integrations/cursor) |
| GitHub Copilot | Yes: `.vscode/mcp.json` | `.github/copilot-instructions.md` | | [→](https://abinandhmj.github.io/fixlock/integrations/copilot) |
| OpenAI Codex | Yes: `~/.codex/config.toml` | `AGENTS.md` | | [→](https://abinandhmj.github.io/fixlock/integrations/codex) |
| OpenCode | Yes: `opencode.json` | `AGENTS.md` | | [→](https://abinandhmj.github.io/fixlock/integrations/opencode) |
| Gemini CLI | Yes: `.gemini/settings.json` | `GEMINI.md` | | |
| Windsurf | Yes: user config | `.windsurf/rules/fixlock.md` | | |
| Cline, Roo, Continue, Aider, Amazon Q, Junie | any MCP client | their native rules file | | [→](https://abinandhmj.github.io/fixlock/ai-tools) |

The **MCP server** (`npx fixlock mcp`) gives every assistant four read-only tools:

| Tool | Use |
|---|---|
| `fixlock_check_edit` | Before changing existing lines: returns `ok` / `warn` / `ask` / `block`, with the lock, its reason and owner |
| `fixlock_why` | What's locked in a file or on given lines, and whether you may change it |
| `fixlock_list` | All locks in the repo, e.g. before a big refactor |
| `fixlock_check_staged` | Check staged changes before committing |

```json
{ "mcpServers": { "fixlock": { "command": "npx", "args": ["--no-install", "fixlock", "mcp"] } } }
```

What the developer sees when an assistant tries to undo a fix:

```
fixlock: heads up Ravi — this change affects a locked bug fix, which may bring back old behaviour:
• FIX-001 "SAP date format" (bug fix by @abinandhmj) — src/date.ts lines 2-3
  Why it exists: SAP B1 rejects ISO timestamps for DocDate
  This edit removes/rewrites: return `${d.getFullYear()}-${p(d.getMonth() + 1)}`;
  Policy: confirm with the developer; the PR will need approval from @abinandhmj.
```

## Locking fixes

```bash
# automatic: commit with fix: / feat: and the lines are locked (post-commit hook)
git commit -m "fix(ENG-15): handle null customer in invoice total"

# by hand
npx fixlock mark src/app/core/utils/date.util.ts 3-4 \
  -m "SAP B1 rejects ISO timestamps for DocDate" --title "SAP date format" --issue linear:ENG-12

# a whole function, method or class
npx fixlock mark src/cart.js --symbol Cart.checkout -m "Unverified users could check out"

# can I change this line?
npx fixlock why src/app/core/utils/date.util.ts:3
```

## CI

Add the check to your pipeline and make it required on `main`. A PR that changes a locked line passes only once the right person approves it.
Examples: [GitHub Actions](examples/ci/github-actions.yml) · [Jenkins](examples/ci/Jenkinsfile) · [GitLab](examples/ci/gitlab-ci.yml) · [CI guide](https://abinandhmj.github.io/fixlock/ci-setup) · [all examples](examples/)

## Why trust it

- **Measured accuracy.** On 764 real fixes locked in 11 open-source projects (JavaScript, TypeScript, Python, Go, Java, Kotlin, Rust, Ruby, PHP, C#, Swift), harmless edits (Prettier, Black, gofmt, comments, line wrapping) were flagged **0% of the time** (0 of 2,914), and **99.9%** of harmful edits (flipped conditions, changed values, deleted checks) were caught; the last one was still flagged as a rename. [See the benchmark](https://abinandhmj.github.io/fixlock/benchmark), and rerun it with `node bench/run.js`.
- **Catches real undone fixes.** On the [Regression Bench](https://abinandhmj.github.io/fixlock/regression-bench), 33 real bug fixes from 11 projects were undone by reversing the fix's own diff: fixlock caught **32 of 33**, with **0 false alarms** on 33 harmless edits of the same lines. Git merged every one without a conflict, and an AI code reviewer (Cubic) flagged 21 of them.
- **Attacked on every change.** An [adversarial suite](https://abinandhmj.github.io/fixlock/adversarial) runs 36 ways an AI agent could try to get past fixlock (edit tools, shell tricks, skipping hooks, self-approval, editing the lock file or CI) against the real hooks and CI check, and publishes what still gets through.
- **Zero runtime dependencies.** The whole tool is readable in [`src/`](src/).
- **No telemetry.** The network is used only for features you turn on: your code host's approvals and comment in CI, alerts, AI review and your tracker. [SECURITY.md](SECURITY.md#network) lists what each one sends.
- **Read-only MCP server.** stdio only; it never edits files.
- **Never blocks your own work.** Git hooks only warn; AI agents' edits that would undo a fix are stopped or need your yes; CI enforces.
- **Tested on Linux, Windows and macOS** with Node 18 to 24; every release is [signed and verifiable](SECURITY.md#release-integrity).

See [SECURITY.md](SECURITY.md) for exactly what fixlock reads and writes.

**Using AI coding agents on a team?** We're looking for 10 teams to run fixlock with us for a month, free, and shape what it becomes: [become a design partner](https://abinandhmj.github.io/fixlock/design-partners).

## Also included

Team roles and owner/lead approval policies · generated `CODEOWNERS` · `CHANGELOG.md` from locks and Conventional Commits · Linear, ClickUp, Notion and webhook (Bugasura, Jira…) sync · AI tool detection (`npx fixlock tools`).

## Limitations

- Structural matching covers [63 languages and formats](https://abinandhmj.github.io/fixlock/languages); other files (Markdown, plain text…) are matched as text. A consistent rename of variables inside a lock is reported as a warning, not ignored; field and key renames count as changes. In very short locks, or when the old name is still used nearby, a rename counts as a change.
- Only Claude Code can intercept an edit before it happens. Other assistants check through MCP or their rules file, so a model that ignores both is caught at commit time and in CI.
- Approvals are read from GitHub; GitLab and Bitbucket are on the roadmap.

## Contributing

Issues and PRs welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately ([SECURITY.md](SECURITY.md)).

## About

fixlock is built and maintained by **[Algotricz](https://www.linkedin.com/company/algotricz)**. Follow along on [LinkedIn](https://www.linkedin.com/company/algotricz), [X](https://x.com/wealgotricz) and [Instagram](https://www.instagram.com/the.algotricz/).

MIT licensed.
