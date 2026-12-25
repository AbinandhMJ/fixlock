---
title: MCP server reference
---

# MCP server reference

`fixlock mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io) server over stdio. It is read-only, needs no network, and has no dependencies.

## Configure any MCP client

```json
{
  "mcpServers": {
    "fixlock": { "command": "npx", "args": ["--no-install", "fixlock", "mcp"] }
  }
}
```

Use `["-y", "@abinandhmj/fixlock", "mcp"]` if fixlock isn't installed in the project. The server finds the repository from the file paths it's given, the optional `repo` argument, `FIXLOCK_ROOT`, or its working directory.

## Tools

### `fixlock_check_edit`
Call before modifying or deleting existing code.

| Argument | |
|---|---|
| `file` (required) | Absolute, or relative to the repo root |
| `old_text` + `new_text` | A targeted edit |
| `new_content` | A whole-file rewrite |
| `repo` | Repository root (optional) |

Returns a message (the lock, its owner, why it exists, who can approve) plus a small `structuredContent`:

```json
{ "verdict": "ask", "file": "src/date.ts", "locks": ["FIX-001"] }
```

Clients may put both parts in the model's context, so both are kept short ([Token usage](../token-usage.md)).

| Verdict | Meaning for the assistant |
|---|---|
| `ok` | Go ahead |
| `warn` | Go ahead, mention it to the developer |
| `ask` | Explain the finding and wait for the developer's yes |
| `block` | Don't change these lines; build around them |

The verdict follows the team's [policies](../team-lead-guide.md#choosing-the-rules). The lock's owner always gets `ok` for their own locks.

### `fixlock_why`
`file`, optional `line` / `end_line`. Lists locks there with reason, owner, and whether the current developer may change them. With `line`, also the locked code that must stay.

### `fixlock_list`
The locks in the repo, optionally under `path` (a file or folder). With more than 30, it gives a count per file; call it again with `path` to see the locks there.

### `fixlock_check_staged`
Runs the commit-time check on staged changes.

## Who is "the developer"?

The server identifies the developer by `git config user.email`, matched against the team in `.fixlock/config.json`. Override with `FIXLOCK_USER`.
