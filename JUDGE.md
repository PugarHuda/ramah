# Judge in 2 minutes

1. **Replay the demo run** (no API key needed): https://ramah-replay.vercel.app
   The page replays the saved `run.json` from the Massively demo site: before → after numbers, every job row with the model that served it, and the Before / After previews.
2. **Look at the example PR** opened by repo mode on the demo site fork: https://github.com/PugarHuda/ramah-demo-site/pull/1
   Real run (`npm start -- --repo PugarHuda/ramah-demo-site --pr --no-open`), 3 pages (`index.html`, `generic.html`, `elements.html`): `92 → 14 violating nodes · fixed 78 (42 to review) · needs human 14 · rejected attempts 20 · run.json: runs\ramah-demo-site-20261219-1417.json`. The PR diff touches 4 files, +47 −47.
3. **Open the client report** from a real 3-page run: https://ramah-replay.vercel.app/report.html (axe 92 → 4, unnamed keyboard stops 44 → 4 of 131, what still needs a person and why).
4. **Review a fix yourself:** on the replay site open any row and press "✓ Correct" or "✗ Wrong", then "Export review": that `decisions.json` feeds `ramah precision`, and on a repo-mode run `ramah apply` (keep only the approved fixes before the PR). Use the "Page" picker to switch between the three demo pages.
5. **Try it without a key:** `npx tsx src/cli.ts https://ramah-demo-site.vercel.app/ --dry-run --crawl 4` lists what Ramah would fix.
6. **Optional — run it yourself** (needs a Fireworks API key):

   ```bash
   git clone https://github.com/PugarHuda/ramah && cd ramah
   npm i
   npx playwright install chromium
   echo "FIREWORKS_API_KEY=fw_..." > .env
   npm start -- https://ramah-demo-site.vercel.app/
   ```

7. **Measured results** on the 6-page test set: [results-v11.md](results-v11.md) (current, `--vision`: 490 → 293, 198 fixed) and [results.md](results.md) (v1.0: 490 → 302). Evidence `run.json` files are in `runs/`.
