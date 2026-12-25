---
title: AI review of changed locks
---

# AI review of changed locks

When a change touches a locked fix, fixlock can ask an AI model one question: **does the code still do what the locked lines did?** The model sees the lock (what it fixes, why, the locked lines) and the file as it is now, and answers *preserved*, *broken* or *unsure* with a sentence or two naming the lines. The answer appears next to the lock in the check and the PR comment:

> **Needs approval: FIX-001** never charge zero (bug) — `src/pay.py`
> - AI review: the fix looks preserved (claude-haiku-5-5). The guard moved into `check_positive` (lines 5-7), called on line 2. This is advice; the lock still needs its owner's approval.

It's **advice only**. The deterministic check decides: a changed lock still needs its owner's approval (or a [passing linked test](tests-and-lifecycle.md)) whatever the model says. The answer helps the owner approve a safe refactor quickly, or spot a broken fix in a diff that looks harmless.

Only locks that still need a person are sent: not approved ones, not ones satisfied by their test, and nothing at all when no lock changed.

## Turn it on

It's off by default, and code goes only where you choose, with your own key.

**Anthropic** (default model `claude-haiku-5-5`):

```bash
export ANTHROPIC_API_KEY=sk-ant-...
fixlock check --judge
```

**Any OpenAI-compatible API** (OpenAI, Azure OpenAI, OpenRouter):

```json
"judge": { "enabled": true, "provider": "openai", "model": "<model name>", "url": "https://api.openai.com/v1" }
```

with `OPENAI_API_KEY` set.

**A local model** (Ollama, LM Studio, llama.cpp, vLLM, any command): see [Local and offline models](#local-and-offline-models). No key, and your code stays on your machine.

`"enabled": true` in `.fixlock/config.json` runs it on every check; `--judge` runs it once.

## Local and offline models

fixlock itself never needs a model: locks, checks, hooks and the GitHub App are plain code and work offline. Only this optional review asks one, and it can be a small model on your own machine or network.

**Ollama**:

```json
"judge": { "enabled": true, "provider": "ollama", "model": "qwen2.5-coder:7b" }
```

It talks to `OLLAMA_HOST`, or `http://localhost:11434`, and uses the first model you've pulled if `model` is empty. The answer is held to a JSON schema (Ollama's structured outputs) at temperature 0, with thinking off for reasoning models.

**LM Studio, llama.cpp (`llama-server`), vLLM, LocalAI, Jan**, or anything else with an OpenAI-compatible API on your machine or network. No key is needed when `url` is local:

```json
"judge": { "enabled": true, "provider": "openai", "url": "http://localhost:1234/v1", "model": "qwen2.5-coder-7b-instruct" }
```

**Any command** that reads the prompt on standard input and prints the answer (a llamafile, a script):

```json
"judge": { "enabled": true, "provider": "command", "command": "./llamafile -m model.gguf --cli -f /dev/stdin" }
```

**Offline mode** makes sure code never leaves: `"offline": true` in `judge` (or `FIXLOCK_OFFLINE=1`) refuses any model that isn't on this machine or a private network (localhost, 10.x, 172.16-31.x, 192.168.x, Tailscale's 100.64.x, `.local` and single-word hostnames). A cloud API is refused before anything is sent.

**Small models** get settings that suit them: one lock per request instead of several, 180 seconds to answer, and room for a reasoning model to finish. Replies are read leniently: a `<think>…</think>` block is ignored, and plain words work ("the fix is not preserved" is *broken*). Set `batch`, `timeout` or `maxTokens` in `judge` to change these.

**Is your model good enough?** Ask it two questions with known answers, a fix kept in other words and a fix undone:

```bash
npx fixlock judge-test --provider ollama --model qwen2.5-coder:7b
```

It prints each question with the expected and actual answer and how long it took:

```
AI reviewer: ollama qwen2.5-coder:7b (runs on this machine or network)
  ✔ a fix kept in other words: expected preserved, got preserved
  ✔ a fix undone: expected broken, got broken
```

A model that gets either wrong would mislead your reviewers, so it exits with an error. fixlock's [Local models workflow](https://github.com/AbinandhMJ/fixlock/actions/workflows/local-models.yml) runs this test weekly against several small models with real Ollama.

**Which model?** In those runs, models of 4B parameters and under (qwen2.5-coder:1.5b, llama3.2:3b, gemma3:4b) often called an undone fix "preserved", and their answers changed from run to run. qwen2.5-coder:7b answered both correctly (about 30 to 40 seconds per answer on a CPU-only CI runner; much faster on a GPU). Start at 7B, prefer a code-tuned model, and run `judge-test` on yours. The review is advice either way: the lock still needs its owner's approval.

## In CI

GitHub Action:

```yaml
      - uses: AbinandhMJ/fixlock@v0.10.0
        with:
          judge: true
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

GitLab: add `ANTHROPIC_API_KEY` as a masked variable and set `FIXLOCK_ARGS: "--judge"`.

## Settings

| `judge.` | Default | |
|---|---|---|
| `enabled` | `false` | Ask on every check |
| `provider` | `anthropic` | `anthropic`, `openai`, `ollama` or `command` |
| `model` | `claude-haiku-5-5` (Anthropic) | Required for `openai` |
| `url` | | API base URL (OpenAI-compatible servers, proxies) |
| `command` | | For `provider: command` |
| `timeout` | `60` (`180` for local models) | Seconds per request |
| `offline` | `false` | Refuse models that aren't on this machine or network (also `FIXLOCK_OFFLINE=1`) |
| `batch` | `true` (`false` for local models) | Ask about several locks in a file in one request |
| `maxTokens` | `200` (`600` for local models) | Room for the answer |
| `maxLines` | `400` | The most lines sent for one file |

If the model can't be reached, the comment says so and the check result is unchanged.

## What it costs

Each review is paid for with your API key, so fixlock sends as little as it can:

- **The function around the lock**, plus a few lines, not the whole file. A file under 80 lines is sent whole; a lock outside any function gets 40 lines around it.
- **One request per file.** Several changed locks in the same file are asked about together, with the file's code sent once.
- **No question twice.** When the same lock and the same code come up again (a second CI run, a re-push that didn't touch that file), the answer is reused: in CI from the previous run's PR comment, locally from `.git/fixlock-ai-cache.json`. The check says how many answers it reused.
- **Short answers.** The model is asked for one or two sentences of JSON, and the answer is capped at about 200 tokens per lock.

On a pull request rewording 6 locks in 2 files, that's 2 requests and about 1,300 prompt tokens, from 6 requests and about 18,700 before; a second run costs nothing ([Token usage](token-usage.md)).
