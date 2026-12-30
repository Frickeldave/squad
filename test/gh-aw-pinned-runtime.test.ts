import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DIAGNOSTIC_RUNTIME_SHA, fetchDiagnosticRuntime } from './helpers/gh-aw-diagnostic-runtime.js';
import { fetchPinnedRuntimeFile, type PinnedRuntimeFetchOptions } from './helpers/gh-aw-pinned-runtime.js';

const name = 'mcp_server_core.cjs';
const path = `js/${name}`;
const pinnedUrl = `https://raw.githubusercontent.com/github/gh-aw-actions/${DIAGNOSTIC_RUNTIME_SHA}/setup/${path}`;
const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);

/** Deterministic clock, jitter and sleep; sleeping advances the clock by the requested delay. */
function harness(responses: Array<() => Response | Promise<Response>>, overrides: PinnedRuntimeFetchOptions = {}) {
  let clock = T0;
  const delays: number[] = [];
  const urls: string[] = [];
  const options: PinnedRuntimeFetchOptions = {
    now: () => clock,
    random: () => 0.5,
    sleep: async ms => { delays.push(ms); clock += ms; },
    fetch: async url => {
      urls.push(String(url));
      const next = responses[urls.length - 1];
      if (!next) throw new Error(`unexpected attempt ${urls.length}`);
      return next();
    },
    ...overrides,
  };
  return { options, delays, urls, run: () => fetchPinnedRuntimeFile(DIAGNOSTIC_RUNTIME_SHA, path, options) };
}
const status = (code: number, headers: Record<string, string> = {}) => () => new Response('x', { status: code, headers });
const ok = (body = 'source') => () => new Response(body);
const repeat = <T>(count: number, value: T) => Array.from({ length: count }, () => value);

describe('pinned gh-aw runtime download', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    { code: 408, attempts: 3 }, { code: 429, attempts: 5 }, { code: 500, attempts: 3 },
    { code: 502, attempts: 3 }, { code: 503, attempts: 3 }, { code: 504, attempts: 3 },
  ])('retries HTTP $code and fails closed as infrastructure after $attempts attempts', async ({ code, attempts }) => {
    const h = harness(repeat(6, status(code)));
    await expect(h.run()).rejects.toThrow(
      `Infrastructure error: pinned runtime fetch failed: ${pinnedUrl} after ${attempts} attempts: HTTP ${code}. Check GitHub availability and rerun the CI check.`,
    );
    expect(h.urls).toEqual(repeat(attempts, pinnedUrl));
  });

  it.each([408, 429, 500, 502, 503, 504])('recovers the pinned bytes after a transient HTTP %i', async code => {
    const h = harness([status(code), ok('module.exports = 1;')]);
    await expect(h.run()).resolves.toBe('module.exports = 1;');
    expect(h.urls).toHaveLength(2);
  });

  it.each([400, 401, 403, 404])('does not retry permanent HTTP %i', async code => {
    const h = harness([status(code), ok()]);
    await expect(h.run()).rejects.toThrow(
      `Pinned runtime fetch failed: ${pinnedUrl} after 1 attempt: HTTP ${code}. Check the pinned commit, file path, and network configuration.`,
    );
    expect(h.urls).toHaveLength(1);
    expect(h.delays).toEqual([]);
  });

  it('surfaces a permanent HTTP 404 that follows a transient 503', async () => {
    const h = harness([status(503), status(404)]);
    await expect(h.run()).rejects.toThrow(/^Pinned runtime fetch failed: .* after 2 attempts: HTTP 404\. /);
    expect(h.delays).toEqual([1000]);
  });

  it('backs off exponentially without Retry-After: base 2 s doubling, scaled by full jitter', async () => {
    const h = harness(repeat(5, status(429)));
    await expect(h.run()).rejects.toThrow('after 5 attempts: HTTP 429');
    expect(h.delays).toEqual([1000, 2000, 4000, 8000]);

    const jitter = [0, 0.25, 0.999, 0.1];
    const j = harness(repeat(5, status(429)), { random: () => jitter.shift()! });
    await expect(j.run()).rejects.toThrow('after 5 attempts');
    expect(j.delays).toEqual([0, 1000, 7992, 1600]);
  });

  it.each([
    { header: '2', delay: 2000 },
    { header: ' 0 ', delay: 0 },
    { header: '120', delay: 30_000 },
    { header: new Date(T0 + 7_000).toUTCString(), delay: 7000 },
    { header: new Date(T0 + 600_000).toUTCString(), delay: 30_000 },
    { header: new Date(T0 - 60_000).toUTCString(), delay: 0 },
    { header: 'soon', delay: 1000 },
  ])('honors Retry-After "$header" on 429 and 503 as $delay ms', async ({ header, delay }) => {
    for (const code of [429, 503]) {
      const h = harness([status(code, { 'Retry-After': header }), ok()]);
      await expect(h.run()).resolves.toBe('source');
      expect(h.delays).toEqual([delay]);
    }
  });

  it('ignores Retry-After on statuses that do not define it', async () => {
    const h = harness([status(500, { 'Retry-After': '20' }), ok()]);
    await expect(h.run()).resolves.toBe('source');
    expect(h.delays).toEqual([1000]);
  });

  it('gives up instead of sleeping past the shared deadline', async () => {
    const h = harness([status(429, { 'Retry-After': '30' }), ok()], { deadline: T0 + 20_000 });
    await expect(h.run()).rejects.toThrow(
      `after 1 attempt: HTTP 429 (retry budget exhausted before a 30000 ms wait). Check GitHub availability`,
    );
    expect(h.delays).toEqual([]);
  });

  it('keeps 429 retries inside the default 70 s phase budget', async () => {
    const h = harness(repeat(5, status(429, { 'Retry-After': '30' })));
    await expect(h.run()).rejects.toThrow('after 3 attempts: HTTP 429 (retry budget exhausted before a 30000 ms wait)');
    expect(h.delays).toEqual([30_000, 30_000]);
  });

  it('bounds each attempt by the remaining budget', async () => {
    const signals: AbortSignal[] = [];
    const h = harness([], {
      deadline: T0 + 2_000,
      fetch: async (_url, init) => {
        signals.push(init!.signal!);
        return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
      },
    });
    const started = performance.now();
    await expect(h.run()).rejects.toThrow(/after 1 attempt: .*aborted due to timeout/);
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(signals[0].reason).toMatchObject({ name: 'TimeoutError' });
  });

  it('retries a fetch that rejects with a TimeoutError DOMException', async () => {
    const h = harness([() => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); }, ok()]);
    await expect(h.run()).resolves.toBe('source');
    expect(h.delays).toEqual([1000]);
  });

  it('does not retry an unclassified network failure', async () => {
    const h = harness([() => { throw new TypeError('fetch failed', { cause: { code: 'ERR_INVALID_URL' } }); }, ok()]);
    await expect(h.run()).rejects.toThrow(/^Pinned runtime fetch failed: .* after 1 attempt: fetch failed\./);
  });

  describe('against a real socket', () => {
    let server: Server | undefined;
    afterEach(() => new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve()));

    it('recovers when the socket closes mid-body (undici TypeError terminated / UND_ERR_SOCKET)', async () => {
      let requests = 0;
      server = createServer((_request, response) => {
        if (++requests === 1) {
          response.writeHead(200, { 'content-length': '1000' });
          response.write('partial');
          setTimeout(() => response.socket?.destroy(), 20);
        } else response.end('complete');
      });
      await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
      const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const errors: unknown[] = [];
      const h = harness([], {
        fetch: async (_url, init) => {
          const response = await globalThis.fetch(local, init);
          const text = response.text.bind(response);
          response.text = () => text().catch(error => { errors.push(error); throw error; });
          return response;
        },
      });

      await expect(h.run()).resolves.toBe('complete');
      expect(requests).toBe(2);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ name: 'TypeError', message: 'terminated', cause: { code: 'UND_ERR_SOCKET' } });
      expect(h.delays).toEqual([1000]);
    });
  });

  it('routes fetchDiagnosticRuntime through the retrying helper and returns the same-pin bytes', async () => {
    vi.useFakeTimers({ now: T0 });
    const source = 'module.exports = { ready: true };';
    const attempts: number[] = [];
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (url !== pinnedUrl) return new Response('');
      attempts.push(Date.now());
      return attempts.length === 1 ? new Response('Unavailable', { status: 503 }) : new Response(source);
    });

    await Promise.all([
      expect(fetchDiagnosticRuntime([name]).then(sources => sources.get(path))).resolves.toBe(source),
      vi.runAllTimersAsync(),
    ]);
    expect(attempts).toEqual([T0, T0 + 1000]);
  });
});