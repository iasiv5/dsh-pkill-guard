# pkill 自匹配守卫（dsh-pkill-guard）

[![npm](https://img.shields.io/npm/v/dsh-pkill-guard?label=npm)](https://www.npmjs.com/package/dsh-pkill-guard)
[![CI](https://img.shields.io/github/actions/workflow/status/iasiv5/dsh-pkill-guard/ci.yml?branch=main&label=CI)](https://github.com/iasiv5/dsh-pkill-guard/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/iasiv5/dsh-pkill-guard?label=License)](./LICENSE)
![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.2_%7C_0.3.0--rc.3_%7C_0.3.0--rc.4_verified-2563eb)

[English summary](#english-summary) · 中文

**DeepSeek Harness 的执行前守卫：`pkill` / `pgrep` / `pidwait -f` 的模式会匹配到命令自身的 bash 调用，在派发前被拒绝，拒绝理由说清后果并给出四种改法。**

## 为什么

bash 工具以 `bash -c <命令文本>` 运行每条命令，整条命令就活在工具 shell 的进程参数里。Linux 上 `pkill -f` 按完整命令行匹配，procps 只排除 pkill 进程自己——模式只要出现在命令文本里，就会命中发起它的 shell。复合命令里 shell 被当场 SIGTERM，排在后面的命令全部不执行；`pgrep -f` 把 shell 算进计数；`pidwait -f` 可能永挂。macOS 不受影响（BSD 版默认排除全部祖先），装了也无害。

这个坑真实且高频：一位开发者扫描 425 个 Claude Code 会话，579 次 pkill 调用里 **391 次以自杀收场**（exit 144），一个会话连续 89 次（[anthropics/claude-code#93607](https://github.com/anthropics/claude-code/issues/93607)）。模型在会话内学不会这个技巧；只有执行前拒绝能让下一次调用立刻生效。

## 判定方式

1. **结构视图。** 命令文本被遮罩：引号内容、注释、heredoc 正文按字符占位（长度不变），命令替换 `$()` 与反引号内部保持可见。`pkill` / `pgrep` / `pidwait` 只有出现在命令位置才是候选：行首、分隔符（`;` `&` `|` `(` `{` `` ` `` `!`）之后、shell 关键字（`if` `while` `until` `then` `else` `do`）之后、前缀包装词（`sudo` `command` `time` `timeout` `nice` `env` `nohup` `stdbuf` `ionice`）之后、赋值前缀之后。引号里的提及、heredoc 文档里的示例不算。
2. **模式解析。** 对每个候选按 procps 选项表解析（带值短选项 `-u -U -g -G -P -s -t -F -N -d -L` 及长选项把值一并吞掉），第一个位置参数即模式，模式按正则语义匹配命令原文全文。命中即拒绝。
3. **脚本 heredoc。** heredoc 正文写入脚本文件（`.sh` 等，或同命令随后被 `bash`/`python` 等显式执行）时按同样规则单独判——执行时那份文本仍活在工具 shell 的命令行里。
4. **`-A` 放行。** 带 `-A` / `--ignore-ancestors`（procps-ng ≥ 4.0.3）的调用直接放行：祖先链已被排除，模式命中也不危险。

只检查 bash 工具的 `command` 参数，其余工具不受影响。每条拒绝理由点出命中的模式，并按稳健程度给出四种改法：锚定目标命令行（`pkill -f '^node server.js'`）、加 `-A`、方括号技巧（注明失效条件）、方括号 `pgrep -af` 取 PID 后单独 `kill <PID>`。

## 质量基线

46 例「守卫判定 vs 真实自匹配」对照矩阵（Linux、bash 5.2、procps-ng 4.0.4；垫片不杀进程，沿祖先链以 ERE 匹配 cmdline，与 pkill 语义同构）：**命中 30、误拒 0、漏判 6、正确放行 10**。同一矩阵下 whale-guard 的 pkill 规则为 17 / 5 / 19 / 5。矩阵期望编码在 `node --test` 的 17 个测试块里。

## 已知边界

以下形态不判（静态分析不可达或低频），欢迎在 issue 里附真实案例：

- `ps aux | grep <词> | xargs kill` 的链路（grep 进程自匹配）。
- `eval "pkill -f x"`、`sh -c "pkill -f x"` 等嵌套 shell 里的调用。
- 变量展开出来的模式：`PAT=x; pkill -f "$PAT"`。
- `echo x | xargs pkill -f` 这类由 xargs 拼参数的调用。
- POSIX 字符类（`[[:alpha:]]`）等 ERE 与 JavaScript 正则语义不同的模式。
- 远端 `ssh host 'pkill -f x'`（远端 shell 命令行同样含模式文本，属同族问题）。
- heredoc 正文写入非脚本文件（`.md`、`.txt`）后原样保存的示例命令——判定为文档而非可执行体。

## 安装

要求 DSH ≥ 0.2.2-rc.5，Linux（macOS 上无副作用）。

```sh
dsh plugin --profile web add dsh-pkill-guard
```

卸载：`dsh plugin --profile web remove dsh-pkill-guard`。

无配置项：守卫只做单调拒绝，不注册工具、不写文件、不发网络请求。

## 验证

- 2026-12-15，生产 Web 实例（DSH 0.3.0-rc.2）：agent 执行自匹配的 `pgrep -f` 调用，被守卫拒绝，拒绝理由列出上述四种改法。
- 2026-12-16，生产 Web 实例（DSH 0.3.0-rc.3）：agent 执行复合命令中的自匹配 `pkill -f "bin.js pinsrc3"`，被守卫拒绝并逐条列出锚定开头 / `-A` / 方括号 / 先 `pkill -af` 取 PID 四种改法。
- 2026-12-18，生产 Web 实例（DSH 0.3.0-rc.4）：agent 实弹执行自匹配 `pkill -f` 探针，执行体被守卫 SIGTERM 终止，拦截在 rc.4 上继续生效。
- 仓库测试：`node --test` 全绿（17 个测试块）。

## 退役判据

根因在宿主：命令文本不该进进程参数（改经环境变量、stdin 或临时文件传递，可一次修好所有 `-f` 消费者），或宿主内置同类拒绝。任一在上游落地后本插件退役；在此之前它是 Linux 会话的过渡期防线。

## 开发

```sh
node --test        # 测试（含 46 例矩阵期望与展示契约守卫）
npm pack --dry-run # 核对发布文件清单
```

发版走 tag（`git tag v0.1.2 && git push --tags`），GitHub Actions 经 npm OIDC Trusted Publishing 发布并带 provenance；tag 必须与 `package.json` 版本一致，否则发布步骤直接失败。

## 许可

[MIT](./LICENSE) © iasiv5

---

## English summary

A pre-execution guard for DeepSeek Harness. Bash commands whose `pkill`, `pgrep` or `pidwait -f` pattern would match the command itself are refused before dispatch; the reason names the consequence plus four working fixes, most robust first.

On Linux the bash tool runs each command as `bash -c <command text>`, so the command text lives in the tool shell's argv. `pkill -f` matches full command lines and procps excludes only the pkill process itself, so any pattern that appears in the command text can kill the shell that launched it. The guard reads the command as a structure view (quotes, comments and heredoc bodies masked), extracts the pattern by procps option rules, and matches it as a regex against the full command text. Calls with `-A` / `--ignore-ancestors` pass. Only the bash tool's `command` argument is judged.

On a 46-case matrix against real self-match behaviour it scores 30 hits, 0 false denials, 6 misses (documented boundaries) and 10 correct passes. Install with `dsh plugin --profile web add dsh-pkill-guard` on DSH ≥ 0.2.2-rc.5 (Linux; harmless on macOS). It has no configuration, registers no tools, writes no files and makes no network calls. It is verified on DSH 0.3.0-rc.2, and it retires once the root cause (command text in process argv) is fixed upstream.
