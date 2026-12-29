/**
 * Shutdown guard — lets commands mark short, bounded work (such as writing a
 * set of generated files) that the top-level signal watchdog in cli-entry.ts
 * must let finish before it forces the process to exit.
 *
 * Only register work that cannot hang on user code; a second Ctrl+C still
 * forces an immediate exit.
 *
 * — zero dependencies
 */

const pending = new Set<Promise<void>>();

/** Delay the forced signal exit until `work` settles. Returns `work` unchanged. */
export function holdShutdownUntil<T>(work: Promise<T>): Promise<T> {
  const settled: Promise<void> = work.then(
    () => undefined,
    () => undefined,
  );
  pending.add(settled);
  void settled.then(() => pending.delete(settled));
  return work;
}

/** Resolves once every held piece of work (including work added while waiting) has settled. */
export async function settleHeldShutdownWork(): Promise<void> {
  while (pending.size > 0) {
    await Promise.all([...pending]);
  }
}
