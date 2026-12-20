# Judge in 2 minutes

1. **Replay the demo run** (no API key needed): https://ramah-replay.vercel.app
   The page replays the saved `run.json` from the Massively demo site: before → after numbers, every job row with the model that served it, and the Before / After previews.
2. **Watch the slides** (18 slides, one clip per slide, narration to read in the presenter window; slides 6–10 are recorded demos with real clicks: live run, framework mode, PR/CI, review→precision, CLI tour): https://ramah-replay.vercel.app/slides/ — press **N** for the script and **F** for fullscreen.
3. **Look at the example PR** opened by repo mode on the demo site fork: https://github.com/PugarHuda/ramah-demo-site/pull/1
   Real run (`npm start -- --repo PugarHuda/ramah-demo-site --pr --no-open`), 3 pages (`index.html`, `generic.html`, `elements.html`): `92 → 14 violating nodes · fixed 78 (42 to review) · needs human 14 · rejected attempts 20 · run.json: runs\ramah-demo-site-20261219-1417.json`. The PR diff touches 4 files, +47 −47.
4. **Open the client report** from a real 3-page run: https://ramah-replay.vercel.app/report.html (axe 92 → 4, unnamed keyboard stops 44 → 4 of 131, what still needs a person and why, with a history trend).
5. **Review a fix yourself:** on the replay site open any row and press "✓ Correct" or "✗ Wrong", then "Export review": that `decisions.json` feeds `ramah precision`, and on a repo-mode run `ramah apply` (keep only the approved fixes before the PR). Use the "Page" picker to switch between the three demo pages.
6. **Try it without a key:** `npx tsx src/cli.ts https://ramah-demo-site.vercel.app/ --dry-run --crawl 4` lists what Ramah would fix.
7. **Optional — run it yourself** (needs a Fireworks API key):

   ```bash
   git clone https://github.com/PugarHuda/ramah && cd ramah
   npm i
   npx playwright install chromium
   echo "FIREWORKS_API_KEY=fw_..." > .env
   npm start -- https://ramah-demo-site.vercel.app/
   ```

8. **What v1.5 adds beyond the video** (all with evidence in `runs/` and tests):
   - Violations inside **open shadow DOM and same-origin iframes** are scanned and fixed (`test/pierce.test.ts`); `--incomplete` contrast inside iframes too.
   - **Pages behind a login**: `--storage-state state.json` for run, dry-run, crawl and framework mode (`test/storage.test.ts`).
   - **`--sarif`**: remaining violations as SARIF 2.1.0 for GitHub code scanning (`test/sarif.test.ts`).
   - **WordPress `language_attributes()`**: the one PHP call themes use is allowlisted as exactly one insertion, narrowed by three security reviews; live `5 → 0` (`runs/framework-wordpress-live-3.json`).
   - **Large React app**: react-admin v5 `examples/simple`, `22 → 22`, 0 false edits — library components are reported "needs human", never guessed (`runs/framework-react-admin-live-2.json`).
9. **Measured results** on the 6-page test set: [results-v12.md](results-v12.md) (current: 490 → 281, 210 fixes accepted after re-scan), [results-v11.md](results-v11.md) (490 → 293) and [results.md](results.md) (v1.0: 490 → 302). Evidence `run.json` files are in `runs/`.
