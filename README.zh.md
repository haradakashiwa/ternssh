<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/public/logo-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="web/public/logo-light.png" />
    <img src="web/public/logo-light.png" alt="ternssh logo" width="96" height="93" />
  </picture>
</p>

<h1 align="center">ternssh</h1>

<p align="center">
  基于 Cloudflare 的 SSH 工作台<br />
  可拖拽仪表盘 · 终端 · SFTP · 状态监控
</p>

<p align="center">
  <a href="LICENSE">GPL-3.0-or-later</a>
  ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/haradakashiwa/ternssh-cloudflare-workers-template">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" />
  </a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/preview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/preview-light.png" />
    <img src="docs/preview-light.png" alt="ternssh 仪表盘预览" width="1024" />
  </picture>
</p>

---

**ternssh** 是一款运行在 Cloudflare Edge 上的 SSH 管理工具。完整文档见 **[文档](https://ternssh.com/docs/home)**。

## 部署

### Docker 一键启动

使用预构建镜像（推荐）：

```bash
docker run -d \
  --name ternssh \
  -p 8787:8787 \
  -v ternssh-data:/app/.wrangler \
  --restart unless-stopped \
  ghcr.io/haradakashiwa/ternssh:latest
```

或使用 Docker Compose：

```bash
docker compose -f docker-compose.ghcr.yml up -d
```

从源码构建：

```bash
docker compose up -d --build
```

启动后访问 http://localhost:8787。如需启用 Cloudflare Access 认证，可添加环境变量 `ACCESS_TEAM_DOMAIN` 与 `ACCESS_AUD`。

### Cloudflare Workers

详见 [部署指南](https://ternssh.com/docs/deployment)。

## Cloudflare Tunnel

通过 Cloudflare Tunnel 发布的服务器（即用 `cloudflared access ssh --hostname <host>` 连接的那种）可以选择 **Cloudflare Tunnel** 连接方式添加。主机填写 Tunnel 的公网主机名，端口由 Tunnel 的 ingress 规则决定。如果该主机名受 Cloudflare Access 保护，请在 Zero Trust 中创建 Service Token，在该应用的策略中以 **Service Auth** 放行它，并在服务器设置中填写 Client ID 和 Client Secret。不支持浏览器登录和 WARP 私有网络路由。升级时请执行 D1 迁移 `0011_cloudflare_tunnel.sql`。

## MCP 接入

从「添加组件」加入「MCP 接入」卡片，选择服务器并点击「确认授权」。每次确认都会替换工作区的整份名单。所有已配对客户端共享当前名单。「结束本次授权」会清空名单，移除卡片后可重新添加以继续管理。

在卡片设置中复制接入地址并创建专用令牌，将令牌保存到客户端的安全环境变量 `TERNSSH_MCP_TOKEN`。将下面示例地址替换为卡片显示的地址，即可在 Codex 注册。

```sh
codex mcp add ternssh --url https://your-ternssh.example/mcp --bearer-token-env-var TERNSSH_MCP_TOKEN
```

**升级后已有配对仍为只读。** 默认只能通过 `list_authorized_servers` 查询已确认服务器的标识和显示名。每个客户端应使用独立令牌，可在卡片设置中单独撤销。

需要操作时，先在网页终端核验 SSH 主机指纹，在名单中为目标服务器勾选 SSH 操作并确认，再勾选「允许此新配对执行 SSH 操作」创建新令牌。所有操作令牌共享当前和后续明确开启操作的服务器。地址、端口、登录账号、连接方式或可信指纹变化后，原授权失效。遇到指纹不匹配时，应通过独立渠道核验指纹，在网页终端确认后重新授权。

- [固定诊断、长任务和输出续读](docs/mcp-job-output.md)支持按 stdout 或 stderr 查看末尾、查询状态和取消任务。
- [文件传输](docs/mcp-file-transfers.md)使用同一配对和本机 Node.js 工具，在 SSH 账户的专用目录上传、下载和替换文件。
- [Linux 隔离工作目录](docs/mcp-workspace.md)需要按主机单独开启，运行环境不满足要求时拒绝执行。
- [自定义主机命令](docs/mcp-command-batches.md)需要在 Mac 上逐批核对原文并通过 Touch ID 签名。实例未配置审批公钥指纹时，默认禁止执行。

升级前备份 D1，按顺序执行尚未应用的迁移至 `0017_mcp_workspace_leases.sql`。若迁移中断，先核对迁移记录和备份，在副本上验证恢复，避免重复执行已成功的迁移。回滚前先取消任务并核对远端结果、结束授权、撤销操作令牌、移除审批指纹，保留升级后的数据库。详见[升级与回滚说明](docs/mcp-operations.md#upgrade-and-rollback)。远程客户端应通过 HTTPS 访问 `/mcp`。若 Cloudflare Access 等上游代理也保护 `/mcp`，客户端除了发送 TernSSH MCP 令牌，还需要通过代理的身份验证。

## 桌面客户端

[**ternssh desktop**](https://github.com/haradakashiwa/ternssh-desktop) 是 ternssh 的原生桌面客户端，支持 macOS 和 Windows：SSH 终端与服务器管理工具，界面为原生 UI，没有 WebView。

- **本机即可使用**：不添加站点也能管理服务器和本地终端，凭据存在系统钥匙串。
- **与站点同步**：添加 ternssh 站点后，站点上的服务器、分组和快捷指令出现在独立的标签里，在客户端的修改会写回站点。站点受 Cloudflare Access 保护时，会弹出登录窗口，也可以使用服务令牌。
- **所有连接都从本机发起**：站点只用来同步 SSH 信息，不经它转发流量。
- 多标签终端、SFTP 与文件编辑器、快捷指令、服务器状态实时监控、托盘与全局快捷键。

<p align="center">
  <img src="https://raw.githubusercontent.com/haradakashiwa/ternssh-desktop/main/docs/screenshot-server.png" alt="ternssh desktop" width="1024" />
</p>

### 下载

在 [Releases](https://github.com/haradakashiwa/ternssh-desktop/releases/latest) 下载最新版本：

| 系统 | 文件 |
|---|---|
| macOS（Apple 芯片与 Intel） | `ternssh-<版本>-macos-universal.dmg` |
| Windows x64 | `…-windows-amd64-setup.exe`（安装包）或 `…-windows-amd64-portable.zip`（免安装） |
| Windows ARM64 | `…-windows-arm64-setup.exe` 或 `…-windows-arm64-portable.zip` |

安装包没有开发者证书签名：macOS 首次打开时请右键应用选「打开」；Windows 若出现 SmartScreen 提示，点「更多信息」→「仍要运行」。同步站点需要较新版本的 ternssh（客户端需要从站点获取服务器凭据）。
