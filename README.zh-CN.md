<div align="center">

<img src="docs/assets/logo.png" alt="Browsewright Runner logo" width="110" />

# Browsewright Runner

**把任意网页变成带 Schema 的 REST API、Cron 工作流或多账号 Browser MCP——自带实时画面与人工接管，数据完全留在本地。**

[![Latest release](https://img.shields.io/github/v/release/Yuikij/browsewright-runner)](https://github.com/Yuikij/browsewright-runner/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Docker](https://img.shields.io/docker/v/yuimax/browsewright-runner?label=docker&logo=docker)](https://hub.docker.com/r/yuimax/browsewright-runner)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-6366f1)

[English](README.md) | 简体中文

<img src="docs/assets/screenshot-dashboard.png" alt="Browsewright Runner 仪表盘" width="880" />

</div>

## Browsewright Runner 是什么？

Browsewright Runner 是 Browsewright 的本地执行节点。它在你自己的机器或服务器上运行基于
[Playwright](https://playwright.dev) 的浏览器自动化任务，登录态和数据全部保存在
本地，并提供一套 Web UI 和 API 来管理一切。

- **第三方 Agent 接入** —— 通过 MCP 调用已发布的自动化、诊断失败、调整计划。
- **可选 AI 生成脚本** —— 描述一条测试用例，LLM Agent 会在真实页面上逐步探索，
  最终产出可回放的自动化脚本。兼容任何 OpenAI 风格的 API。
- **本地 Web UI** —— 项目、测试用例、任务、实时运行、产物，全部在浏览器里管理。
  内置中英双语界面，顶栏一键切换。
- **登录态管理** —— 从真实浏览器会话采集 cookies + localStorage 并注入到自动化
  运行中，让脚本直接跳过登录墙。
- **任务与调度** —— 把用例组织成任务、按计划触发，每次运行都有完整历史记录。
- **数据表与知识库** —— 用表格数据参数化运行，为 Agent 注入领域知识。
- **运行与产物** —— 截图、HTML 报告，运行过程中还能实时观看浏览器画面。
- **独立或联网** —— 可完全独立运行；也可以用设备令牌注册到 Browsewright Cloud。
- **适合自托管** —— 可选的登录认证、多用户，以及敏感数据的静态加密。

## 为什么选择 Browsewright？

大多数浏览器 Agent 工具要么每次运行都让大模型一步步截图盲点（慢、脆、烧 Token），要么只支持单一浏览器会话。Browsewright Runner 把 **AI 探索** 与 **可复用的确定性执行** 结合在了一起：

| 能力 | Browsewright Runner | Playwright / DevTools MCP | Browser Use / Stagehand | n8n / Zapier |
| --- | --- | --- | --- | --- |
| **把任意网页变成带 Schema 的 REST API**（含 `Idempotency-Key`） | ✅ 原生内置 | ❌ 不支持 | ❌ 需自行封装 | ⚠️ 仅调已有 HTTP 接口 |
| **多账号隔离与无感热切换**（`list_auth_profiles` / `use_auth_profile`） | ✅ 零重登热切换 | ⚠️ 单一浏览器 Profile | ⚠️ 需手写上下文隔离 | ❌ 无浏览器登录态管理 |
| **确定性回放**（沉淀后执行零 LLM 步进成本） | ✅ AI 探一次 → 固定脚本回放 | ❌ 每步都靠 LLM 驱动 | ⚠️ 持续调用 LLM / 部分缓存 | ✅ 确定性节点 |
| **实时画面 + 一键人工 `Take Over` 接管**（过 2FA/登录） | ✅ 内置 `/live/...` 实时流 | ❌ 不支持 | ⚠️ 依赖外接 VNC / 云端 | ❌ 不支持 |
| **HTTPS 远程 MCP（OAuth 2.1）**直连 ChatGPT / 远程 Agent | ✅ 内置 `/mcp/browser` + stdio | ⚠️ 以本地 stdio 为主 | ❌ 偏代码 SDK | ⚠️ 部分支持 |
| **Cron 定时调度、运行产物与 100% 本地自托管** | ✅ SQLite + 一行安装 / Docker | ❌ 无调度器 | ❌ 需自行搭建 | ✅ 支持自托管 |

## 实机演示视频

以下三个真实端到端案例均在本地 Browsewright Runner 上实机录制完成，可直接在线点击播放（同时保留 [`demo-media` Release](https://github.com/Yuikij/browsewright-runner/releases/tag/demo-media) 供下载 1080p 原片）。

### 案例 1 · 网页 → REST API

一句话让 Agent 探索页面、生成带参数校验的实时金价用例并发布为 REST API，在 Postman/Hoppscotch 里实时分屏调用。

https://github.com/user-attachments/assets/36aac693-97b3-47eb-a01d-38e94f993e8c

[English Video](https://github.com/user-attachments/assets/a35d98d0-cda8-47ed-bbd6-670b9c572462) · [YouTube (EN)](https://youtu.be/VJkiz53dg8w) · [下载 1080p MP4](https://github.com/Yuikij/browsewright-runner/releases/download/demo-media/case1-web-to-api-zh.mp4)

### 案例 2 · 跨站采集 → Notion + 定时

扫描 Show HN → 抓取 GitHub 仓库元数据 → 复用本地浏览器登录态直写 Notion 表单（零 API Key），并挂载每日 09:00 Cron。

https://github.com/user-attachments/assets/7aef8532-458c-49a5-bb4f-2459dcb8b741

[English Video](https://github.com/user-attachments/assets/d9ca9f8d-839e-4f2d-aebd-908651b1dc50) · [YouTube (EN)](https://youtu.be/f_ubzkWaAc4) · [下载 1080p MP4](https://github.com/Yuikij/browsewright-runner/releases/download/demo-media/case2-cross-web-notion-zh.mp4)

### 案例 3 · ChatGPT 自定义 MCP 多账号

用账号 A 创建 GitHub Issue，在同一条 `/live/...` 实时画面流上不断流切到账号 B 点赞回复，并支持一键 **Take Over** 人工接管。

https://github.com/user-attachments/assets/bcdecdaa-2b7c-47df-9d0a-bdcd7fe7b8cd

[English Video](https://github.com/user-attachments/assets/be215ef4-a3b1-4812-8260-646607bc6421) · [YouTube (EN)](https://youtu.be/Uvk7RpQrhRw) · [下载 1080p MP4](https://github.com/Yuikij/browsewright-runner/releases/download/demo-media/case3-chatgpt-multi-account-mcp-zh.mp4)

### Browser MCP 与实时画面（ChatGPT / 远程 Agent）

通过 HTTPS（例如 Cloudflare Tunnel）暴露 `/mcp/browser` 端点并开启内置 OAuth 2.1 配对，即可把 ChatGPT 或任意远程 MCP 客户端接到本地 Runner：

- **多账号隔离 Profile**：通过 `list_auth_profiles` 与 `use_auth_profile` 在已保存的浏览器登录态之间切换，不暴露密码与 Cookie。
- **不断流实时画面（`/live/...`）**：实时观看点击、填写与账号切换，右侧同步展示 **Agent Activity** 调用流。
- **人工接管 `Take Over`**：遇到登录、二次验证或需要人工核对时，一键接管鼠标与键盘。

<div align="center">
  <img src="docs/assets/screenshot-live-view.png" alt="Browsewright 暗色实时画面与 Take Over 接管" width="880" />
  <br />
  <sub>实时 <code>/live/...</code> 页面展示双账号 GitHub Issue 协作、琥珀色 <code>Takeover Active</code> 接管态与完整 16 步 MCP 调用日志。</sub>
</div>

<br />

<div align="center">
  <img src="docs/assets/screenshot-browser-mcp.png" alt="Browsewright Browser MCP OAuth 2.1 配置" width="880" />
  <br />
  <sub>设置页中的 <strong>Browser MCP &amp; Live View (OAuth 2.1)</strong>：内置 41 个工具、请求头脱敏、托管 Chromium 及已配对的 ChatGPT 客户端。</sub>
</div>

## 本地试用与 Agent 接入（开发版）

空工作区选择「试跑订单示例」。浏览器在本机核对三行订单，自动发布 `demo_orders`，生成 CSV 和 HTML 报告。计划默认暂停。已有工作区可以直接从「自动化」进入流程和执行记录，或在「结果」查找文件。请先登录再访问受保护的报告链接。

打开「连接 Agent」复制配置。在执行机上使用支持 stdio 的客户端，不用在 Runner 配置模型密钥。源码构建后，保持服务运行，在子模块目录按需选用下面一条命令。给客户端填写脚本绝对路径，将 `PROJECT_ID` 和 `RUN_ID` 换成实际编号。

```bash
node apps/server/dist/mcp/index.js
node apps/server/dist/mcp/index.js --inspect PROJECT_ID
node apps/server/dist/mcp/index.js --operate PROJECT_ID
node apps/server/dist/mcp/cli.js PROJECT_ID list
node apps/server/dist/mcp/cli.js PROJECT_ID diagnose '{"runId":"RUN_ID"}'
```

- 无参数时仅提供所有项目已经发布的业务工具。调用可能执行真实操作。
- `--inspect` 提供 `bw_status`、`bw_list` 和 `bw_diagnose`。可以让 Agent 找出需要处理的任务，查看失败步骤和证据类型。
- `--operate` 增加 `bw_schedule`。用 `bw_list` 返回的计划 ID 和 `updatedAt` 构造 `{"id":"…","expectedUpdatedAt":"…","action":"preview","dailyAt":"09:00"}`。预览按 Runner 时区计算。确认原计划可以替换后再使用 `reschedule`。暂停和恢复用 `pause`、`resume`，不传 `dailyAt`。冲突时重新读取，核对后再改。
- 本版打包的 Bash 启动器可用 `browsewright-runner mcp` 或 `browsewright-runner ops` 代替前两段命令。运维仅支持本机，默认地址 `http://127.0.0.1:8787`，可用 `BROWSEWRIGHT_BASE_URL` 修改。开启登录时单独设置 `BROWSEWRIGHT_TOKEN` 为有效会话值。只给可信客户端使用。模式仅限制客户端工具集，持有会话的程序仍可访问原有 HTTP 接口。

**可选 OCR**　安装 Tesseract 和相应语言包，把 `BROWSEWRIGHT_TESSERACT_BIN` 设为可执行文件绝对路径并重启 Runner。脚本可使用 `const { value } = await ai.readText({selector:"#total",format:"integer",language:"eng"})`。默认读取英文文本，中文需自行安装相应语言包。每次脚本执行最多 8 次，每块最多 200 万像素，识别进程超时 5 秒。未配置时返回 `OCR_DISABLED`，不会请求云模型。先用 DOM 读取可选中的文字，识别金额要交叉校验。

**可选 Shell**　设置 `BROWSEWRIGHT_SHELL_ENABLED=true` 并重启 Runner 后，工作区 Agent 可用 `bw_shell` 即时执行命令，脚本通过 `bw.shell(command, { host?, cwd?, timeoutMs? })` 回放。省略 `host` 时在 Runner 本机执行（Windows 使用 cmd，其他系统使用 sh）；指定 `host` 时沿用 Runner 服务用户的 OpenSSH 配置、密钥及 known_hosts。`cwd` 用于本机命令，远程目录用 `cd`。默认超时 30 秒，返回退出码、stdout、stderr、目标和耗时。命令输出各限制为 64 KiB。启用后请仅向可信工作区授权。

例如定义一个检查 frp 的脚本，URL 使用 `about:blank`、登录态留空，即可作为普通步骤加入任务：

```ts
const check = await bw.shell("systemctl is-active frpc", { host: "cms223" })
expect(check.exitCode).toBe(0)
expect(check.stdout.trim()).toBe("active")
```

可另外保存 `journalctl -u frpc -n 50 --no-pager` 检查脚本，任务中设为始终执行（`when: "always"`）。执行日志会记录命令的退出码和输出。

在设置中的「SSH 主机连接」填写 Linux/Unix 目标的地址、用户名和一次性使用的密码，连接并初始化会为该名称生成独立密钥、安装公钥并验证免密登录。Runner 不保存密码，连接配置、密钥和首次接受的主机指纹保存在 `DATA_DIR/ssh-hosts` 中。Docker 镜像内置 OpenSSH 和 sshpass，Linux/macOS 源码运行时可安装这两个工具以启用初始化；已有 SSH 别名仍可直接使用。Agent 可用 `bw_config(target: "ssh_hosts", action: "upsert", sshHost: { name, host, port, username, password })` 初始化连接，或用 `action: "list"` 查看已初始化连接，再将名称传给 `bw_shell` 或 `bw.shell`。

### 固定版本与独立授权

打开测试用例，单独运行最新脚本后展开「发布与版本」，核对输出再发布。任务、登录刷新和 API 将使用固定版本。回滚时保留历史。未发布的用例沿用最新脚本。

在「连接 Agent」下按用途签发 30 天凭据，在客户端设置 `BROWSEWRIGHT_AGENT_TOKEN`，可随时撤销。优先使用独立凭据。另有 `--propose PROJECT_ID` 用于提交待审脚本建议，`--published PROJECT_ID` 仅调用已固定且已开启 API 的工具。新版服务端按凭据校验项目与权限。登录关闭时不持有凭据的本机进程仍可访问原有 HTTP 接口。

计划错过执行时会提示核对，不会自动补跑。HTTP 调用可以附带 `Idempotency-Key`，在相同身份下重复发送同一请求可取回原成功结果。遇到 409 请先核对原操作。

## 快速开始

| 方式 | 平台 | 服务 / 开机自启 |
| --- | --- | --- |
| 安装脚本 | macOS、Linux、Windows | launchd / systemd / Windows 服务 |
| Docker | 任何 Docker 主机 | `--restart unless-stopped` |
| 源码安装 | 任意 | 可选，通过安装脚本 |

安装脚本会下载最新 release、安装依赖和浏览器、注册开机自启且崩溃自动重启的系统
服务，并启动 runner。如果机器上没有 Node.js 25+，会自动下载一份内置的 Node 运行时
到安装目录。启动后访问 `http://localhost:8787` 即可打开 Web UI。

### macOS

```shell
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | bash
```

安装到 `~/.browsewright-runner`，配置在 `~/.browsewright/runner.env`，注册 launchd 代理
（`com.browsewright.runner`），登录时启动、崩溃后自动重启。

### Linux

```shell
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | sudo bash
```

安装到 `/opt/browsewright-runner`，配置在 `/etc/browsewright/runner.env`，注册 systemd 服务
（`browsewright-runner`），开机自启。

### Windows（PowerShell，以管理员身份运行）

```powershell
irm https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File install.ps1
```

安装到 `C:\browsewright-runner`，通过 [WinSW](https://github.com/winsw/winsw) 注册原生
Windows 服务（`BrowsewrightRunner`），开机自启、崩溃重启、自动轮转日志。

### Docker

使用 Docker Compose（见仓库中的 `docker-compose.yml`）：

```shell
docker compose up -d
```

或直接 `docker run`：

```shell
docker run -d \
  --name browsewright-runner \
  --restart unless-stopped \
  --shm-size=2g \
  -p 8787:8787 \
  -v browsewright-data:/var/lib/browsewright \
  -e BROWSEWRIGHT_CONFIG_DIR=/var/lib/browsewright/config \
  -e BROWSEWRIGHT_CLOUD_URL=https://your-browsewright-cloud.example.com \
  -e BROWSEWRIGHT_DEVICE_TOKEN=<device-token> \
  yuimax/browsewright-runner:latest
```

Docker 部署推荐直接用 `BROWSEWRIGHT_CLOUD_URL` 和 `BROWSEWRIGHT_DEVICE_TOKEN` 环境变量完成
注册。也可以在容器内用绝对路径调用 CLI 助手：

```shell
docker exec -it browsewright-runner /opt/browsewright-runner/bin/browsewright-runner register \
  --token <device-token> \
  --cloud-url https://your-browsewright-cloud.example.com
docker restart browsewright-runner
```

### 安装脚本选项

```shell
# 固定安装某个版本：
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | sudo bash -s -- --version 0.9.1

# 从源码检出构建安装：
./install.sh --from-source

# 只安装文件，不注册服务：
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | sudo bash -s -- --no-service
```

```powershell
# Windows 对应命令：
powershell -ExecutionPolicy Bypass -File install.ps1 -Version 0.9.1
powershell -ExecutionPolicy Bypass -File install.ps1 -FromSource
powershell -ExecutionPolicy Bypass -File install.ps1 -InstallDir D:\my-browsewright
powershell -ExecutionPolicy Bypass -File install.ps1 -SkipService
```

## 界面一览

执行中心：运行历史、实时进度与产物：

<div align="center">
  <img src="docs/assets/screenshot-runs.png" alt="Browsewright Runner 执行中心" width="880" />
</div>

## 架构

```mermaid
flowchart LR
  subgraph runner["你的机器 / 服务器"]
    UI["Web UI<br/>(React + Vite)"] --- API["Runner 服务端<br/>(API + SQLite)"]
    API --> EX["脚本执行器<br/>(Playwright)"]
    EX --> BR["Chromium"]
  end
  BR --> SITES["目标网站"]
  API <-. "可选设备连接" .-> CLOUD["Browsewright Cloud"]
```

脚本、运行历史、登录态、LLM 配置——一切都保存在本地 SQLite 中。云端连接是可选
的，默认关闭。

## 服务管理

安装器会把 `browsewright-runner` 命令链接到 PATH（`/opt/homebrew/bin`、
`/usr/local/bin` 或 `~/.local/bin`），在 macOS 和 Linux 上直接管理服务：

```shell
browsewright-runner status     # 服务状态
browsewright-runner restart    # 重启服务
browsewright-runner stop       # 停止服务
browsewright-runner logs       # 跟踪日志
browsewright-runner enable     # 启用开机自启
browsewright-runner disable    # 禁用服务
browsewright-runner start      # 前台运行（不走服务）
```

系统原生工具也可以直接使用：

```shell
# Linux (systemd)
sudo systemctl status browsewright-runner
sudo journalctl -u browsewright-runner -f

# macOS (launchd)
launchctl print gui/$(id -u)/com.browsewright.runner
tail -f ~/.browsewright-runner/logs/runner.log
```

```powershell
# Windows (WinSW 服务)
Get-Service BrowsewrightRunner
C:\browsewright-runner\winsw\browsewright-service.exe status
Get-Content C:\browsewright-runner\logs\browsewright-service.out.log -Wait
```

## 升级

重新运行安装脚本即可。配置（`runner.env`）和数据会保留，应用文件被替换，服务自动
重启：

```shell
# macOS
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | bash

# Linux
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | sudo bash
```

```powershell
# Windows
powershell -ExecutionPolicy Bypass -File install.ps1
```

## 卸载

```shell
# macOS / Linux：移除服务和文件，保留配置与数据
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | sudo bash -s -- --uninstall

# 连配置和数据一起删除
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright-runner/main/install.sh | sudo bash -s -- --uninstall --purge
```

macOS 上不需要 `sudo`。

```powershell
# Windows：移除服务和应用文件，保留配置与数据
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall

# 连配置和数据一起删除
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall -Purge
```

## 认证与安全

认证默认关闭。要保护自托管的 runner，设置：

```shell
BROWSEWRIGHT_AUTH_ENABLED=true
BROWSEWRIGHT_ADMIN_USER=admin
BROWSEWRIGHT_ADMIN_PASSWORD=<strong-password>
```

生产环境中，当 `APP_ORIGIN` 不是 localhost 时，runner 会拒绝在未开启认证的情况下
启动，除非显式设置：

```shell
BROWSEWRIGHT_ALLOW_INSECURE_NO_AUTH=true
```

LLM 账号存储可以所有登录共享，也可以按用户隔离：

```shell
BROWSEWRIGHT_LLM_SCOPE=shared    # 默认
BROWSEWRIGHT_LLM_SCOPE=per_user  # 每个登录拥有自己的 LLM 配置和密钥
```

要对存储的 API Key、Git 凭据和浏览器登录态做静态加密，在首次写入前设置一个稳定
的服务端密钥：

```shell
BROWSEWRIGHT_SECRET_KEY=<strong-random-secret>
```

重启后保持同一个密钥。已有的明文数据仍可读取，但加密数据必须用同一密钥解密。
这个密钥是可选的：不配置时 runner 照常启动，新的敏感数据继续以明文存储以保持向后
兼容。如果已存在加密数据但密钥缺失或错误，runner 会继续运行，这些敏感值会被视为
暂不可用，直到恢复正确的密钥。

批量预置多个用户：

```shell
BROWSEWRIGHT_USERS=alice:password:admin,bob:password:user
```

## 开发

需要 Node.js 25+ 和 pnpm 10：

```shell
pnpm install
pnpm dev        # web UI + 服务端，监听模式
pnpm build      # 构建所有 workspace
pnpm start      # 运行构建产物中的服务端
```

## 发布

本仓库是 Browsewright Runner 的公开源码。发布产物打包为
`browsewright-runner-<version>.tar.gz`。

## 许可证

[MIT](LICENSE)
