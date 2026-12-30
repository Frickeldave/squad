---
"@bradygaster/squad-cli": patch
"@bradygaster/squad-sdk": patch
---

`squad upgrade` no longer adds Squad's own CI and release workflows (`squad-ci.yml`, `squad-release.yml`, `squad-promote.yml` and four more) to projects. It installs the same framework workflows as `squad init`, and refreshes any other shipped workflow only if the project already has it. A workflow you delete stays deleted (#2527). The SDK now exports `FRAMEWORK_WORKFLOWS`.
