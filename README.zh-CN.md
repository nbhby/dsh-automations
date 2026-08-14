# dsh-automations（DIY：Codex 风格自动化）

> [English](README.md)

参考 Codex Automations 的规则引擎插件，部署在 DSH 宿主组合中，**重启后自动生效**（含设置页 UI），规则与配置持久化到 `~/.dsh/automations.json`。

## 功能

| 能力 | 说明 |
|---|---|
| GitHub 事件触发 | webhook：`POST /api/automations/webhook`（GitHub 仓库设置 → Webhooks → 本机地址经隧道暴露）；可按事件 / 仓库 / 标签过滤 |
| API 轮询 | 规则开启 `poll` 后每 N 分钟拉取仓库新 issue（本地收不到 webhook 时的备选通道，公共仓库无需 Token） |
| cron 定时 | 5 段表达式（`*` `*/n` `a-b` `a,b`），每 30 秒评估 |
| 本地文件变化 | 定期（默认 60 分钟，可配）轮询目录，指纹对比（大小 + mtime）检测新增/修改/删除，有变化才派发；`include` 支持 `*` 通配（逗号分隔多个模式，按文件名匹配） |
| 工作目录 | 规则可选 `cwd`：派发时优先选择工作区匹配的 live 会话作为父（子 agent 继承其工作区），模板变量 `{{cwd}}` |
| 自动派发 | 命中规则 → `subagents.start('spawn')` 派发子 agent 执行模板任务（继承父会话组合/模型/工作区），超时可配 |
| 只读模式 | 规则可选 `readOnly`：子 agent 仅可读（read/glob/grep/web_search），适合巡检/报告类任务 |
| 并发抑制 | 同一条规则同时只跑一个运行；到点时若上一运行未结束，记录为 `skipped (overlap)` |
| 结果回写 | `report: true` + 已配置 Token → 执行结果自动评论到 GitHub issue/PR |
| 持久化 | 规则 / GitHub 配置 / **运行历史** / 文件指纹快照持久化到 `~/.dsh/automations.json`，重启不丢 |
| 双控制面 | 设置页（GUI）+ Agent 对话工具 `automation_manage`（列出/增删/启停/手动触发/看历史），底层是同一组 JSON API |
| 运行历史 | 最近 100 条（持久化）：触发源 / 状态 / 摘要 / 子会话 id / 错误 |
| 设置页 | GUI 设置 → 自动化（settings.section）；数据经同源 JSON API |

## 管理 API（JSON）

```
GET  /api/automations/state
POST /api/automations/rule               # { name, triggerType: github|cron|file, event?, repo?, label?, poll?, pollIntervalMin?, cron?, dir?, include?, intervalMin?, cwd?, readOnly?, template, report?, timeoutMinutes? }
POST /api/automations/rule/:id/remove
POST /api/automations/rule/:id/toggle    # { enabled }
POST /api/automations/rule/:id/run
POST /api/automations/github             # { token?, repo? }
POST /api/automations/runs/clear
```

模板变量：`{{repo}} {{number}} {{title}} {{body}} {{labels}} {{actor}} {{htmlUrl}} {{headRef}} {{baseRef}} {{commentBody}} {{dir}} {{changes}} {{changeCount}} {{cwd}} {{now}} {{date}} {{time}}`（`{{changes}}` 为 file 触发的变化清单，每行 `[added|changed|deleted] 相对路径`）

## 安装 / 卸载（一键，官方机制优先）

```
powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1          # 安装
powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -Remove  # 卸载
```

脚本自动完成（不硬编码任何用户名路径，任意 Windows 用户可用）：

1. 自动定位 `dsh` CLI（PATH → npx 缓存通配 → 当前 git clone checkout）与 `pnpm`（PATH → corepack → `npm install -g pnpm` 到用户目录，无需管理员）；
2. `npm pack` 打包成本地 tarball，再 `dsh plugin --profile web add <tarball>`——tarball 会让 pnpm 把包复制进 profile 的 `.pnpm` 虚拟 store（直接 `add <目录>` 只会 symlink 源目录，Node 解析符号链接后找不到 `@deepseek-ai/*` 依赖）；
3. 包内的 bundle 声明（`dsh.bundle.patch` → `cordis.patch.yml`）自动挂载 `automations` 行到 `dsh.profile.bundles`；
4. 找不到 `dsh`/`pnpm` 时回退为手动拷贝 + 用户 patch 行（`-UseFallback` 强制回退）。

**两种部署方式都支持**（npx 启动 / git clone 源码 checkout——模块解析锚点相同，都是 DSH 每次启动自动修复的 `profiles/node_modules` 依赖闭包）：

```
# npx 部署（默认，自动检测 CLI）
powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1

# git clone 部署：在 deepseek-harness checkout 目录里运行
powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -DshBin pnpm-dsh

# 或直接指定 CLI 入口
powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -DshBin C:\path\to\dsh\lib\bin.js
```

发布到 GitHub 后也可直接：

```
dsh plugin --profile web add github:<你的用户名>/dsh-automations#v0.3.0
```

**之后必须重启 dsh web**（关闭启动器窗口 → 重新运行 启动DSH.bat）。

## 已知限制

- webhook 无 HMAC 签名校验（本地部署需自行保证入口可信；建议经 ngrok 等隧道并接受该风险）
- 规则/配置在内存 + 磁盘（`~/.dsh/automations.json`），进程内热改即时保存；停止插件后不触发
- 动态插件版（`auto-2`，会话内 cordis 实验）与本版并存时 webhook 路径相同；重启后动态版消失、本版接管

## 致谢

- **[titanwings/dsh-automation](https://github.com/titanwings/dsh-automation)**：本插件设计上借鉴了它的多个关键理念——durable 运行历史模型（定义快照、终态状态、重叠跳过）、无人值守运行的显式权限边界（只读 vs 工作区写、fail-closed 审批）、以及面向 Agent 的管理工具。两个项目都独立遵循 *Codex Scheduled tasks* 的产品模式（每次运行使用全新 Agent vs 回到原聊天）；本插件把触发模型扩展到了 GitHub 事件（webhook + 轮询）、cron 与本地文件变化，并支持把结果回写到 GitHub。
- **Codex（OpenAI）**：启发两个项目的产品模式（Automations）。仅作模式参考，无代码复制。
