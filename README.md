# dsh-pkill-guard

[![npm version](https://img.shields.io/npm/v/dsh-pkill-guard?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/dsh-pkill-guard)
[![CI](https://img.shields.io/github/actions/workflow/status/iasiv5/dsh-pkill-guard/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/iasiv5/dsh-pkill-guard/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-4c1?style=flat-square)](./LICENSE)
[![powered by dsh](https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

**A pre-execution guard for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): bash commands whose `pkill` / `pgrep` / `pidwait -f` pattern would match the command itself are refused before dispatch, and the model is handed the reason plus four working ways out.**

简体中文说明见 [README.zh-CN.md](./README.zh-CN.md)。

## Why

The bash tool runs every command as `bash -c <command text>`, so the whole command lives in the tool shell's argv. On Linux, `pkill -f` matches full command lines and procps excludes only the pkill process itself — any pattern that appears in the command text matches the shell that launched it. In a compound command the shell is SIGTERMed mid-line and nothing after the pkill runs; `pgrep -f` counts the shell into its result; `pidwait -f` can wait forever. macOS is unaffected (BSD pgrep/pkill exclude all ancestors by default); on macOS this plugin is harmless.

The failure mode is real and frequent: one developer scanned 425 Claude Code sessions and found **391 of 579 `pkill` calls ended in the self-kill (exit 144)**, with one session hitting it 89 times in a row ([anthropics/claude-code#93607](https://github.com/anthropics/claude-code/issues/93607)). Models do not learn the trick within a session; a pre-execution refusal is the only fix that works on the very next call.

## How it decides

1. **Structure view.** The command text is masked into a structure view: quoted-string contents, comments and heredoc bodies are blanked character-by-character (length preserved), while command substitutions (`$()`) and backticks stay visible. `pkill` / `pgrep` / `pidwait` only become candidates at command positions: line starts, after separators (`;` `&` `|` `(` `{` `` ` `` `!`), after shell keywords (`if` `while` `until` `then` `else` `do`), after prefix wrappers (`sudo` `command` `time` `timeout` `nice` `env` `nohup` `stdbuf` `ionice`), and after assignment prefixes. Mentions inside quotes and examples inside heredoc documents are not judged.
2. **Pattern extraction.** For each candidate, options are parsed against the procps option table (value-taking shorts `-u -U -g -G -P -s -t -F -N -d -L` and their long forms swallow their values), the first positional argument is the pattern, and the pattern is matched as a regular expression against the full command text. A hit is denied.
3. **Script heredocs.** A heredoc body written into a script file (`.sh` and friends, or explicitly run by `bash`/`python`/... later in the same command) is judged with the same rules, because the executing script can still match the tool shell's argv that holds the whole text.
4. **`-A` passes.** Calls carrying `-A` / `--ignore-ancestors` (procps-ng ≥ 4.0.3) are passed: ancestors are excluded, so a self-match cannot hurt.

Every denial names the offending pattern and four fixes, most-robust-first: anchor the target's command line (`pkill -f '^node server.js'`), add `-A`, the bracket trick with its failure condition, or bracketed `pgrep -af` + a separate `kill <PID>`.

## Measured quality

A 46-case matrix compares the guard's verdict against **real self-match behavior** (Linux, bash 5.2, procps-ng 4.0.4; PATH shims that kill nothing and walk the ancestor chain matching cmdlines with ERE, the same semantics as pkill): **30 hits, 0 false denials, 6 misses, 10 correct passes**. All six misses are documented boundaries: `ps|grep|xargs kill` chains, `eval`/`sh -c` nesting, variables expanded into the pattern, `xargs`-assembled invocations, POSIX character classes, and remote `ssh` (same problem on the remote box). For comparison, the whale-guard plugin's pkill rule scores 17 / 5 / 19 / 5 on the same matrix.

## Install

Requires DSH ≥ 0.2.2-rc.5 on Linux (harmless on macOS).

```sh
dsh plugin --profile web add dsh-pkill-guard
```

Verify: ask the agent to run `pkill -f "chrome-profile"; sleep 1` with nothing matching — the call must be refused with a reason naming four fixes.

Remove with `dsh plugin --profile web remove dsh-pkill-guard`.

There is no configuration: the guard is monotonic (deny-only), registers no tools, writes no files, and makes no network calls.

## Retirement

The root cause belongs upstream: command text should not live in process argv at all (passing it via an environment variable, stdin, or a temp file fixes every `-f` consumer at once), or the host should refuse the shape natively. When either lands upstream, this plugin retires; until then it is the stopgap for Linux sessions.

## Development

```sh
node --test        # 17 test blocks incl. the 46-case matrix expectations
npm pack --dry-run # inspect the published file list
```

Releases are tagged (`git tag v0.1.1 && git push --tags`); GitHub Actions publishes via npm OIDC trusted publishing with provenance.

## License

[MIT](./LICENSE) © iasiv5
