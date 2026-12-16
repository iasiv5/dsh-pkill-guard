# AGENTS.md — dsh-pkill-guard 仓约

bash 执行前守卫插件：拦下 `pkill` / `pgrep` / `pidwait -f` 模式会匹配到命令自身的调用，拒绝理由给出四种改法（按稳健程度排序）。

## 守卫红线（改代码前必读）

- **守卫是单调的**：只做拒绝，不注册工具、不写文件、不发网络请求；改任何"顺手加个功能"的念头先对照这一条。
- 只检查 bash 工具的 `command` 参数；`-A` / `--ignore-ancestors` 调用直接放行（procps-ng ≥ 4.0.3）。
- 已知边界（不判形态）见 README「已知边界」：`ps|grep|xargs kill` 链路、`eval`/`sh -c` 嵌套、变量展开模式、xargs 拼参、POSIX 字符类、远端 ssh、文档类 heredoc。新增边界必须先入 README 再改判定。

## 测试与验证

- `node --test`（22 块全绿，含 46 例「守卫判定 vs 真实自匹配」矩阵期望：命中 30 / 误拒 0 / 漏判 6 / 放行 10）。
- `test/package-shape.test.mjs` 守展示契约：顶层 `icon` / `./icon` / `./locale/*.json` 导出、zh/en 键对齐、图标 36px 无底板自包含 SVG、README 中文在前英文在后（家族口径，同 dsh-sidebar-pins）。
- 活体验证：让 agent 跑自匹配的 `pgrep -f`，应被拒绝且理由含四种改法（2026-12-15 于生产 Web 实例 0.3.0-rc.2 实证）。

## 展示面（家族样式）

- `locale/zh.json` / `en.json`：`meta.title` 带包名括号（如 `pkill 自匹配守卫（dsh-pkill-guard）`）；**无 `meta.detail`**——详情页回落到 README。
- README：中文为主 + 末尾 English summary；徽章 = CI / npm / License / DSH verified（只记实测过的版本）。
- 勿与 dsh-sidebar-pins 的 AGENTS.md 口径混用：两仓存储/机制无关，仅家族样式共享。

## 发版

- bump `package.json` → 提交 → `git tag v<版本> && git push origin v<版本>`（tag 必须与版本一致）。`release.yml` 先校验 tag 与版本一致（不一致发布步骤直接失败），再 `node --test` → OIDC publish（provenance）。
- 信任关系：npm Trusted Publisher 绑定 `iasiv5/dsh-pkill-guard` 的 `release.yml`（0.1.1 起生效）。
