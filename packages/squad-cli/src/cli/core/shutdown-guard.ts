/**
 * Shutdown guard — lets commands mark short, bounded work (such as writing a
 * set of generated files) that the top-level signal watchdog in cli-entry.ts
 * should let finish before it forces the process to exit.
 *
 * The watchdog always waits with a deadline, so a held write that never
 * settles cannot keep the process alive after a single signal. A second
 * Ctrl+C still forces an immediate exit.
 */

const pending = new Set<Promise<void>>();

/** Delay the forced signal exit until `work` settles (up to the caller's deadline). Returns `work` unchanged. */
export function holdShutdownUntil<T>(work: Promise<T>): Promise<T> {
  const settled: Promise<void> = work.then(
    () => undefined,
    () => undefined,
  );
  pending.add(settled);
  void settled.then(() => pending.delete(settled));
  return work;
}

async function drainHeldWork(): Promise<void> {
  while (pending.size > 0) {
    await Promise.all([...pending]);
  }
}

/**
 * Resolves once every held piece of work (including work added while waiting)
 * has settled, or once `deadlineMs` elapses — whichever comes first.
 * Resolves `true` if all held work settled, `false` if the deadline won.
 */
export function settleHeldShutdownWork(deadlineMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), deadlineMs);
    void drainHeldWork().then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}