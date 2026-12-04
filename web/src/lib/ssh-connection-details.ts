interface SshDirectionDetails {
  cipher?: string;
  integrity?: string;
  compression?: string;
}

export interface SshConnectionDetails {
  kex?: string;
  hostSignature?: string;
  c2s: SshDirectionDetails;
  s2c: SshDirectionDetails;
  authentication?: { method: "password" } | { method: "publickey"; signatureAlgorithm?: string };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function algorithm(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-zA-Z0-9@._+-]{1,64}$/.test(value)
    ? value
    : undefined;
}

export function parseSshConnectionDetails(value: unknown): SshConnectionDetails | undefined {
  const data = record(value);
  if (!data) return undefined;
  function direction(value: unknown): SshDirectionDetails {
    const entry = record(value);
    return {
      cipher: algorithm(entry?.cipher),
      integrity: algorithm(entry?.integrity),
      compression: algorithm(entry?.compression),
    };
  }
  const auth = record(data.authentication);
  const details: SshConnectionDetails = {
    kex: algorithm(data.kex),
    hostSignature: algorithm(data.hostSignature),
    c2s: direction(data.c2s),
    s2c: direction(data.s2c),
    authentication: auth?.method === "password"
      ? { method: "password" }
      : auth?.method === "publickey"
        ? { method: "publickey", signatureAlgorithm: algorithm(auth.signatureAlgorithm) }
        : undefined,
  };
  return details.kex || details.hostSignature || details.authentication ||
    Object.values(details.c2s).some(Boolean) || Object.values(details.s2c).some(Boolean)
    ? details
    : undefined;
}

export function getSshDirectionValues(c2s?: string, s2c?: string) {
  if (c2s && c2s === s2c) return [{ direction: "both", value: c2s }] as const;
  return [
    ...(c2s ? [{ direction: "c2s", value: c2s } as const] : []),
    ...(s2c ? [{ direction: "s2c", value: s2c } as const] : []),
  ];
}
