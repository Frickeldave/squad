---
"@bradygaster/squad-sdk": patch
"@bradygaster/squad-cli": patch
---

The `squad-insider-release.yml` workflow template now pins `actions/checkout` and `actions/setup-node` to full-length commit SHAs (with a `#v4` version comment), like the other Squad workflow templates, instead of the mutable `@v4` tag. In npm projects, `squad upgrade` refreshes the installed workflow with the pinned version.
