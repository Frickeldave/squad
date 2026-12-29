const retryDelaysMs = [250, 500];
const retryableStatuses = new Set([408, 429, 500, 502, 503, 504]);
const retryableNetworkCodes = new Set([
  'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
]);

export async function fetchPinnedRuntimeFile(sha: string, path: string): Promise<string> {
  const url = `https://raw.githubusercontent.com/github/gh-aw-actions/${sha}/setup/${path}`;
  for (let attempt = 0; ; attempt++) {
    let failure: unknown;
    let retryable: boolean;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (response.ok) return await response.text();
      await response.body?.cancel().catch(() => undefined);
      failure = new Error(`HTTP ${response.status}`);
      retryable = retryableStatuses.has(response.status);
    } catch (error) {
      failure = error;
      const code = error instanceof Error ? (error.cause as NodeJS.ErrnoException | undefined)?.code : undefined;
      retryable = error instanceof Error && (error.name === 'TimeoutError' || retryableNetworkCodes.has(code ?? ''));
    }

    const delay = retryDelaysMs[attempt];
    if (!retryable || delay === undefined) {
      const detail = failure instanceof Error ? failure.message : String(failure);
      const prefix = retryable ? 'Infrastructure error: pinned runtime fetch failed' : 'Pinned runtime fetch failed';
      const attempts = `${attempt + 1} ${attempt === 0 ? 'attempt' : 'attempts'}`;
      const guidance = retryable
        ? 'Check GitHub availability and rerun the CI check.'
        : 'Check the pinned commit, file path, and network configuration.';
      throw new Error(`${prefix}: ${url} after ${attempts}: ${detail}. ${guidance}`, { cause: failure });
    }
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
