import { buildSSHConnectionConfig, type SSHConnectionRecord } from "../lib/ssh-connection-config";

export interface McpTarget {
  userId: string;
  serverId: string;
  identityVersion: string;
}

export async function getPinnedMcpConfig(db: D1Database, target: McpTarget) {
  // Read the endpoint, both credentials and the Web Terminal pin from one
  // primary snapshot. A missing configured Access token must fail closed.
  const row = await db.withSession("first-primary").prepare(`
    SELECT s.host, s.port, s.username, s.auth_type, s.connection_type, s.host_fingerprint,
           s.tunnel_credential_ref, c.value AS credential, tc.value AS tunnelCredential
    FROM servers s JOIN mcp_target_identities i ON i.server_id = s.id
    JOIN credentials c ON c.id = s.credential_ref AND c.user_id = s.user_id
    LEFT JOIN credentials tc ON tc.id = s.tunnel_credential_ref AND tc.user_id = s.user_id
    WHERE s.id = ? AND s.user_id = ? AND i.version = ?
  `).bind(target.serverId, target.userId, target.identityVersion).first<
    SSHConnectionRecord & { credential: string; tunnelCredential: string | null; tunnel_credential_ref: string | null }
  >();
  if (!row?.credential || !row.host_fingerprint || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(row.host_fingerprint)) return null;
  if (row.connection_type !== "direct" && row.connection_type !== "cloudflare_tunnel") return null;
  const config = buildSSHConnectionConfig(row, row.credential, row.tunnelCredential);
  if (row.connection_type === "cloudflare_tunnel" && row.tunnel_credential_ref && !config.tunnel?.accessToken) return null;
  return config;
}

// A signed exchange for a different key invalidates the observed grant even
// if the original key later returns. Never learn or replace the Web pin here.
// A delayed failure must not invalidate a newer confirmed server identity.
export async function invalidateMcpIdentity(db: D1Database, target: McpTarget, expected: string) {
  await db.prepare(`
    UPDATE mcp_target_identities SET version = lower(hex(randomblob(16)))
    WHERE server_id = ? AND version = ? AND EXISTS (
      SELECT 1 FROM servers WHERE id = ? AND user_id = ? AND host_fingerprint = ?
    )
  `).bind(target.serverId, target.identityVersion, target.serverId, target.userId, expected).run();
}
