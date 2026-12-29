---
"@bradygaster/squad-sdk": patch
"@bradygaster/squad-cli": patch
---

Stop treating headings inside fenced code blocks in `decisions.md` as separate decisions. The decisions parser and archival (including `squad nap`) now share one scanner: a fence closes only on the same character, in a run at least as long as the one that opened it, with nothing after it. The parser warns about a fence that is never closed. Headings indented by up to three spaces count for both; from four spaces on, a heading is indented code and no longer starts a decision.
