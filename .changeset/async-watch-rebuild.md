---
'@bradygaster/squad-cli': patch
---

`squad build --watch` rebuilds no longer block the event loop: the config read, config discovery and generated-file writes now use async fs APIs. Stopping the watcher waits for an in-progress write phase to finish but abandons a config load that is still running (even one that never settles), so nothing is written after `runBuild` resolves. Watch startup registers its abort and file listeners before yielding and rebuilds if the config was saved between the initial load and watcher registration. On Ctrl+C/SIGTERM the CLI's forced-exit watchdog now lets an in-progress rebuild write finish so generated files are not left truncated; a second signal still exits immediately. One-shot `squad build` output is unchanged. (#2537)
