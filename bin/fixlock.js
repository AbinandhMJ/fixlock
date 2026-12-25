#!/usr/bin/env node
'use strict';
const cmd = require('../src/commands');

function parse(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) out[key] = true; else { out[key] = next; i++; }
    } else if (a === '-m') out.m = argv[++i];
    else out._.push(a);
  }
  return out;
}

const HELP = `fixlock — stop fixed bugs and finished features from coming back · by Algotricz

See it first:
  fixlock demo [--keep] [--fast]       60-second walkthrough in a throwaway repo (nothing in your projects is touched)

Setup (team lead, once):
  fixlock quickstart [--no-ci] [--no-locks] [--no-git-hooks]
                                       Everything in one go, no questions: team, AI assistants, hooks, locks for
                                       the past fixes fixlock is surest about, and the GitHub PR check
  fixlock init                         Interactive: team, roles, GitHub users, policies, tracker, hooks
  fixlock team [list|add|remove]       Manage members: team add --name Abi --github abinandhmj [--gitlab abi] [--bitbucket abi] [--slack U04…] --email a@x.com --role lead

AI assistants:
  fixlock setup [assistant…]           Connect claude-code, cursor, copilot, codex, gemini, windsurf (or "all")
  fixlock mcp                          Run the MCP server (assistants start this themselves)

AI tools & docs:
  fixlock tools                        Detect AI tools (repo, CLIs, VS Code/Cursor extensions) and show what is enabled
  fixlock tools add|remove <id…>       claude-code codex cursor copilot windsurf gemini cline roo continue aider amazonq junie
  fixlock sync                         Rewrite every enabled tool's rules file + CHANGELOG.md + PR template
  fixlock changelog                    Refresh [Unreleased] from locks + Conventional Commits
  fixlock release <version>            Freeze [Unreleased] as <version> in CHANGELOG.md

Daily:
  fixlock mark <file> <start>-<end> -m "why" [--type bug|feature] [--title ".."] [--issue linear:ENG-12] [--owner gh] [--test spec]
  fixlock autolock [--since ref | --all] [--dry-run]
                                       Lock lines from fix:/feat: commits (HEAD by default; --all backfills history)
  fixlock discover [--max 1000 | --since ref] [--min 4] [--apply] [--json]
                                       Find past fixes worth locking, from any commit style: reverted-and-reapplied
                                       fixes, fix/regression messages, linked issues, tests, guard code. Ranked, pick which
  fixlock languages [file]             Languages structural matching understands (and which one a file is)
  fixlock why <file>[:line]            What is locked here, who owns it, can I change it?
  fixlock list | remove <id>
  fixlock link <id> <test file>        The test that proves a lock's fix (--remove to unlink)
  fixlock test [id...]                 Run the linked tests: every fix proved, not just present
  fixlock relock <id...> | --changed   After an approved change, lock the lines that hold the fix now [--lines a-b]
  fixlock handover <from> <to>         Give someone's locks to a teammate [--remove: take them off the team]
  fixlock review [<id> --keep|--remove] Locks that need a decision: expired, orphaned, moved, not reviewed lately
  fixlock status [file] [--stdin] [--json]
                                       Every lock and whether it's intact (--stdin: check unsaved editor text). For editor plugins

CI / hooks:
  fixlock check [--base origin/main] [--pr N] [--run-tests] [--judge] [--comment (GitLab MR / Bitbucket PR)] [--alert] [--notify] [--markdown out.md] [--json]
  fixlock check --staged               Friendly warning before commit (never blocks)
  fixlock install-hook                 git hooks on this machine: commit warning + auto-lock after fix/feat commits
  fixlock install-claude-hook          Claude Code: warn / ask / block before AI edits locked or working code
  fixlock allow <id…> [--minutes 30]   Let Cursor / Windsurf change a locked fix for a while (only a person can run it); --clear
  fixlock codeowners                   Write lock owners into .github/CODEOWNERS
  fixlock judge-test [--provider ollama --model …] [--offline]
                                       Try the AI reviewer (cloud or a local model) on two cases with known answers
`;

const [, , sub, ...rest] = process.argv;
if (sub === '--version' || sub === '-v' || sub === 'version') { console.log(require('../package.json').version); process.exit(0); }
const args = parse(rest);
const alias = { ls: 'list', rm: 'remove' };
const name = alias[sub] || sub;
if (!sub || ['help', '--help', '-h'].includes(sub) || !cmd[name]) {
  console.log(HELP);
  process.exit(sub && !cmd[name] && !['help', '--help', '-h'].includes(sub) ? 1 : 0);
}
Promise.resolve()
  .then(() => cmd[name](args))
  .catch((e) => {
    console.error(`fixlock: ${e.message}`);
    // `onError: "allow"` in the base branch's settings: a check that can't run doesn't fail the PR.
    if (name === 'check' && !args.staged && require('../src/failmode').onErrorAllows(args)) {
      console.error('fixlock: the check could not run, and onError is "allow" in .fixlock/config.json, so it passes. Fix the error above.');
      process.exitCode = 0;
    } else process.exitCode = 2;
  });
