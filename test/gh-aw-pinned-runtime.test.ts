import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIAGNOSTIC_RUNTIME_SHA, fetchDiagnosticRuntime } from './helpers/gh-aw-diagnostic-runtime.js';
import { fetchPinnedRuntimeFile } from './helpers/gh-aw-pinned-runtime.js';

const name = 'mcp_server_core.cjs';
const path = `js/${name}`;
const pinnedUrl = `https://raw.githubusercontent.com/github/gh-aw-actions/${DIAGNOSTIC_RUNTIME_SHA}/setup/${path}`;

describe('pinned gh-aw runtime download', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('backs off after HTTP 503 and returns the successful bytes at the same pin', async () => {
    const source = 'module.exports = { ready: true };';
    const attempts: number[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (url !== pinnedUrl) return new Response('');
      attempts.push(Date.now());
      return attempts.length === 1 ? new Response('Unavailable', { status: 503 }) : new Response(source);
    });

    await Promise.all([
      expect(fetchDiagnosticRuntime([name]).then(sources => sources.get(path))).resolves.toBe(source),
      vi.runAllTimersAsync(),
    ]);
    expect(attempts).toHaveLength(2);
    expect(attempts[1] - attempts[0]).toBeGreaterThan(0);
  });

  it('fails closed as an infrastructure error after three HTTP 503 responses', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('Unavailable', { status: 503 }));

    await Promise.all([
      expect(fetchPinnedRuntimeFile(DIAGNOSTIC_RUNTIME_SHA, path)).rejects.toThrow(
        `Infrastructure error: pinned runtime fetch failed: ${pinnedUrl} after 3 attempts: HTTP 503. Check GitHub availability and rerun the CI check.`,
      ),
      vi.runAllTimersAsync(),
    ]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([{ statuses: [404] }, { statuses: [503, 404] }])('surfaces a permanent HTTP 404 in $statuses', async ({ statuses }) => {
    let index = 0;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response('Missing', { status: statuses[index++] ?? 500 }),
    );

    await Promise.all([
      expect(fetchPinnedRuntimeFile(DIAGNOSTIC_RUNTIME_SHA, path)).rejects.toThrow(
        /^Pinned runtime fetch failed: .*HTTP 404\. Check the pinned commit, file path, and network configuration\.$/,
      ),
      vi.runAllTimersAsync(),
    ]);
    expect(fetch).toHaveBeenCalledTimes(statuses.length);
  });

  it('recovers from a transient connection reset while reading a successful response', async () => {
    const response = new Response(new ReadableStream({
      start(controller) {
        controller.error(new TypeError('terminated', { cause: { code: 'ECONNRESET' } }));
      },
    }));
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response).mockResolvedValueOnce(new Response('source'));

    await Promise.all([
      expect(fetchPinnedRuntimeFile(DIAGNOSTIC_RUNTIME_SHA, path)).resolves.toBe('source'),
      vi.runAllTimersAsync(),
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
