# pkill 自匹配守卫

拒绝那些 `pkill -f` / `pgrep -f` / `pidwait -f` 的模式能匹配到命令自身文本的 bash 调用，并按稳健程度给出四种改法。

## 机理

bash 工具以 `bash -c <命令文本>` 运行每条命令，整条命令就活在工具 shell 的进程参数里。`pkill -f` 按完整命令行匹配，procps 只排除 pkill 进程自己——模式只要能匹配命令文本，就会命中发起它的 shell。在复合命令里，执行的一瞬间 shell 被 SIGTERM，排在后面的命令全部不再执行；`pgrep` 则把自己算进结果（计数虚高），`pidwait` 可能永挂。macOS 的 BSD pgrep/pkill 默认排除全部祖先，不受影响；本插件在 macOS 上装了也无害（判定照跑，只是本来就不会自伤）。

## 行为

- 只检查 bash 工具的 `command` 参数，其余工具不受影响。
- 判定分两步：
  1. 先把命令文本遮罩成结构视图：引号内容、注释、heredoc 正文按字符占位，命令替换 `$()` 与反引号内部保持可见。只有在命令位置（行首、分隔符、shell 关键字如 `if`/`while`/`do`、前缀包装词如 `sudo`/`timeout`/`env`、赋值前缀之后）出现的 `pkill`/`pgrep`/`pidwait` 才是候选——引号里的提及、heredoc 文档里的示例都不算。
  2. 对每个候选按 procps 选项表解析出 `-f` 模式，把模式按正则语义去匹配命令原文全文。命中即拒绝。写进脚本文件再执行的 heredoc（`.sh` 等脚本扩展名，或随后被 `bash`/`python` 等显式执行）按同样的规则单独判一次。
- 带 `-A` / `--ignore-ancestors`（procps-ng ≥ 4.0.3）的调用直接放行：祖先链已被排除，模式命中也不危险。
- 拒绝理由里按稳健程度给出四种改法：锚定目标命令行开头；加 `-A`；方括号技巧（注明失效条件）；先方括号 `pgrep -af` 取 PID 再单独 `kill`。

## 已知边界

以下形态不判（静态分析不可达或低频），欢迎在 issue 里附真实案例：

- `ps aux | grep <词> | xargs kill` 的链路（grep 进程自匹配）。
- `eval "pkill -f x"`、`sh -c "pkill -f x"` 等嵌套 shell 里的调用。
- 变量展开出来的模式：`PAT=x; pkill -f "$PAT"`。
- `echo x | xargs pkill -f` 这类由 xargs 拼参数的调用。
- POSIX 字符类（`[[:alpha:]]`）等 ERE 与 JavaScript 正则语义不同的模式。
- 远端 `ssh host 'pkill -f x'`（远端 shell 命令行同样含模式文本，属同族问题）。
- heredoc 正文写入非脚本文件（`.md`、`.txt`）后原样保存的示例命令——判定为文档而非可执行体。

## 质量基线

46 例「守卫判定 vs 真实自匹配」对照矩阵（Linux / bash 5.2 / procps-ng 4.0.4，垫片不杀进程、沿祖先链按 ERE 匹配 cmdline，与 pkill 语义同构）：命中 30、误拒 0、漏判 6（全部在上列边界内）、正确放行 10。同一矩阵下，社区 whale-guard 的 pkill 规则为命中 17、误拒 5、漏判 19。

## 退役判据

根因在宿主：命令文本不该进进程参数（改经环境变量、stdin 或临时文件传递可一次修全部 `-f` 消费者），或宿主内置同类拒绝。两者任一在上游落地后，本插件按退役流程下线；在此之前它是 Linux 会话的过渡期防线。
