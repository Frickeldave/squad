---
"@bradygaster/squad-cli": patch
---

Fix two `squad dashboard` starts at the same moment in one directory both starting a server. `squad dashboard stop` then found only one of them.
