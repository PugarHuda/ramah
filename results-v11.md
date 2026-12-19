# Ramah measured results

Measured — not estimated · 2026-12-19 · model `accounts/fireworks/routers/auto` · `--vision`

| page | before | after | fixed | to review | needs human | rejected attempts | new | time (s) | LLM calls | tokens in / out |
|---|---|---|---|---|---|---|---|---|---|---|
| massively | 31 | 1 | 30 | 14 | 1 | 0 | 0 | 36.2 | 16 | 9895 / 6278 |
| editorial | 34 | 3 | 31 | 18 | 3 | 0 | 0 | 14.9 | 15 | 9496 / 5973 |
| story | 32 | 8 | 24 | 0 | 8 | 3 | 0 | 57.0 | 27 | 16241 / 11617 |
| resume | 16 | 0 | 16 | 12 | 0 | 0 | 0 | 10.4 | 1 | 1772 / 1016 |
| w3c-bad-survey | 44 | 17 | 27 | 10 | 17 | 35 | 0 | 32.9 | 57 | 41760 / 21116 |
| real-site-1 | 333 | 264 | 70 | 66 | 263 | 0 | 1 | 100.9 | 0 | 0 / 0 |
| **Total** | **490** | **293** | **198** | **120** | **292** | **38** | **1** | **252.2** | **116** | **79164 / 46000** |

Accepted fixes by who wrote them (Nexus routing receipts):

- `deterministic`: 106
- `deepseek-v4p1-flash-1214-ultrafast`: 28
- `deepseek-v4p1-flash-1214-ultrafast +vision`: 23
- `kimi-k3p1-pro-ultrafast +vision`: 6
- `glm-5p3`: 3
