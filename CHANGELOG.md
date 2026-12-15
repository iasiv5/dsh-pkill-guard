# Changelog

## 0.1.2 (2026-12-15)

- 家族样式：新增 36×36 图标 `icon.svg`（蓝色守卫盾 + 青色 shell 提示符），顶层 `icon`、`./icon` 与 `./locale/*.json` 导出就位。
- locale 标题带包名（`pkill 自匹配守卫（dsh-pkill-guard）`），移除 `meta.detail`：详情页回落到 README。
- README 改为中文为主 + 末尾 English summary，徽章换成家族的 CI / npm / License / DSH verified；合并原 `README.zh-CN.md` 与 `docs/DETAIL.md`，两者删除。
- package.json：中文描述、顶层 `icon`、`./package.json` 导出；`files` 补齐 README 与 LICENSE，去掉 `docs`。
- `release.yml`：tag 必须与 `package.json` 版本一致，否则发布步骤失败。
- 新增 `test/package-shape.test.mjs`，守护展示契约（导出、locale 对齐、图标、README 结构）。

## 0.1.1 (2026-12-15)

- 切换到 GitHub Actions OIDC Trusted Publishing（`release.yml` 打 tag 即发，无需 token，带 provenance）。

## 0.1.0 (2026-12-15)

首发。执行前拒绝 `pkill` / `pgrep` / `pidwait -f` 模式会匹配到命令自身文本的 bash 调用。

- 结构视图判定：引号内容、注释、heredoc 正文按字符遮罩；`$()` 与反引号内部保持可见；只认命令位置（行首、分隔符、shell 关键字、包装词、赋值前缀之后）。
- 模式按 procps 选项表解析：带值短选项（`-u -U -g -G -P -s -t -F -N -d -L`）与长选项把值一并吞掉；`--` 后取模式。
- `-A` / `--ignore-ancestors` 调用直接放行。
- 写进脚本文件再执行的 heredoc 正文单独判定；文档类 heredoc（`.md`/`.txt`）放行。
- 拒绝理由按稳健程度给出四种改法：锚定、`-A`、方括号技巧、方括号 `pgrep -af` + 单独 `kill`。
- 46 例真实语义对照矩阵：命中 30、误拒 0、漏判 6（全部为已记录边界）、正确放行 10。
