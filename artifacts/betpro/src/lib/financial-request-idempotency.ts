const fallbackKeys = new Map<string, string>();

function readKeys(scope: string): Record<string, string> {
  try {
    const raw = window.sessionStorage.getItem(`betpro:idempotency:${scope}`);
    return raw ? JSON.parse(raw) as Record<string, string> : {};
  } catch {
    return {};
  }
}

function writeKeys(scope: string, keys: Record<string, string>): void {
  try {
    window.sessionStorage.setItem(`betpro:idempotency:${scope}`, JSON.stringify(keys));
  } catch {
    // Memory fallback still protects retries while this page remains mounted.
  }
}

export function getFinancialRequestKey(scope: string, fingerprint: string): string {
  const storageKey = `${scope}:${fingerprint}`;
  const keys = readKeys(scope);
  const existing = keys[fingerprint] ?? fallbackKeys.get(storageKey);
  if (existing) return existing;
  const key = crypto.randomUUID();
  keys[fingerprint] = key;
  fallbackKeys.set(storageKey, key);
  writeKeys(scope, keys);
  return key;
}

export function clearFinancialRequestKey(scope: string, fingerprint: string): void {
  const keys = readKeys(scope);
  delete keys[fingerprint];
  fallbackKeys.delete(`${scope}:${fingerprint}`);
  writeKeys(scope, keys);
}
