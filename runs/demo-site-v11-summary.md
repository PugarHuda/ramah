## Ramah accessibility check

**92 → 4** violating nodes (axe-core WCAG A/AA) · fixed 88 (42 to review) · needs human 4

| page | before | after | fixed | to review | needs human | unnamed tab stops | LLM calls |
|---|---|---|---|---|---|---|---|
| https://ramah-demo-site.vercel.app/ | 31 | 2 | 29 | 14 | 2 | 15 → 1 (of 50) | 3 |
| https://ramah-demo-site.vercel.app/generic.html | 24 | 0 | 24 | 14 | 0 | 8 → 0 (of 19) | 9 |
| https://ramah-demo-site.vercel.app/elements.html | 37 | 2 | 35 | 14 | 2 | 21 → 3 (of 62) | 13 |

<details><summary>Needs a human (4)</summary>

- `html-has-lang` html: all attempts rejected (last: visible text changed)
- `link-name` article:nth-child(1) > .fit.image[href="#"]: The image itself appears to be a blurred gradient/placeholder, so no meaningful alt text can be written from the screenshot; if pic02.jpg is actually a meaningful photo, a human should supply descriptive alt text (and the link name could then come from the image instead of aria-label).
- `color-contrast` .disabled.primary.button: all attempts rejected (last: rule color-contrast still failing)
- `color-contrast` li:nth-child(2) > .disabled.button: all attempts rejected (last: rule color-contrast still failing)

</details>

Fixes written by (Fireworks Nexus Auto receipts): `deterministic` ×45, `deepseek-v4p1-flash-1214-ultrafast (cached)` ×9, `deepseek-v4p1-flash-1214-ultrafast (cached) +vision` ×6, `deepseek-v4p1-flash-1214-ultrafast` ×20, `glm-5p3` ×1, `kimi-k3p1-pro-ultrafast` ×1

_Every fix was re-scanned before it counted. Automated checks find only part of accessibility issues; this is not a compliance certificate._
