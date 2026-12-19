# Judge in 2 minutes

1. **Replay the demo run** (no API key needed): {REPLAY_URL}
   The page replays the saved `run.json` from the Massively demo site: before → after numbers, every job row with the model that served it, and the Before / After previews.
2. **Look at the example PR** opened by repo mode on the demo site fork: {PR_URL}
3. **Optional — run it yourself** (needs a Fireworks API key):

   ```bash
   git clone https://github.com/PugarHuda/ramah && cd ramah
   npm i
   npx playwright install chromium
   echo "FIREWORKS_API_KEY=fw_..." > .env
   npm start -- https://ramah-demo-site.vercel.app/
   ```

4. **Measured results** on the 6-page test set: [results.md](results.md). Evidence `run.json` files are in `runs/`.
