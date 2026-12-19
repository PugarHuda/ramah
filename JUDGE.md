# Judge in 2 minutes

1. **Replay the demo run** (no API key needed): https://ramah-replay.vercel.app
   The page replays the saved `run.json` from the Massively demo site: before → after numbers, every job row with the model that served it, and the Before / After previews.
2. **Look at the example PR** opened by repo mode on the demo site fork: https://github.com/PugarHuda/ramah-demo-site/pull/1
   Real run (`npm start -- --repo PugarHuda/ramah-demo-site --pr --no-open`), 3 pages (`index.html`, `generic.html`, `elements.html`): `92 → 14 violating nodes · fixed 78 (42 to review) · needs human 14 · rejected attempts 20 · run.json: runs\ramah-demo-site-20261219-1417.json`. The PR diff touches 4 files, +47 −47.
3. **Optional — run it yourself** (needs a Fireworks API key):

   ```bash
   git clone https://github.com/PugarHuda/ramah && cd ramah
   npm i
   npx playwright install chromium
   echo "FIREWORKS_API_KEY=fw_..." > .env
   npm start -- https://ramah-demo-site.vercel.app/
   ```

4. **Measured results** on the 6-page test set: [results.md](results.md). Evidence `run.json` files are in `runs/`.
