# Authorized SSH operations over MCP

Start with [MCP Access](../README.md#mcp-access). Serve the Streamable HTTP endpoint at `https://your-ternssh.example/mcp`. Supply the bearer through a secure client setting. Never paste tokens into prompts, command arguments or a layout file. A proxy in front of the site must permit the client's requests. The helpers reject redirects, including interactive sign-in pages.

## Choose the scope

1. Create a separate token for each client. The default and all pre-upgrade tokens can only call `list_authorized_servers` to read selected IDs and names. Changing a selection cannot promote a token.
2. Before enabling operations, open Web Terminal and compare the SSH fingerprint with an independent source. Verify the connection type and the SSH account. A Tunnel uses the configured hostname and optional Cloudflare Access service token. Tunnel failure stops the connection.
3. Enable operations for the intended servers and confirm the complete selection. Issue a **new** operations token for the client. All operations tokens can act on current and future servers where you enable operations. Workspace execution is a separate per-server option. Custom host commands require a local signature for each batch.
4. Use a listed `id` as `serverId`. Save lowercase UUIDv4 request and batch IDs before calling tools. Keep receipts and cursors with the issuing pairing. Never retry an uncertain command with a fresh ID unless you intend to run it again.

Closing the dashboard or removing the card leaves grants in place. Replacing the list invalidates prior job references, cursors, approvals and transfer tickets. Server identity changes invalidate that server's grant, even if an old address returns. On a host key mismatch, stop and verify the new key in Web Terminal before authorizing again. Revoke individual pairings or end authorization for everyone in the card. Revocation cannot undo work already performed on a host.

## Diagnostics and jobs

Call `run_diagnostic` with `serverId`, `requestId` and one of `utc`, `system_name` or `check_exit`. The last intentionally writes to stderr and exits with code 1. Synchronous diagnostics use a 10-second execution deadline and a 16 KiB output limit. For resumable execution add `asJob: true`. Job timeouts range from 1,000 to 600,000 ms and default to 120,000 ms. The job ID for diagnostics and workspace commands is the request ID.

| Tool | How to use it with `serverId` and `jobId` |
| --- | --- |
| `get_job_status` | Check state, exit code, signal, stream lengths and completeness. |
| `read_job_output` | Start at byte `cursor: 0`. Persist `nextCursor` after consuming each page. Reconnect with the same pairing and resume there. Decode each frame's Base64 for exact bytes. |
| `read_job_tail` | Omit `stream` for merged output. Set it to `stdout` or `stderr` for `streamTail.segments`. The top-level cursor follows both streams. |
| `cancel_job` | Request termination and check final status. A lost connection can leave the outcome `unknown`. Verify on the host before repeating work. |

Pages default to 8 KiB and are capped at 32 KiB. Each job retains up to 4 MiB combined. Overflow preserves the prefix and last 32 KiB and reports gaps. Output expires one hour after the job ends. The card keeps the last 20 audit entries per user. Treat command text, output and managed files as sensitive even though the activity list contains only metadata.

## Isolated Linux commands

After opting in, look for `workspaceShell: true` in the listing. Call `run_workspace_command` with `serverId`, `requestId`, `command` (up to 4,096 UTF-8 bytes) and optional `timeoutMs`. Each job gets a fresh 8 MiB `/work` with no external network, host credentials or persistent files. Commands in this environment run without another prompt. The host limit is two slots and 64 new jobs per hour across pairings.

The Linux host needs x86-64 or ARM64, Python 3.7+, GNU timeout, systemd scopes with cgroup v2 controllers, unprivileged user namespaces, Bubblewrap with nested namespace restrictions and tmpfs sizing, static BusyBox and libseccomp. Limits include half a CPU, 192 MiB of memory, no swap and 24 tasks. If a prerequisite is missing the launcher refuses execution. Inspect the stderr tail for the prerequisite report. Keep this option disabled on unsuitable hosts.

## Managed files

Supply `TERNSSH_MCP_TOKEN` and the issuing HTTPS origin `TERNSSH_MCP_ORIGIN` to Node.js 22 or newer. Use the same pairing for preparation and local I/O. A ticket is single-use and valid for five minutes. The optional CLI `--origin` must match the configured origin.

1. Call `prepare_upload` with `serverId`, `bytes` and lowercase hex `sha256`. To replace a managed file include `replaceFileId`. Keep the returned `fileId`.
2. Run `node scripts/mcp-transfer.mjs upload --operation "$UPLOAD_ID" --file ./example.bin`, using the returned `operationId`.
3. Call `prepare_download` with the same `serverId` and `fileId`. Use its new `operationId` in `node scripts/mcp-transfer.mjs download --operation "$DOWNLOAD_ID" --file ./received.bin`. Existing destinations are protected unless you explicitly supply `--overwrite`.

The gateway checks size and SHA-256 and restricts SFTP to managed objects in `./.ternssh-mcp-files`. Files are limited to 1 MiB and bound to the pairing and host identity. The SSH account and host administrator must be trusted. Revocation and failed cleanup can leave remote bytes behind. Review storage separately. If an upload acknowledgement is lost, check the prepared file ID before starting another upload.

## Approve custom commands on a Mac

Use an Apple Silicon Mac running macOS 13+ with Secure Enclave and Touch ID. From the repository root, substitute your own lowercase HTTPS DNS origin below. Omit the default port, trailing slash, credentials, path and query. The signed application fixes the origin. Rebuild and re-enroll to change it.

```sh
cd tools/macos-approval
swift test
swift build -c release --arch arm64
bin_dir=$(swift build -c release --arch arm64 --show-bin-path)
app="$PWD/.build/TernSSHApproval.app"
mkdir -p "$app/Contents/MacOS"
install -m 755 "$bin_dir/TernSSHApproval" "$app/Contents/MacOS/TernSSHApproval"
install -m 644 Info.plist "$app/Contents/Info.plist"
plutil -replace TernSSHTrustedOrigin -string 'https://your-ternssh.example' "$app/Contents/Info.plist"
codesign --force --sign - --options runtime --identifier dev.ternssh.CommandApproval "$app"
codesign --verify --strict "$app"
```

1. Place the verified app in `/Applications`. Open it, choose **Enroll**, enter the full pairing ID and operations token and complete Touch ID. Keep the token in the local keychain.
2. Independently check the displayed public key fingerprint. Set the Worker variable (or Compose environment variable) `TERNSSH_APPROVER_SHA256` to its 64 lowercase hex characters. Each deployment trusts one key. Leaving it unset disables enrollment and execution of signed commands. Register the displayed public key on the same pairing in MCP Access and compare fingerprints before confirming.
3. From the repository root register the local tool, for example with `codex mcp add ternssh-approval -- node "$PWD/scripts/mcp-batch-confirm.mjs"`.
4. Call `prepare_command_batch` with `serverId`, `batchId`, an ordered `commands` array and optional per-command `timeoutMs`. Save `digest` and `expiresAt`. Read the frozen proposal with `get_command_batch`. Each proposal lasts 15 minutes and allows 1–16 commands, up to 4,096 UTF-8 bytes each and 8,192 bytes total.
5. Call local `confirm_command_batch` with just `serverId` and `batchId`. Check the pairing, target, commands and UTF-8 bytes in the app. After explicit approval and Touch ID, the app submits a single-use signature via `approve_command_batch`. A changed command, order, target or timeout requires fresh approval. These commands run with the SSH account's real privileges.
6. Use `get_command_batch_status` or `cancel_command_batch` with `serverId`, `batchId` and `digest`. Read each started item's `jobId` with the job tools. Items have independent SSH sessions and run in sequence. Only a confirmed zero exit advances the batch. If a reply is lost, query the original receipt.

## Upgrade and rollback

Back up D1 and record the current Worker version. Test on a disposable copy. Apply pending migrations in order before enabling the new Worker. Keep the existing `DB` and SQLite-backed `SSH_SESSION` bindings and the compatibility flags in the example configuration. Regenerate or update older local configurations. No additional Durable Object namespace is required.

| Migration | Effect |
| --- | --- |
| 0013 | Rotate the MCP identity on changes to Web Terminal's trusted fingerprint. |
| 0014 | Add immutable token scope, the dual opt-in view, diagnostic receipts, managed files, transfer tickets and expanded audit outcomes. Preserve existing history. |
| 0015 | Store immutable proposals and expire sensitive command text. |
| 0016 | Bind approval keys and one-use approval receipts to pairings. |
| 0017 | Track workspace leases and per-host limits. |

Check the migration ledger and `PRAGMA foreign_key_check`. After failure, keep operations disabled, check which migrations committed, correct the cause on a copy and apply only pending migrations. Restore a consistent backup if the ledger and schema disagree. Avoid manually dropping tables or editing migration history.

Before reverting the Worker, cancel jobs, verify uncertain remote outcomes, end grants, revoke operations pairings, remove the approver pin and let pending cleanup finish. Keep the migrated database. The previous inventory Worker can issue read-only tokens and list servers. Its UI cannot interpret every new audit outcome. Older code that expects exactly one changed row can report a conflict after a successful trigger-backed write, including host trust confirmation. Refresh and check the saved fingerprint before reconnecting. Restoring an old snapshot can restore revoked tokens and spent IDs. Reconcile them before accepting requests.
