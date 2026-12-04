import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { type Server, type TreeNode } from "@/lib/api";
import {
  formatBytes,
  formatDuration,
  loadToPercent,
} from "@/lib/server-status";
import {
  getPrimarySessionForServer,
  isSessionAlive,
  type ServerSession,
} from "@/lib/sessions";
import { formatPollIntervalLabel } from "@/lib/status-widget-config";
import { useSessionStatus } from "@/lib/use-session-status";
import { getSshDirectionValues, type SshConnectionDetails } from "@/lib/ssh-connection-details";
import { cn } from "@/lib/utils";
import { MetricBar } from "@/widgets/shared/MetricBar";
import { LoadRingChart } from "@/widgets/shared/LoadRingChart";

export interface StatusWidgetProps {
  activeServerId: string | null;
  activeSessionId: string | null;
  sessions: Record<string, ServerSession>;
  tree: TreeNode[];
  pollIntervalMs: number;
}

function findServer(tree: TreeNode[], serverId: string): Server | null {
  for (const node of tree) {
    if (node.type === "server" && node.id === serverId) {
      return node;
    }
    if (node.type === "group") {
      const found = findServer(node.children, serverId);
      if (found) return found;
    }
  }
  return null;
}

function SshDetails({ details }: { details: SshConnectionDetails }) {
  const t = useT();
  const auth = details.authentication;
  const directions = (["cipher", "integrity", "compression"] as const).flatMap((field) =>
    getSshDirectionValues(details.c2s[field], details.s2c[field]).map(({ direction, value }) => (
      <div key={`${field}-${direction}`}>
        <dt>{t(`status.ssh.${field}`)} · {t(`status.ssh.${direction}`)}</dt>
        <dd className="[overflow-wrap:anywhere]">
          {field === "integrity" && value === "aead" ? t("status.ssh.aead")
            : value === "none" ? t("status.ssh.none") : <code>{value}</code>}
        </dd>
      </div>
    )),
  );
  return (
    <dl className="space-y-2 border-t border-[var(--color-border)] pt-3 text-[11px] text-[var(--color-muted-foreground)] [&_dd]:text-[var(--color-foreground)]">
      {details.kex && <div><dt>{t("status.ssh.kex")}</dt><dd className="[overflow-wrap:anywhere]"><code>{details.kex}</code></dd></div>}
      {details.hostSignature && <div><dt>{t("status.ssh.hostSignature")}</dt><dd className="[overflow-wrap:anywhere]"><code>{details.hostSignature}</code></dd></div>}
      {directions}
      {auth && <div><dt>{t("status.ssh.authentication")}</dt><dd className="[overflow-wrap:anywhere]">{t(`status.ssh.${auth.method}`)}{auth.method === "publickey" && auth.signatureAlgorithm && <> · <code>{auth.signatureAlgorithm}</code></>}</dd></div>}
    </dl>
  );
}

export function StatusWidget({
  activeServerId,
  activeSessionId,
  sessions,
  tree,
  pollIntervalMs,
}: StatusWidgetProps) {
  const t = useT();
  const session = activeServerId
    ? getPrimarySessionForServer(sessions, activeServerId, activeSessionId)
    : null;
  const server = activeServerId ? findServer(tree, activeServerId) : null;
  const { metrics, updatedAt, error, loading, refresh } = useSessionStatus({
    session,
    pollIntervalMs,
  });

  const sshDetails = session?.sessionId === activeSessionId && session?.status === "open"
    ? session.sshDetails
    : undefined;
  if (!session) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-[var(--color-muted-foreground)]">
        {t("status.selectServer")}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[var(--color-border)] p-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">
            {server?.name ?? t("common.unknownServer")}
          </div>
          <div className="truncate text-[11px] text-[var(--color-muted-foreground)]">
            {server ? `${server.username}@${server.host}:${server.port}` : "-"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--color-muted-foreground)]">
            {t("status.sessionStatus", {
              label: t("session.label"),
              status: t(`session.${session.status}`),
            })}
          </div>
        </div>
        <Button
          size="sm"
          variant="secondary"
          disabled={loading || !isSessionAlive(session.status)}
          onClick={refresh}
          title={t("common.refresh")}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
        </Button>
      </div>

      {!isSessionAlive(session.status) && (
        <div className="flex flex-1 items-center justify-center p-4 text-sm text-[var(--color-muted-foreground)]">
          {t("status.connectFirst")}
        </div>
      )}

      {isSessionAlive(session.status) && error && (
        <div className="alert-destructive px-3 py-2 text-xs">{error}</div>
      )}

      {isSessionAlive(session.status) && (metrics || sshDetails) && (
        <div className="min-h-0 flex-1 space-y-4 overflow-auto p-3">
          {metrics && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <LoadRingChart
                  label={t("status.load1")}
                  percent={loadToPercent(metrics.load1, metrics.cpuCount)}
                  value={metrics.load1}
                />
                <LoadRingChart
                  label={t("status.load5")}
                  percent={loadToPercent(metrics.load5, metrics.cpuCount)}
                  value={metrics.load5}
                />
                <LoadRingChart
                  label={t("status.load15")}
                  percent={loadToPercent(metrics.load15, metrics.cpuCount)}
                  value={metrics.load15}
                />
              </div>

              <MetricBar
                label={t("status.cpu")}
                value={metrics.cpuUsedPercent}
                detail={
                  metrics.cpuUsedPercent !== null
                    ? metrics.cpuCount !== null
                      ? t("status.cpuWithCores", {
                          percent: metrics.cpuUsedPercent,
                          cores: metrics.cpuCount,
                        })
                      : `${metrics.cpuUsedPercent}%`
                    : "-"
                }
              />

              <MetricBar
                label={t("status.memory")}
                value={metrics.memoryUsedPercent}
                detail={
                  metrics.memoryTotal !== null
                    ? metrics.memoryUsedPercent !== null
                      ? t("status.availablePercent", {
                          percent: metrics.memoryUsedPercent,
                          available: formatBytes(metrics.memoryAvailable),
                          total: formatBytes(metrics.memoryTotal),
                        })
                      : t("status.available", {
                          available: formatBytes(metrics.memoryAvailable),
                          total: formatBytes(metrics.memoryTotal),
                        })
                    : "-"
                }
              />

              <MetricBar
                label={t("status.disk")}
                value={metrics.diskUsedPercent}
                detail={
                  metrics.diskUsedPercent !== null
                    ? t("status.availablePercent", {
                        percent: metrics.diskUsedPercent,
                        available: formatBytes(metrics.diskAvailable),
                        total: formatBytes(metrics.diskTotal),
                      })
                    : "-"
                }
              />

              <div className="grid grid-cols-1 gap-2 text-[11px]">
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--color-muted-foreground)]">
                    {t("status.uptime")}
                  </span>
                  <span>{formatDuration(metrics.uptimeSeconds)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--color-muted-foreground)]">
                    {t("status.system")}
                  </span>
                  <span className="truncate text-right">{metrics.osInfo ?? "-"}</span>
                </div>
              </div>
            </div>
          )}
          {sshDetails && <SshDetails details={sshDetails} />}
        </div>
      )}

      {isSessionAlive(session.status) && loading && !metrics && !sshDetails && !error && (
        <div className="flex flex-1 items-center justify-center p-4 text-sm text-[var(--color-muted-foreground)]">
          {t("status.collecting")}
        </div>
      )}

      <div className="border-t border-[var(--color-border)] px-3 py-1.5 text-[11px] text-[var(--color-muted-foreground)]">
        {updatedAt
          ? t("status.updatedAt", {
              time: new Date(updatedAt).toLocaleTimeString(),
              interval: formatPollIntervalLabel(pollIntervalMs, t),
            })
          : t("status.waiting", {
              interval: formatPollIntervalLabel(pollIntervalMs, t),
            })}
      </div>
    </div>
  );
}
