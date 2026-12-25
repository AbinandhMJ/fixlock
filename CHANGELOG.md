# Changelog

All notable changes to fixlock. Format: [Keep a Changelog](https://keepachangelog.com), versions follow [SemVer](https://semver.org).

## [Unreleased]

_No changes yet._

## [0.13.0] - 2026-12-09

### Added

- **Local and offline models for the AI review.** `"provider": "ollama"` talks to Ollama (`OLLAMA_HOST` or localhost), picks the first pulled model if none is set, and holds the answer to a JSON schema at temperature 0 with thinking off. `"provider": "openai"` needs no key when `url` is on this machine or network (LM Studio, llama.cpp, vLLM, LocalAI, Jan). `"offline": true` (or `FIXLOCK_OFFLINE=1`) refuses any model that isn't local, before sending anything. Local models get one lock per request, 180 s and more room to answer. Replies from reasoning models (`<think>…</think>`) and plain wording ("not preserved") are read correctly; before, "the fix is not preserved" counted as *preserved*. New `fixlock judge-test` asks a model two questions with known answers, to check it's good enough; a weekly workflow runs it against real small models with Ollama.
- **OpenCode.** `fixlock setup opencode` adds the MCP server to `opencode.json` and the rules to `AGENTS.md` (written once when several tools read it).
- **pnpm, Yarn and Bun.** fixlock finds the project's package manager (the `packageManager` field, else the lockfile) and writes its command into everything it sets up: the git hooks, the Claude Code, Cursor and Windsurf hooks, the MCP configs and the AI rules. `pnpm exec fixlock`, `yarn fixlock` (works with Yarn Plug'n'Play, which has no `node_modules` for npx), `yarn --silent fixlock` on Yarn 1 (so hook output stays clean JSON), and `bunx --no-install fixlock`. Without the package installed: `pnpm dlx`, `yarn dlx` and `bunx`. Messages show the right install command (`bun add -d`, `yarn add -D`…). Re-running `fixlock init --yes` after switching package manager rewrites the hooks. Tested with real installs of all five in CI (`test/pm.js`), and the main suites now also run on the Bun runtime.
- **Fewer tokens for AI assistants and the AI review.** Measured with 100 locks (`node bench/tokens.js`, new Token usage page):
  - **Rules files** (CLAUDE.md, AGENTS.md, Cursor and the others), loaded at the start of every session, now hold the rules and an index of locked files instead of every lock in full: about 345 tokens, from 7,477, and they no longer grow with each lock. An assistant gets a lock's details when it's about to touch it (hook, `fixlock_check_edit`, `fixlock why`). `"aiContext": "full"` keeps the old behaviour.
  - **MCP server**: shorter instructions and tool descriptions (619 tokens at session start, from 819), small structured replies, `fixlock_list` grouped by file with a `path` filter (175 tokens for 100 locks, from 6,947), and `fixlock_why` shows the locked code only for the lines asked about.
  - **AI review** (`check --judge`): sends the function around a changed lock instead of up to 400 lines, asks once per file for all its locks, caps the answer, and reuses an answer when the same lock and code come up again (from the previous run's PR comment in CI, from `.git/fixlock-ai-cache.json` locally). A PR rewording 6 locks in 2 files: 2 requests and about 1,300 prompt tokens, from 6 and 18,700; a second CI run: none.
- **Locks watch what they call.** A fix often relies on a helper (`if (!isValidAmount(x)) throw …`). When a pull request rewrites or deletes a function or method that a locked fix calls, in the fix's own file, a file it imports, or the same Go package, the check reports it on the lock (*Depends on changed code*), with the function and file. Reformatting and comments don't count. `"dependencies": "warn"` (default), `"review"` (the owner approves) or `"off"`; with a linked test, the test decides. In the CLI, pre-commit hook and GitHub App. On the benchmark repositories' last 150 commits each, 7.8% got such a warning (`bench/deps-noise.js`).
- **Faster on large repositories.** A check now looks only at the locks in files the change touches (`--all` checks every lock), reads and tokenizes each file once however many locks it holds, and counts look-alike code only when a lock looks renamed. On a 1,000,000-line repository with 1,000 locks, compared with 0.12.0: a pull request check 3.9 s (was 20.3 s), the pre-commit check 164 ms (was 18.6 s), `status` 4.3 s (was 12.1 s). `node bench/perf.js` reproduces it; results in the new Performance page.
- **Lock a whole function, method or class by name.** `fixlock mark src/cart.js --symbol Cart.checkout` finds the method and locks all of it, no line numbers needed. A line added or changed anywhere inside it is a change, the check and PR comment name the method, and `fixlock relock` takes the whole method again after an approved change, new lines included. Works in brace languages, Python and other indentation languages, and Ruby, Lua and Elixir. The VS Code extension adds **Lock this function, method or class** (right-click with no selection), using the editor's outline.
- **Locks follow code moved to another file.** When a pull request moves a locked fix, unchanged, into another file it adds or edits, the check says where it went ("Moved, unchanged, to `src/money/guard.js` (lines 2-3)") instead of reporting it removed, in the CLI and the GitHub App. `fixlock relock` then makes the lock follow it, and keeps the old file in the lock's history; `--file <path>` picks one when the code is in several files. A move still needs the owner's approval by default, because moved code may no longer run; `"matching": { "moves": "warn" }` makes it a warning. A fix that is moved and edited is a change like any other.
- **Emergency override.** Off unless the team turns it on (`"override": { "enabled": true }`, read from the base branch). A PR with the `fixlock-override` label and a `fixlock-override: <why>` line in its description passes, with a banner in the PR comment and check saying who used it and why, and an `overridden` alert. Changes to the locks themselves, the settings and the CI workflow can't be overridden. `"who": "leads"` limits it to leads. The GitHub App re-checks a PR when the label is added or removed.
- **`onError`.** `"block"` (the CLI's default) or `"allow"`: whether a check that can't run fails the PR. The GitHub App, neutral on errors by default, fails with `"block"`.

### Fixed

- **fixlock running on Bun is not the standalone binary.** Run through `bunx`, fixlock thought it was the compiled `fixlock` command and wrote `fixlock hook claude` into the hooks, which fails where that command isn't installed. It now tells the two apart.
- **New locks no longer show as changed straight away.** Locking a single line, or a few, could report the lock as changed with nothing edited. Three causes, all fixed: a nested template literal (`` `a ${b ? `c` : ''}` ``) made the rest of a JS/TS file read inside out; a line starting with an object key or type member (`enabled: true,`, `frames?: number`) read differently on its own than in the file; and in Python, a lock that left out a line holding only `)` stopped indentation from counting. Lines inside a comment or a multi-line string are now compared as text. The accuracy benchmark had been skipping these locks (102 of 866); it now includes every lock: false positives 0.8% (22 of 2,849 harmless edits, on lines inside comments, strings and regexes), detection 99.9% (1,788 of 1,789). The Regression Bench is unchanged: 32 of 33 real undone fixes caught, no false alarms.
- **Ruby, Perl, shell and PHP heredocs (`<<~SQL … SQL`) and Ruby's multi-line `/…/x` regexes are read as strings.** Before, the text inside them was read as code, so a quote in a heredoc could turn the rest of the file inside out.
- **A missing base branch stops the check.** `fixlock check --base <ref>` with a base that isn't in the checkout (a shallow clone) used to compare the PR with its own locks and settings, which the PR can edit. It now stops with how to fix it.

## [0.12.0] - 2026-12-02

### Added

- **Shell commands are checked too.** Claude Code's hook now judges the agent's shell commands as well as its edits, and Cursor's and Windsurf's shell hooks do more than before. A command that writes a locked file (`sed -i`, `>`, `tee`, `cp`/`mv`/`rm`, `git checkout <old> -- file`, `git revert` of the fix, a script one-liner) asks or is refused. Unlocking, `--no-verify`, `git commit -n`, `core.hooksPath`, deleting the git hooks, or writing the developer's OK file are refused. Existing Claude Code setups: run `fixlock setup claude` again to check shell commands.
- **Indirect regressions.** When a pull request changes a locked fix's file, its linked test runs even if the locked lines are untouched (an early `return`, a guard wrapped in `if (false)`). A failing test needs the owner's approval. `"tests": { "indirect": false }` turns it off.
- **Changes to the CI workflow that runs fixlock need a lead**, in the CLI check and the GitHub App.
- **[Adversarial testing](https://abinandhmj.github.io/fixlock/adversarial)**: 36 ways an agent could try to get past fixlock, run against the real CLI and hooks on every change, with a published report that includes what still gets through.

### Fixed

- Cursor and Windsurf didn't check an agent's edits to files inside `.git` (the git hooks, the developer's `fixlock allow` file).

## [0.11.1] - 2026-11-22

### Fixed
- **release:** SBOM step works without installed dev tools, and releases can be re-run

## [0.11.0] - 2026-11-22

### Added
- **Verifiable releases.** Each GitHub release now has signed build attestations (`gh attestation verify <file> -R AbinandhMJ/fixlock`) for the standalone binaries, the VS Code, JetBrains and WordPress plugins, plus `SHA256SUMS` and a CycloneDX SBOM; PyPI files carry PEP 740 attestations; the self-hosted App image is signed with cosign and carries an SBOM and provenance. See [Security](https://abinandhmj.github.io/fixlock/security).
- **Hardened build.** Every GitHub Action in fixlock's workflows and in `action.yml` is pinned to a commit SHA (a test keeps it that way), release tools are pinned to exact versions, and CodeQL and OpenSSF Scorecard run continuously.
- **Rules for AI agents (policy as code).** `"rules"` in `.fixlock/config.json` protect whole paths, per agent: `ai` (`warn` / `ask` / `block`) is enforced before the edit in the Claude Code, Cursor and Windsurf hooks and the MCP server (which learns the assistant from its name); `approval` (`lead` or listed `approvers`) makes a PR touching those paths need approval, and `aiOnly` limits that to AI-written commits, recognised by their author and Co-authored-by lines (Claude Code, Cursor, Copilot, Codex, Devin, Gemini, Jules, Aider, Windsurf). Works in the CLI, Action, GitLab, Bitbucket and the GitHub App. See [Rules for AI agents](https://abinandhmj.github.io/fixlock/rules).
- **Slack, Teams and webhook alerts** (`check --alert`, the Action's `alert: true`): when a PR needs approval, gets it, fails a lock's test, gets a "looks broken" AI review, or is merged while blocked. Once per change of state (kept hidden in the PR comment), with a link to the PR and Slack @-mentions (`team add --slack`). See [alerts](https://abinandhmj.github.io/fixlock/alerts).
- **Bitbucket Cloud pull requests**: `check --comment` in Bitbucket Pipelines reads approvals and the author (`FIXLOCK_BITBUCKET_TOKEN`) and keeps one comment up to date; `quickstart` adds the pipeline; `team add --bitbucket`. See [Bitbucket](https://abinandhmj.github.io/fixlock/bitbucket).
- **Self-hosted GitHub App and dashboard**: the same code served by Node (`app/server.mjs`), as a Docker image `ghcr.io/abinandhmj/fixlock-app`, for privacy-sensitive teams and GitHub Enterprise Server. See [Self-hosting](https://abinandhmj.github.io/fixlock/self-hosting).
- **Cursor and Windsurf stop before editing a locked fix.** `fixlock setup cursor` adds a pre-edit hook (`.cursor/hooks.json`, `preToolUse`) and `fixlock setup windsurf` adds Cascade hooks (`.devin/hooks.json` and `.windsurf/hooks.json`, `pre_write_code`), with the same decision as the Claude Code hook: `block` and `ask` locks refuse the edit with which fix, why and who owns it. Since these editors can't ask mid-edit, the developer runs `fixlock allow FIX-001` (30 minutes, stored in `.git`) to OK it; the agents' shell hooks refuse `fixlock allow`, `fixlock remove` and `--no-verify`. `init` installs them when the team uses Cursor or Windsurf.
- **GitLab merge requests.** `fixlock check --comment` in a GitLab MR pipeline reads the MR's approvals and the author through the API (`FIXLOCK_GITLAB_TOKEN`), and posts one comment it keeps up to date; the base defaults to the MR's target branch. A ready-made job: `include: remote: …/ci/gitlab/fixlock.gitlab-ci.yml`, which `quickstart` adds on GitLab repositories. Team members get a `gitlab` username (`team add --gitlab`). Works with self-managed GitLab. See [GitLab](https://abinandhmj.github.io/fixlock/gitlab).
- **AI review of changed locks** (`fixlock check --judge`, the Action's `judge: true`, or `"judge": { "enabled": true }`): asks a model whether each changed lock's fix still works and shows its answer in the check and PR comment. Advice only: it never approves or blocks. Anthropic (default `claude-haiku-5-5`), any OpenAI-compatible API, or a local command such as Ollama so nothing leaves the machine. See [AI review](https://abinandhmj.github.io/fixlock/ai-judgment).

### Changed

- **A pull request can't switch fixlock off.** `fixlock check` in CI (the Action, GitLab, Bitbucket, any CI) now uses the base branch's locks and settings, like the GitHub App. A PR that removes a lock or changes what it protects needs that lock's owner; a PR that changes `.fixlock/config.json` needs a lead from the base branch's team. Adding locks needs nobody. A settings change now applies from the next PR after it's merged. AI agents' hooks ask before editing `.fixlock/` directly. See [Changes to `.fixlock/` itself](https://abinandhmj.github.io/fixlock/ci-setup#changes-to-fixlock-itself).

## [0.10.0] - 2026-11-19

### Added
- **Test-linked locks.** `fixlock link FIX-001 tests/test_refund.py` names the test that proves a fix. `fixlock check --run-tests` (the Action's `run-tests: true`, or `"tests": { "run": true }`) runs it when the locked lines change: if it still passes and the PR didn't edit it, the lock is satisfied and nobody has to approve; if it fails, the PR comment says the fix looks broken and shows the output. `fixlock test` runs every linked test. Commands are picked per language (pytest, vitest/jest/mocha/node --test, go test, Gradle/Maven, phpunit, rspec, cargo) or set in `tests.commands`. See [Test-linked locks and lifecycle](https://abinandhmj.github.io/fixlock/tests-and-lifecycle).
- **Lock lifecycle.** `fixlock relock --changed` locks the lines that hold a fix after an approved change (keeping the old lines in `history`); `fixlock handover <from> <to>` gives someone's locks to a teammate; `fixlock mark --expires YYYY-MM-DD` makes a lock warn-only after a date; `fixlock review` lists locks that are expired, need re-locking, are orphaned or are overdue (`lifecycle.reviewAfterDays`), and `review <id> --keep|--remove` settles them. The dashboard shows test-linked, expired and orphaned locks.

## [0.9.0] - 2026-11-18

### Added
- **JetBrains plugin 0.9.0** for IntelliJ IDEA, PyCharm, WebStorm, PhpStorm, GoLand, Rider, Android Studio and the other JetBrains IDEs: locked lines in the gutter with the why on hover, a banner and an alert when an edit undoes a locked fix (checked on unsaved text with structural matching), one-click setup, Lock Selected Lines, branch and staged checks, and Junie rules. See [JetBrains IDEs](https://abinandhmj.github.io/fixlock/integrations/jetbrains).
- **`fixlock status [file] [--stdin] --json`**: every lock and its state as JSON, for editor plugins; `--stdin` checks unsaved text.
- **One-click setup with the GitHub App**: install it and every repository without `.fixlock/` gets a **Set up fixlock** pull request with the team (you as lead, recent committers as developers) and the past fixes fixlock is surest about already locked. Merge it and the check is on. The dashboard has a **Set up** button that opens the same PR. Needs the App's Contents permission raised to Read and write.
- **`fixlock quickstart`**: sets fixlock up in one command with no questions: the team (you as lead, with your GitHub username from the GitHub CLI), the past fixes it is surest about locked, AI assistants connected, this machine's hooks, and the PR check workflow. Run it again in a teammate's clone, or in a repository the GitHub App set up, and it keeps the existing settings and only connects that machine.
- **VS Code extension 0.9.0**: in a git repository without fixlock, a **Set up fixlock** button in the status bar runs `fixlock quickstart` in one click.
- **Team dashboard** in the GitHub App (`/dashboard`): sign in with GitHub to see, across every repository you can access, which open PRs fixlock is blocking, which recent PRs it stopped and how they ended, locks whose lines changed on the default branch and need re-locking, and lock owners who can't approve because they have no GitHub username. Read live from GitHub with no database, cached for 5 minutes. See [Team dashboard](https://abinandhmj.github.io/fixlock/dashboard).
- **WordPress plugin 0.9.0**: lock the fixes you patched into plugins and themes on a live site. After updates, file editor saves and daily, fixlock checks they're still there and emails the admin with a side-by-side view when one is undone; the file editor refuses saves that would undo a locked fix. It also checks the locks plugins and themes ship in `.fixlock/registry.json`. See [WordPress](https://abinandhmj.github.io/fixlock/integrations/wordpress).
- **VS Code extension 0.8.0**: when an AI assistant in a terminal (Claude Code, Codex, Aider) or a script changes locked code on disk, even in a file that isn't open, the editor alerts you right away (with **Show changes**) and lists it in Problems, instead of waiting for the commit or the PR. Also published to Open VSX for Cursor, Windsurf and VSCodium.

## [0.8.0] - 2026-11-17

### Fixed
- `init --yes` now installs this machine's git hooks (the commit warning and auto-lock of `fix:`/`feat:` commits), the same as the interactive defaults. `--no-git-hooks` skips them.
- `init --yes` fills in the lead's GitHub username from the GitHub CLI (`gh`) when it's logged in. When it can't, `init` says so and prints the `fixlock team add` command, because PR approvals are matched by GitHub username.
- A locked change that nobody can approve on GitHub (the approvers have no GitHub username, or there's no owner or lead) now says so, with the command to fix it, in `fixlock check` and in the PR comment, instead of only asking for an approval that can't happen.
- The GitHub App stays out of repositories whose base branch runs the fixlock GitHub Action, so a PR no longer gets two fixlock checks and two comments.
- Locks owned by someone who isn't on the team show that person (their git email) instead of "unknown".
- The GitHub Action's PR comment carries the same fixlock footer as the App's.
- After `init` in a project that already has fixlock as a dependency, the setup note says `npm install`, not `npm i -D @abinandhmj/fixlock`.

### Added
- **Release bot**: after each merge it keeps a `chore(release): X.Y.Z` pull request open with the next version (from Conventional Commits), the CHANGELOG section and the docs' `@vX.Y.Z`. Merging it tags the release and publishes to npm, PyPI and GitHub Releases.
- **Regression Bench** (`bench/regression/`): 33 real bug fixes from 11 projects, each undone by reversing its own diff, plus harmless controls. fixlock catches 32 with no false alarms; on the same pull requests, Cubic (AI review) caught 21. Includes a harness to run any code-review bot on the same cases. See [Regression Bench](https://abinandhmj.github.io/fixlock/regression-bench).
- **GitHub App** (`app/`): install it on a repository and every pull request gets the **fixlock** check and one sticky comment, with no workflow file. It runs on Cloudflare Workers, reads the code through GitHub's API, and takes locks and policies from the base branch, so a PR can't approve itself by editing them. Re-runs on new commits, reviews and the check's Re-run button. See [GitHub App](https://abinandhmj.github.io/fixlock/github-app).

### Changed
- `fixlock check`'s core (`src/evaluate.js`) works on file contents in memory and is shared by the CLI and the GitHub App, so both judge a PR the same way.

## [0.7.1] - 2026-11-15

### Changed
- The GitHub Action is listed on GitHub Marketplace as **fixlock by Algotricz**. `uses: AbinandhMJ/fixlock@…` is unchanged.

## [0.7.0] - 2026-11-15

### Changed
- No emojis in fixlock's output: CLI messages, the Claude Code hook, MCP answers, PR comments, tracker comments, `CHANGELOG.md` headings, the VS Code extension (it uses VS Code's own lock and warning icons) and the docs. PR comment items are labelled **Needs approval**, **Approved** or **Changed**.

### Added
- **On PyPI**: `pipx install fixlock` (or `uv tool install fixlock`, `pip install fixlock`) installs a standalone `fixlock` binary for Linux glibc/musl, macOS and Windows on x64 and ARM, with no Node.js needed. `python -m fixlock` works too; other platforms get a fallback that runs it through `npx`.
  - `init` from the native command records `"launcher": "fixlock"`, so hooks, MCP configs and rules call `fixlock …`. `FIXLOCK_LAUNCHER` overrides it on one machine.
  - The release workflow builds the binaries with Bun and publishes the wheels with PyPI trusted publishing; CI tests the wheel on a machine with no Node.js on PATH.
- **63 languages and formats** for structural matching ([list](https://abinandhmj.github.io/fixlock/languages)), from one table in `src/languages.js`: Java, Kotlin, Scala, Groovy/Gradle, C#, F#, Go, Rust, Swift, Dart, C/C++/Objective-C, PHP, Ruby, Elixir, Python, Lua, Haskell, Clojure/Lisp, Erlang, R, Julia, Perl, SQL, Terraform, YAML, TOML, Dockerfile, Makefile, shell, PowerShell, CSS/SCSS/Less, GraphQL, Protobuf and more.
  - **Templates**: HTML, Angular, Vue, Svelte, Astro, Django/Jinja, Twig, Liquid, Handlebars, EJS, ERB, Razor, Blade, JSP, Thymeleaf and Go templates are read as tags, attributes and `{{ }}` expressions, with `<script>` and `<style>` in their own language.
  - **Indentation is logic** in Python, YAML, Nim, CoffeeScript and Sass: moving a line in or out of a block is caught.
  - **Case-insensitive** languages (SQL, Fortran, Pascal, Ada, VB, PowerShell, CMake, Dockerfile) ignore keyword case.
  - Language rules for raw/verbatim strings (Rust, C++, C#, Python, Lua), Rust lifetimes, nested block comments, template comments, shell `${#x}`, `url(http://…)` in CSS.
- **Works in any project**, not just JavaScript:
  - Hooks, MCP configs and AI rules run fixlock with the scoped package (`npx -y @abinandhmj/fixlock@<minor>`) when the repo doesn't install it, and never with the bare name `fixlock`.
  - **GitHub Action**: `uses: AbinandhMJ/fixlock@v0.7.0`, with no install step and a PR comment.
  - **pre-commit** hooks: `fixlock` (warns) and `fixlock-strict` (blocks).
  - `fixlock languages [file]` shows the supported languages and how a file is read.
  - Docs: [Python, Go, Java, .NET and other projects](https://abinandhmj.github.io/fixlock/any-language).
- `fixlock discover` recognizes fixes and tests across ecosystems: Go, Rust, Swift, Kotlin, Java, C#, PHP, Ruby and SQL guards, template conditions, access checks; test files from `src/test/`, `*Tests.cs`, `_spec.rb`, `*_test.dart`… It skips lockfiles, vendored, generated and build files.
- Accuracy benchmark extended to **11 repositories in 11 languages** (adds Java, Kotlin, Rust, Ruby, PHP, C#, Swift): 764 locks, 5,271 edits. 0.0% of harmless edits flagged (text matching: 55.7%), 99.9% of harmful edits caught (text: 92.3%).

### Fixed
- Breaking a lock is no longer excused as a "rename" when a look-alike block (the same code with other names) exists elsewhere in the file: locks record `siblings`; older locks count them in the base version.
- Ruby, Perl and Crystal regex literals: a `#` inside `/…/` was read as a comment.
- `CONSTANT_CASE` names (constants, enum values) are fixed: `ADMIN` → `USER` is a change, not a rename.
- Hooks silently did nothing in repos without fixlock in `node_modules` (`npx --no-install`). Re-running `install-hook` / `install-claude-hook` / `init` replaces old entries.
- `check --staged --strict` said "the commit is allowed".

## [0.6.0] - 2026-11-14

### Fixed (found by the accuracy benchmark)
- Line numbers after an unterminated quote (e.g. a `'` inside a regex) were off by one, which misplaced lock positions in `why`, hooks and the editor.
- `locate()` could match a common line (`try:`, `return true`) hundreds of lines away; it now finds the lock as one block, preferring a match on whole lines.
- Regex literals (`/"([^"]+)"/`) were read as strings; closing generics (`Promise<Array<T>>`) split by a formatter no longer differ from `>>`; JS private fields (`#cache`) are member names, not renameable variables.
- A rename is only accepted when it's believable: the snippet has at least 4 code tokens and the old names are gone from the surrounding code (the whole file for short snippets). This stops a deleted or swapped line from being excused as a "rename" of similar code elsewhere.
- Removing the locked copy of code that appears more than once in a file is now caught: locks record `copies`.
- `fixlock discover` no longer suggests comment-only, docstring-only or trivially small blocks.

### Added
- **Structural matching**: locks now compare code structure instead of text, with zero new dependencies. Reformatting, added comments, quote style, semicolons, trailing commas and line wrapping no longer count as changes to a lock. A consistent variable rename is reported as a rename (a warning by default) instead of a revert. Field and object-key renames, flipped conditions, changed values and removed checks are still caught. Supports JS/TS, Python, Java, Go, C#, Kotlin, Rust, C/C++, Swift, PHP, Ruby and similar; other files are matched as text.
- **`fixlock discover`**: finds past bug fixes worth locking in git history, whatever the commit style, and ranks them with the reasons shown: fixes that were reverted and re-applied, fix/regression wording, linked issues, tests in the same commit, guard code and small focused changes. Pick which to lock, or `--apply`. Linked tests are recorded on the lock. `fixlock init` now points to it.
- **Accuracy benchmark** (`bench/`, [docs](https://abinandhmj.github.io/fixlock/benchmark)): 229 real fixes from Express, ky, Requests and Cobra, 1,812 edits. Structural matching flags 0.0% of harmless edits (text matching: 58.8%) and catches 99.5% of harmful ones (text: 93.2%).
- `matching` config: `mode` (`structural` | `text`) and `renames` (`allow` | `warn` | `ask` | `block`).
- `fixlock why` and the MCP `fixlock_why` tool find locks that were reformatted.
- **VS Code extension** (`extensions/vscode`, also for Cursor, Windsurf and VSCodium via Open VSX): locked lines in the gutter with hover and CodeLens, live Problems warnings when an edit changes locked code, "Lock selected lines", and fixlock's MCP tools registered for Copilot agent mode. Bundles fixlock; no Node.js install needed.

## [0.5.0] - 2026-11-11

_Not published to npm on its own; everything below ships in 0.6.0._

### Added
- **`fixlock demo`**: a 60-second walkthrough in a throwaway repo, using the real commands. Also recorded as an animated SVG, MP4 and GIF (`scripts/record-demo.js`).
- Docs: landing page, How it works (with diagram), See it in action, Recipes, FAQ with a comparison to tests / CODEOWNERS / review, Examples.
- Examples: GitLab CI, Husky, Lefthook, and per-assistant MCP configs generated by `fixlock setup`.
- **MCP server** (`fixlock mcp`): any MCP-capable assistant (Claude Code, Cursor, GitHub Copilot in VS Code, Codex, Gemini CLI, Windsurf) can check an edit before making it. Tools: `fixlock_check_edit`, `fixlock_why`, `fixlock_list`, `fixlock_check_staged`.
- **`fixlock setup <assistant>`**: one command to connect Claude Code, Cursor, Copilot, Codex, Gemini CLI or Windsurf. `init` offers it too.
- AI rules files now tell assistants to call `fixlock_check_edit` before changing existing lines.
- `fixlock --version`.
- CI on Linux, Windows and macOS (Node 18/20/22); releases published with npm provenance.
- Docs: integration guides per assistant, security & privacy page, `llms.txt` for AI assistants.

### Fixed
- An edit whose text started with a line break was counted as touching the line above it.
- The npm package no longer ships the docs folder.
- The commit-time check (`check --staged`) no longer treats a PR author as an approval; there is no PR yet at commit time.
- Repos reached through a symlink (macOS `/var` → `/private/var`) or a Windows short path (`RUNNER~1`) are now matched correctly; previously locks there were missed.
- `autolock` never locks files that fixlock or AI tools generate (CODEOWNERS, `.cursor/`, `.claude/`, `.aider.conf.yml`, …).
- Auto-locked fixes use the commit message body as "why it exists", when there is one.
- GitHub Actions example: re-runs after an approval now compare against the right base branch (`github.base_ref` is empty on review events).

## [0.4.0] - 2026-11-08

### Added
- Auto-lock lines from `fix:` / `feat:` commits (post-commit hook) and `autolock --all` to lock fixes already in history.
- Working-code guard: AI edits that rewrite committed, working code ask the developer first.
- Rules files for 12 AI tools, AI tool detection (`fixlock tools`), generated `CHANGELOG.md`, `release` command.
- Team roles, owner/lead approval policies, Claude Code pre-edit hook, Linear / ClickUp / Notion / webhook sync, CODEOWNERS.
- User guides and docs site.

## [0.1.0] - 2026-11-05

### Added
- First release: fix registry (`mark`), CI revert check (`check`), protected authors, CLAUDE.md / AGENTS.md sync.

[0.5.0]: https://github.com/AbinandhMJ/fixlock/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/AbinandhMJ/fixlock/compare/v0.1.0...v0.4.0
[0.1.0]: https://github.com/AbinandhMJ/fixlock/releases/tag/v0.1.0
