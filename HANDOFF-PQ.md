# TernSSH 后量子 SSH 交接

基线：上游 `42f36f9564bb1e493c4535d81151b5071dfeddf5`，本地分支 `chatbox/cloudflare-mlkem`。独立源码归档，不含 Git 历史、依赖、构建缓存、真实数据库、SSH 测试密钥或任何账号凭据。

## 行为与代码

- 按 RFC 10042 实现 `mlkem768x25519-sha256`，优先于既有的 `curve25519-sha256`、`ecdh-sha2-nistp256`。不支持混合交换的服务端仍可在初次协商选择旧算法；选中混合后握手失败则关闭，不降级重连。主机密钥签名和指纹规则维持原样。
- `server/src/ssh/kex-mlkem768x25519.ts` 调用 Workers 原生 Web Crypto。共享密钥 K 是 SHA-256(ML-KEM secret || X25519 secret) 编成 SSH string。`session.ts` 接入握手和 `ssh_kex` WebSocket 消息，终端在成功认证后显示实际算法。
- Wrangler 默认配置、生产示例、生产生成脚本输出和一键部署模板均包含 `webcrypto_modern_algorithms`。不引入外部 SSH 网关，不改 Durable Object 或数据库架构。
- 仅保护 Worker 到 SSH 服务器这一段的密钥交换，不代表主机身份认证或浏览器到 Worker 链路已后量子化。

## 复测

首次在源码根目录分别安装根目录、server 和 web 的锁定依赖（`npm ci`）。Node.js 使用 24.13 或支持 ML-KEM Web Crypto 的更新版本。Windows PowerShell 示例：

```powershell
$env:TERNSSH_TEST_SSHD = 'C:/path/to/OpenSSH-Win64/sshd.exe'
cd server
node --import tsx --test tests/ssh-hybrid-kex.test.mjs tests/ssh-kex-openssh.test.mjs
cd ../web
node --test tests/mcp-access.test.mjs
npm run build
```

本地 Windows + Node 24.13 + OpenSSH 10.4 Preview：新增测试 11 项通过，覆盖两端都支持时优先选混合、只开放混合、分别只开放两种传统算法、无共同算法、错误混合回复/重复 KEXINIT 后断开。能连接的组验证了主机签名、用户公钥认证和命令输出。前后端 TypeScript 检查与前端构建通过，现有前端测试 3 项通过。Wrangler dry run 已输出 Worker bundle 与绑定，但 CLI 在打印退出后未在工具时限内退出。当前 Windows 上原始 workerd 在启动阶段崩溃（0xc0000005），最小 Worker 和既有 Workers 集成测试也出现此问题，建议在 Linux 复跑。

## 上线前剩余项

1. 在可访问的独立 Workers 测试账号部署 `server/tests/fixtures/wrangler.hybrid-probe.jsonc`。预期 HTTP 200 与 `{"clientBytes":1216,"serverBytes":1120,"sharedSecretMatches":true}`。先前已在临时账号上传独立探针，但请求停在 Cloudflare 安全验证页，未观察到探针结果。探针无数据库、用户凭据或服务器绑定。
2. 在非生产 Workers 环境部署完整应用，使用独立测试 D1 和有权访问的测试 OpenSSH，验证直连/既有 Tunnel、终端显示和切换会话、混合失败提示及旧算法兼容。本地使用 Node 直接联调验证的是实际 SSHSession 握手，并不覆盖 Cloudflare Socket、Durable Object 或浏览器端到端。
3. 正式实例未变更。完成测试环境验收后再决定发布。
