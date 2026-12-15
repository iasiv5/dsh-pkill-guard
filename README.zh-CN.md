# dsh-pkill-guard

[![npm version](https://img.shields.io/npm/v/dsh-pkill-guard?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/dsh-pkill-guard)
[![CI](https://img.shields.io/github/actions/workflow/status/iasiv5/dsh-pkill-guard/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/iasiv5/dsh-pkill-guard/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-4c1?style=flat-square)](./LICENSE)
[![powered by dsh](https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

**DeepSeek Harness 的执行前守卫：`pkill` / `pgrep` / `pidwait -f` 的模式会匹配到命令自身的 bash 调用，在派发前被拒绝，拒绝理由说清后果并给出四种改法。**

English documentation in [README.md](./README.md)。

## 为什么

bash 工具以 `bash -c <命令文本>` 运行每条命令，整条命令就活在工具 shell 的进程参数里。Linux 上 `pkill -f` 按完整命令行匹配，procps 只排除 pkill 进程自己——模式只要出现在命令文本里，就会命中发起它的 shell。复合命令里 shell 被当场 SIGTERM，排在后面的命令全部不执行；`pgrep -f` 把 shell 算进计数；`pidwait -f` 可能永挂。macOS 不受影响（BSD 版默认排除全部祖先），装了也无害。

这个坑真实且高频：一位开发者扫描 425 个 Claude Code 会话，579 次 pkill 调用里 **391 次以自杀收场**（exit 144），一个会话连续 89 次（[anthropics/claude-code#93607](https://github.com/anthropics/claude-code/issues/93607)）。模型在会话内学不会这个技巧；只有执行前拒绝能让下一次调用立刻生效。

## 判定方式

1. **结构视图。** 命令文本被遮罩：引号内容、注释、heredoc 正文按字符占位（长度不变），命令替换 `$()` 与反引号内部保持可见。`pkill` / `pgrep` / `pidwait` 只有出现在命令位置才是候选：行首、分隔符（`;` `&` `|` `(` `{` `` ` `` `!`）之后、shell 关键字（`if` `while` `until` `then` `else` `do`）之后、前缀包装词（`sudo` `command` `time` `timeout` `nice` `env` `nohup` `stdbuf` `ionice`）之后、赋值前缀之后。引号里的提及、heredoc 文档里的示例不算。
2. **模式解析。** 对每个候选按 procps 选项表解析（带值短选项 `-u -U -g -G -P -s -t -F -N -d -L` 及长选项把值一并吞掉），第一个位置参数即模式，模式按正则语义匹配命令原文全文。命中即拒绝。
3. **脚本 heredoc。** heredoc 正文写入脚本文件（`.sh` 等，或同命令随后被 `bash`/`python` 等显式执行）时按同样规则单独判——执行时那份文本仍活在工具 shell 的命令行里。
4. **`-A` 放行。** 带 `-A` / `--ignore-ancestors`（procps-ng ≥ 4.0.3）的调用直接放行：祖先链已被排除，模式命中也不危险。

每条拒绝理由点出命中的模式，并按稳健程度给出四种改法：锚定目标命令行（`pkill -f '^node server.js'`）、加 `-A`、方括号技巧（注明失效条件）、方括号 `pgrep -af` 取 PID 后单独 `kill <PID>`。

## 质量基线

46 例「守卫判定 vs 真实自匹配」对照矩阵（Linux、bash 5.2、procps-ng 4.0.4；垫片不杀进程，沿祖先链以 ERE 匹配 cmdline，与 pkill 语义同构）：**命中 30、误拒 0、漏判 6、正确放行 10**。六例漏判全部是已记录边界：`ps|grep|xargs kill` 链路、`eval`/`sh -c` 嵌套、变量展开模式、`xargs` 拼参、POSIX 字符类、远端 `ssh`（远端机器上的同族问题）。同一矩阵下 whale-guard 的 pkill 规则为 17 / 5 / 19 / 5。

## 安装

要求 DSH ≥ 0.2.2-rc.5，Linux（macOS 上无副作用）。

```sh
dsh plugin --profile web add dsh-pkill-guard
```

验证：让 agent 跑 `pkill -f "chrome-profile"; sleep 1`（没有同名进程在跑）——调用应被拒绝，理由里给出四种改法。

卸载：`dsh plugin --profile web remove dsh-pkill-guard`。

无配置项：守卫只做单调拒绝，不注册工具、不写文件、不发网络请求。

## 退役判据

根因在宿主：命令文本不该进进程参数（改经环境变量、stdin 或临时文件传递，可一次修好所有 `-f` 消费者），或宿主内置同类拒绝。任一在上游落地后本插件退役；在此之前它是 Linux 会话的过渡期防线。

## 开发

```sh
node --test        # 17 个测试块，含 46 例矩阵的期望
npm pack --dry-run # 核对发布文件清单
```

发版走 tag（`git tag v0.1.1 && git push --tags`），GitHub Actions 经 npm OIDC Trusted Publishing 发布并带 provenance。

## 许可

[MIT](./LICENSE) © iasiv5
