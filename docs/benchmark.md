---
title: Accuracy benchmark
---

# Accuracy benchmark

How often does fixlock get it wrong? We locked real bug fixes from real projects, edited each lock in ways that do and don't change what the code does, and checked every verdict.

For real bug fixes undone in full, as an AI port from older code would do, see the [Regression Bench](regression-bench.md).

## Results

| | Text matching (≤ 0.5) | Structural matching (0.6+) |
|---|---|---|
| **False positives**: harmless edits flagged as a change | **54.8%** (1560 of 2846) | **0.7%** (19 of 2846) |
| **Detection**: harmful edits caught | 92.3% (1652 of 1790) | **99.9%** (1789 of 1790) |
| **Variable renames** blocked as a change | 100.0% | 12.9% (87.1% reported as a rename) |

794 locks · 5172 edits · 11 repositories · fixlock 0.12.0+4049b4c · 2026-12-05

Every lock fixlock suggests is benchmarked, including the 64 that sit inside a comment or a multi-line string (a docstring, a template). Read on their own those lines look like code, so fixlock compares them as text, and their false positives are counted above. Before 0.13 these locks were left out of the benchmark, and in real repositories they were reported as changed as soon as they were made.

## Corpus

Locks are the past fixes `fixlock discover` suggests for each repository (score 4+, the default), up to 80 per repo.

| Repository | Language | Commit | Fixes discovered | Locks benchmarked |
|---|---|---|---|---|
| [express](https://github.com/expressjs/express) | JavaScript | `43fca52` | 46 | 38 |
| [ky](https://github.com/sindresorhus/ky) | TypeScript | `3541888` | 170 | 80 |
| [requests](https://github.com/psf/requests) | Python | `3c7baaa` | 61 | 48 |
| [cobra](https://github.com/spf13/cobra) | Go | `adbc881` | 135 | 80 |
| [gson](https://github.com/google/gson) | Java | `d938a10` | 167 | 80 |
| [okhttp](https://github.com/square/okhttp) | Kotlin | `b6e74e5` | 143 | 80 |
| [ripgrep](https://github.com/BurntSushi/ripgrep) | Rust | `178cc02` | 74 | 68 |
| [rack](https://github.com/rack/rack) | Ruby | `da90464` | 128 | 80 |
| [guzzle](https://github.com/guzzle/guzzle) | PHP | `f8aca40` | 277 | 80 |
| [Newtonsoft.Json](https://github.com/JamesNK/Newtonsoft.Json) | C# | `52fa3ae` | 291 | 80 |
| [Alamofire](https://github.com/Alamofire/Alamofire) | Swift | `dea4bab` | 171 | 80 |

## Harmless edits (should not be flagged)

| Edit | Languages | Edits | Text flags | Structural flags |
|---|---|---|---|---|
| add comments | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 738 | 89.8% | 1.1% |
| reindent | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 696 | 0.0% | 0.0% |
| wrap long line | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 498 | 92.0% | 1.0% |
| blank lines | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 294 | 0.0% | 0.0% |
| drop semicolons | C#, Java, JavaScript, PHP, Rust, TypeScript | 249 | 91.6% | 0.8% |
| prettier (narrow, single quotes, no semicolons) | JavaScript, TypeScript | 114 | 79.8% | 2.6% |
| prettier (wide, double quotes) | JavaScript, TypeScript | 114 | 50.0% | 0.0% |
| black (line length 40) | Python | 45 | 46.7% | 2.2% |
| black (line length 120) | Python | 43 | 9.3% | 0.0% |
| swap quote style | JavaScript, TypeScript | 38 | 100.0% | 0.0% |
| gofmt (after re-indenting with spaces) | Go | 17 | 0.0% | 0.0% |

## Harmful edits (must be caught)

| Edit | Languages | Edits | Text catches | Structural catches |
|---|---|---|---|---|
| delete a line | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 634 | 91.2% | 99.8% |
| change field | C#, Go, Java, JavaScript, Kotlin, Python, Ruby, Rust, Swift, TypeScript | 289 | 92.4% | 100.0% |
| change string | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 238 | 94.5% | 100.0% |
| flip comparison | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 229 | 92.1% | 100.0% |
| swap and/or | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 155 | 94.8% | 100.0% |
| drop negation | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 141 | 90.8% | 100.0% |
| change number | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 104 | 92.3% | 100.0% |

## Renames

Renaming a local variable everywhere in the file keeps the logic but can hide a swap (`isAdmin` → `isGuest`). Structural matching reports it as a **rename**: a warning by default, configurable with [`matching.renames`](configuration.md#matching). Text matching blocks it as a change.

| Edit | Languages | Edits | Text: blocked | Structural: blocked | Structural: reported as rename |
|---|---|---|---|---|---|
| rename a local variable | C#, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust, Swift, TypeScript | 536 | 100.0% | 12.9% | 87.1% |

## Where structural matching gets it wrong

- **Warned as a rename, not blocked: delete a line** in gson `metrics/src/main/java/com/google/gson/metrics/ParseBenchmark.java:367-367`
- **False positive: add comments** in ky `source/utils/type-guards.ts:69-81`
- **False positive: add comments** in ky `source/errors/SchemaValidationError.ts:6-25`
- **False positive: add comments** in ky `source/types/retry.ts:97-119`
- **False positive: add comments** in ky `source/core/constants.ts:199-263`
- **False positive: add comments** in requests `src/requests/utils.py:920-926`
- **False positive: add comments** in cobra `command.go:1268-1272`
- **False positive: add comments** in cobra `zsh_completions.go:92-92`
- **False positive: add comments** in rack `Rakefile:107-121`
- **False positive: wrap long line** in ky `source/utils/type-guards.ts:69-81`
- **False positive: wrap long line** in ky `source/types/retry.ts:97-119`
- **False positive: wrap long line** in ky `source/core/constants.ts:199-263`
- **False positive: wrap long line** in cobra `zsh_completions.go:92-92`
- **False positive: wrap long line** in rack `Rakefile:107-121`

A harmful edit "warned as a rename" means the remaining code had the same shape as the lock with different names, so fixlock reported a rename instead of a change: the PR still shows a warning. A rename is blocked as a change when the lock is very short (under 4 code tokens) or the old name is still used nearby; that's deliberate, because those are the cases where a "rename" is often a different variable.

Full details for every case are in [`bench/results.json`](https://github.com/AbinandhMJ/fixlock/blob/main/bench/results.json).

## Method

1. Each repository is fetched at the pinned commit and `fixlock discover` picks its past fixes. A lock is used only if both matchers agree it is intact before any edit.
2. Each lock gets every edit that applies to it. Edits only touch the lock's own lines, except renames and formatters, which change the whole file.
   - **Harmless**: add comments, add blank lines, wrap a long line inside brackets, swap `'` / `"` (JS/TS), drop semicolons (JS/TS), re-indent (not Python); Prettier with two opposite configs (JS/TS), Black at line length 40 and 120 (Python), gofmt (Go).
   - **Harmful**: flip a comparison, swap `&&`/`||` (`and`/`or`), drop a negation, change a number, change a string, read a different field, delete the main line of the fix.
3. Both matchers judge the edited file. A harmless edit judged *changed* is a false positive. A harmful edit judged anything but *changed* is a miss.

Reproduce: `node bench/run.js` (needs git, network for the first fetch, and optionally prettier, black and gofmt on PATH). Runs in about 160 seconds.

### Limits

These are mechanical edits, not a sample of real pull requests; real changes mix several edits at once. Formatter results depend on the formatter versions. A consistent rename that changes meaning (`isAdmin` → `isGuest`) is reported as a rename, not blocked, unless `matching.renames` is set to `block`.
