# Stagon

Stagon (σταγών, Ancient Greek for “a drop”) is a coffee-specific V60 brewing journal. Dial in a small test brew, track the coffee and grind setting, and compare the cups that work.

[Open the live Stagon app](https://the-small-cup-v60.lacybluff128.chatgpt.site/)

**Features**
- One-tap recent coffees, 5–60 g recipe scaling, direct K-Ultra dial input and click nudges
- Brew stopwatch, configurable 2–6 pour guidance, bloom/pour timings, flavor tags and repeatable recipes
- Immediate brew-save confirmation with per-entry sync status and journal shortcut
- Optional 0–10 cup scores, editable ratings on existing brews and highest-rated sorting
- Private, searchable brew history with side-by-side comparison and CSV export
- Cloudflare D1 (SQLite) persistence with offline local caching and automatic sync
- Multi-user sign-in, with journal/profile data isolated by authenticated account
- Responsive light/dark interface, interactive public recipe preview, SEO metadata and home-screen icons

## Appearance

Stagon follows your device’s appearance by default. The theme toggle persists your preference across visits on that browser. The public landing page includes a working sample recipe calculator, feature tour, and FAQ.

## Brew workflow

Choose a recent coffee to restore its roaster, name/origin, roast, process and variety without changing your recipe. Pick a dose preset or enter 5–60 g in 0.1 g steps, set your ratio, and enter K-Ultra notation (e.g. 0.8.5) or adjust one click at a time. Select 2–6 pours including the bloom, and adjust bloom wait and start-to-start intervals. The schedule shows the suggested start time, additional water and cumulative scale target for each pour. New journal entries preserve the planned schedule; old entries are not backfilled with invented timings. Each larger brew needs an appropriately sized dripper and vessel.

After tasting, record an optional 0–10 cup score. The Journal supports changing or clearing prior scores and sorting highest-rated first (unrated brews last). Scores appear in the comparison view and CSV export. Repeat starts a new, unrated cup.

## Architecture

- `web/`: HTML, CSS and vanilla JavaScript
- `worker/index.js`: Cloudflare Worker ESM; serves the app and authenticated JSON API
- `drizzle/`: ordered SQLite/D1 schema migrations
- `scripts/build.mjs`: embeds the static assets and packages the Worker
- `tests/`: Node test runner and in-memory SQLite adapter that implements the narrow D1 interface

No API keys, account records, production project ID or database contents are included.

## Run locally

Requires Node.js 24+ (built-in `node:sqlite`). There are no package dependencies.

```sh
cp .openai/hosting.example.json .openai/hosting.json
npm run build
npm test
npm run dev
```

Visit http://127.0.0.1:4173. To preview the anonymous landing page, add `?anonymous=1`. The development server uses an ephemeral SQLite database and a simulated identity; it is not production authentication. Run on loopback only.

## Deploy

The current production architecture uses a ChatGPT Sites deployment backed by Cloudflare Workers and the `DB` D1 binding. Copy the example hosting manifest, replace the placeholder project ID with your own site's ID, apply the ordered migrations, and deploy the output under `dist/`. Do not commit your deployment-specific manifest.

Authentication is provided by the Sites dispatch gateway. The Worker expects trusted `oai-authenticated-user-id` and `oai-authenticated-user-email` headers; sign-in/sign-out routes are provided by the gateway. **Do not expose the Worker directly to the public internet with client-supplied identity headers.** For another hosting platform, replace the identity integration with that platform's verified session/auth middleware, strip untrusted identity headers, and implement the sign-in and sign-out routes before allowing access. The app uses no standalone password or passkey implementation.

Optional runtime secret `LEGACY_OWNER_EMAIL` enables migration of the original single-owner browser cache to that owner's authenticated account. Leave unset for new installations. Never commit its value. Every current user has an account-scoped browser cache; mismatched account requests are rejected.

### Sync semantics

Brew IDs are immutable. Imports and retries are idempotent; tombstones stop deleted brews from reappearing on another device. Current coffee/recipe preferences use last-write-wins timestamps. Offline changes are retried on reconnect, focus and while the app is open. Open the app on a device with old entries to import them; browser-only data cannot be migrated remotely. The timer is a foreground stopwatch, not a background alarm.

## License

MIT.
