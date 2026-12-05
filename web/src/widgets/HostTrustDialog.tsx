import { useId, useState } from "react";
import { Modal } from "@/components/Modal";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { api } from "@/lib/api";

export interface HostTrustChallenge {
  token: string;
  algorithm: string;
  previous: string | null;
  fingerprint: string;
  host: string;
  port: number;
}

const CONFIRM_SUFFIX_LENGTH = 8;
const fingerprintPattern = /^SHA256:[A-Za-z0-9+/]{43}$/;

export function parseHostTrustChallenge(message: string): HostTrustChallenge | null {
  try {
    const x = JSON.parse(message) as Partial<HostTrustChallenge> & { type?: string };
    if (x?.type === "ssh_host_key_challenge" &&
        typeof x.token === "string" && /^[a-f0-9-]{36}$/.test(x.token) &&
        typeof x.algorithm === "string" && /^[a-zA-Z0-9@._+-]{1,64}$/.test(x.algorithm) &&
        typeof x.fingerprint === "string" && fingerprintPattern.test(x.fingerprint) &&
        (x.previous === null || (typeof x.previous === "string" && fingerprintPattern.test(x.previous))) &&
        typeof x.host === "string" && x.host.length <= 255 &&
        typeof x.port === "number" && Number.isInteger(x.port) && x.port >= 1 && x.port <= 65535) {
      return { token: x.token, algorithm: x.algorithm, previous: x.previous, fingerprint: x.fingerprint, host: x.host, port: x.port };
    }
  } catch { /* Not a host trust message. */ }
  return null;
}

export function HostTrustDialog({ sessionId, challenge, onCancel, onSaved }: {
  sessionId: string;
  challenge: HostTrustChallenge;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState("");
  const changed = challenge.previous !== null;
  const confirmSuffix = challenge.fingerprint.slice(-CONFIRM_SUFFIX_LENGTH);
  const canConfirm = !saving && (!changed || typed.trim() === confirmSuffix);

  return (
    <Modal open onOpenChange={(open) => { if (!open && !saving) onCancel(); }}>
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!canConfirm) return;
          setSaving(true);
          setFailed(false);
          try {
            await api.confirmHostTrust(sessionId, challenge.token, challenge.fingerprint);
            onCancel();
            onSaved();
          } catch {
            setFailed(true);
            setSaving(false);
          }
        }}>
        <h2 id={titleId} className="text-lg font-semibold">{t(challenge.previous ? "hostTrust.changed" : "hostTrust.first")}</h2>
        <dl className="space-y-2 text-sm [&_dd]:[overflow-wrap:anywhere]">
          <div><dt>{t("hostTrust.server")}</dt><dd><code>{challenge.host.includes(":") ? `[${challenge.host}]` : challenge.host}:{challenge.port}</code></dd></div>
          <div><dt>{t("hostTrust.algorithm")}</dt><dd><code>{challenge.algorithm}</code></dd></div>
          {challenge.previous && <div><dt>{t("hostTrust.previous")}</dt><dd><code>{challenge.previous}</code></dd></div>}
          <div><dt>{t("hostTrust.received")}</dt><dd><code>{challenge.fingerprint}</code></dd></div>
        </dl>
        {changed && (
          <p role="alert" className="rounded border border-[var(--color-destructive)] p-3 text-sm font-medium text-[var(--color-destructive)]">
            {t("hostTrust.changedWarning")}
          </p>
        )}
        <p className="text-sm">{t("hostTrust.instruction")}</p>
        {changed && (
          <label className="block space-y-1 text-sm">
            <span>{t("hostTrust.typeToConfirm", { count: CONFIRM_SUFFIX_LENGTH })}</span>
            <input value={typed} onChange={(event) => setTyped(event.target.value)}
              autoComplete="off" spellCheck={false} disabled={saving}
              className="w-full rounded border border-[var(--color-border)] bg-transparent px-2 py-1 font-mono" />
          </label>
        )}
        {failed && <p role="alert" className="text-sm text-[var(--color-destructive)]">{t("hostTrust.failed")}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={saving} autoFocus>{t("common.cancel")}</Button>
          <Button type="submit" variant={changed ? "destructive" : "default"} disabled={!canConfirm}>{t(saving ? "common.saving" : "hostTrust.confirm")}</Button>
        </div>
      </form>
    </Modal>
  );
}
