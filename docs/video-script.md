# Ramah submission script (prepared 19 Dec 2026)

All numbers below are copied from `results.md` (measured 2026-12-19, `accounts/fireworks/routers/auto`). The video is recorded in **your own voice** — an AI voice disqualifies the entry.

## 1. Description (max 180 characters)

**Ramah fixes accessibility instead of just reporting it: axe-core finds WCAG violations, Nexus agents patch the source in parallel, and every fix is re-scanned before it ships.**

Character count (175, verified with `node -e "console.log('…'.length)"`):

```bash
node -e "console.log('Ramah fixes accessibility instead of just reporting it: axe-core finds WCAG violations, Nexus agents patch the source in parallel, and every fix is re-scanned before it ships.'.length)"
```

## 2. Video script (2–3 min, your own voice, English)

Record with your own voice. Screen-record the dashboard; your face isn't needed.

**0:00–0:20 · Problem**
> "WebAIM checked the top million home pages this year: 95.9% fail basic accessibility checks. In the US there were over 5,000 accessibility lawsuits in 2025, and Europe's Accessibility Act has applied since June 2025. Tools like axe or Lighthouse give small site owners a report, but a report doesn't fix anything. And overlay widgets that claim to fix it got accessiBe a one-million-dollar FTC order."

**0:20–0:50 · What I built**
> "Ramah, which means 'friendly' in Indonesian, fixes the source code and proves every fix. axe-core finds the violations, agents on Fireworks Nexus write patches in parallel, and each patch is re-scanned in its own browser. A fix only counts if the violation is gone and nothing new appears. A deterministic guard also rejects cheats like hiding content from screen readers."

**0:50–2:20 · Live demo** (screen: dashboard on the Massively demo site — `npm start -- https://ramah-demo-site.vercel.app/`)
1. Run `npm start -- https://ramah-demo-site.vercel.app/`. Say: "This is a real open-source template. Ramah finds **31** violating nodes."
2. Jobs stream in. Point at the model column: "Each row shows which model Nexus Auto picked for that fix."
3. Show the needs-human row (row `link-name`, expanded): "Here the model fixed the link, but it told us a human should confirm the alt text because it cannot see the photo. Ramah marks it needs human instead of pretending." To show rejected attempts, run `npm start -- replay runs/w3c-bad-survey.json` — the W3C "bad" demo has **26** rejected attempts, where the guard refused patches that kept inline handlers.
4. The final number: "**31** down to **1**. **14** colour-contrast fixes are marked for human review because they change brand colours, and **1** link needs a person because the model asked for confirmation about the image. Ramah says so instead of faking it."
5. Before/After toggle.
6. Repo mode (after you have opened the real PR): `npm start -- --repo PugarHuda/ramah-demo-site --pr`, then show the PR on GitHub with its before/after table.
7. (optional, 20 s) Vision: replay `runs/massively-vision.json` and point at a `+vision` receipt: "Here the model looked at a screenshot of the photo before writing the alt text. For the one where it only saw a blurred placeholder, it refused to guess."
8. (optional, 20 s) Report + keyboard: open https://ramah-replay.vercel.app/report.html: "This is what an agency sends its client. Beyond axe, Ramah tabbed through all three pages: 44 stops a screen reader would announce as just 'link' — now 4."
9. (optional, 15 s) CI: show `--dry-run --crawl 4` (no API key, 92 nodes on 3 pages) and the `action.yml` snippet in the README: "Agencies can put this in a client's pipeline with `--fail-on serious`."

**2:20–2:45 · Close**
> "My favorite feature about Fireworks Nexus is {say it in your own words — one real example from the build; e.g. that the same Auto endpoint took screenshots when I turned on vision, and every row still shows which model answered}. In the measured runs, Auto sent most fixes to a fast open model and a few to other models, and every row shows the receipt. The measured results on **6** pages are in the README, and judges can replay this exact run without an API key."

A real routing example from `runs/*.json`: 61 accepted fixes were served by `deepseek-v4p1-flash-1214-ultrafast`, 1 by `deepseek-v4p1-flash-1214`, 3 by `kimi-k3p1-pro-ultrafast`; the 90 contrast fixes were computed deterministically and never sent to a model.

## 3. Nexus screenshots (required, in this order)

1. Nexus **Analytics → Usage**: redact your email and API keys.
2. Nexus **Savings** (https://nexus.fireworks.ai/savings): redact the same.

Take them after the build is done, so the usage covers the whole project. The usage numbers in `README.md` (How Nexus is used §1) match the uploaded screenshots (19 Dec, 15:10 UTC): Savings last 7 days $1 vs an estimated $30 on Claude Opus 5.5 ($29 saved, 96.3%), 94% cache hit rate; 78.68M tokens over 14 days.

## 4. Checklist before submitting (target 08:00 WIB 21 Dec, hard deadline 11:59 WIB)

- [x] Public repo `PugarHuda/ramah` pushed; first line of the README discloses AI use (Claude Code via Nexus Auto)
- [x] Replay URL (https://ramah-replay.vercel.app), example PR URL (https://github.com/PugarHuda/ramah-demo-site/pull/1) and Nexus usage numbers filled in `README.md` and `JUDGE.md`
- [ ] Tag `v1.0.0-submission` pushed
- [ ] Video uploaded, human voice, says "My favorite feature about Fireworks Nexus is…"
- [ ] 2 redacted screenshots
- [ ] Description ≤180 chars (175-char version above)
- [ ] Replay link and example PR link work in a private/incognito window
