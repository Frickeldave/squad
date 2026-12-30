/** Wall-clock budget for one fetch phase; callers' hooks run at most two phases inside 180 s. */
export const PINNED_RUNTIME_FETCH_BUDGET_MS = 70_000;
export const RETRY_AFTER_CAP_MS = 30_000;
const attemptTimeoutMs = 30_000;
const minAttemptMs = 5_000;
const backoffBaseMs = 2_000;
const maxRetries = 2;
const maxRateLimitRetries = 4;
const retryableStatuses = new Set([408, 429, 500, 502, 503, 504]);
const retryAfterStatuses = new Set([429, 503]);
const retryableNetworkCodes = new Set([
  'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
]);

export interface PinnedRuntimeFetchOptions {
  /** Epoch ms after which no further attempt starts; share one across sequential batches. */
  deadline?: number;
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

export function pinnedRuntimeDeadline(now = Date.now()): number {
  return now + PINNED_RUNTIME_FETCH_BUDGET_MS;
}

/** Parse Retry-After as delta-seconds or HTTP-date, capped; undefined when absent or invalid. */
export function retryAfterMs(value: string | null, now: number): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  let delay: number;
  if (/^\d+$/.test(trimmed)) delay = Number(trimmed) * 1000;
  else {
    const date = Date.parse(trimmed);
    if (Number.isNaN(date)) return undefined;
    delay = date - now;
  }
  return Math.min(Math.max(delay, 0), RETRY_AFTER_CAP_MS);
}

/** Exponential backoff with full jitter: uniform in [0, base * 2^retry), capped. */
export function backoffMs(retry: number, random: () => number): number {
  return Math.floor(random() * Math.min(backoffBaseMs * 2 ** retry, RETRY_AFTER_CAP_MS));
}

export async function fetchPinnedRuntimeFile(
  sha: string, path: string, options: PinnedRuntimeFetchOptions = {},
): Promise<string> {
  const {
    fetch = globalThis.fetch,
    sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
    random = Math.random,
    now = Date.now,
  } = options;
  const deadline = options.deadline ?? pinnedRuntimeDeadline(now());
  const url = `https://raw.githubusercontent.com/github/gh-aw-actions/${sha}/setup/${path}`;
  for (let attempt = 0; ; attempt++) {
    let failure: unknown;
    let retryable: boolean;
    let status: number | undefined;
    let retryAfter: string | null = null;
    try {
      const timeout = Math.max(1, Math.min(attemptTimeoutMs, deadline - now()));
      const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (response.ok) return await response.text();
      await response.body?.cancel().catch(() => undefined);
      status = response.status;
      retryAfter = response.headers.get('retry-after');
      failure = new Error(`HTTP ${status}`);
      retryable = retryableStatuses.has(status);
    } catch (error) {
      failure = error;
      const code = error instanceof Error ? (error.cause as NodeJS.ErrnoException | undefined)?.code : undefined;
      retryable = error instanceof Error && (error.name === 'TimeoutError' || retryableNetworkCodes.has(code ?? ''));
    }

    const retriesAllowed = status === 429 ? maxRateLimitRetries : maxRetries;
    let delay: number | undefined;
    let exhausted = '';
    if (retryable && attempt < retriesAllowed) {
      const current = now();
      delay = (status !== undefined && retryAfterStatuses.has(status) ? retryAfterMs(retryAfter, current) : undefined)
        ?? backoffMs(attempt, random);
      if (current + delay + minAttemptMs > deadline) {
        exhausted = ` (retry budget exhausted before a ${delay} ms wait)`;
        delay = undefined;
      }
    }
    if (!retryable || delay === undefined) {
      const detail = failure instanceof Error ? failure.message : String(failure);
      const prefix = retryable ? 'Infrastructure error: pinned runtime fetch failed' : 'Pinned runtime fetch failed';
      const attempts = `${attempt + 1} ${attempt === 0 ? 'attempt' : 'attempts'}`;
      const guidance = retryable
        ? 'Check GitHub availability and rerun the CI check.'
        : 'Check the pinned commit, file path, and network configuration.';
      throw new Error(`${prefix}: ${url} after ${attempts}: ${detail}${exhausted}. ${guidance}`, { cause: failure });
    }
    await sleep(delay);
  }
}