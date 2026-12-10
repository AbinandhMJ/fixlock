---
title: OpenCode
---

# OpenCode

[OpenCode](https://opencode.ai) reads `AGENTS.md` and connects to MCP servers, so it gets fixlock's rules and its `fixlock_check_edit` tool. It works the same whichever model OpenCode runs, cloud or local.

## Setup

In the project (once):

```bash
npm i -D @abinandhmj/fixlock     # or: pnpm add -D · yarn add -D · bun add -d
npx fixlock setup opencode
```

This writes the rules into `AGENTS.md` (shared with Codex and other tools that read it) and adds the MCP server to `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "fixlock": { "type": "local", "command": ["npx", "--no-install", "fixlock", "mcp"], "enabled": true }
  }
}
```

The command matches your package manager (`yarn fixlock mcp`, `bunx --no-install fixlock mcp`…). An `opencode.jsonc` with comments is left alone: fixlock prints the entry to add by hand. Commit both files so the whole team gets them.

## With a small local model

Small models have small context windows, and fixlock's rules take about 350 tokens however many locks you have ([Token usage](../token-usage.md)). If your model can't call tools reliably, the rules still tell it to run `npx fixlock why <file>:<line>` before changing existing lines, and the git hooks and the PR check catch what it misses.

For fixlock's own [AI review](../ai-judgment.md#local-and-offline-models), you can use the same local model through Ollama or an OpenAI-compatible server.
