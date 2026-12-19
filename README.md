# Tinker Forever

Analysis tools for WoW: Forever: which professions make gold, and at what skill level. Recipes, materials, gathering, what is cheap to craft and profitable to sell, and vendor flips.

<a href="https://foreverdb.net">Data by <img src="docs/foreverdb-logo.svg" alt="" width="16" height="16" align="absmiddle"> ForeverDB.net</a>

Design: the site plan is in [`tinker-forever.md`](tinker-forever.md), the UI mockups in [`design/`](design/).

## What's in it

- **Recipes:** per profession, what each recipe costs to craft (materials at the cheaper of AH and vendor), what it sells for on the AH after the cut and to a vendor, how many sell per day, and how hard the recipe is to get.
- **By skill level:** the ranks, what you can make for profit at your skill, and what opens up next.
- **Gathering:** for each herb, its raw AH value against its best crafted use, and where to find it.
- **Materials:** everything the enabled professions use, with a 7-day price trend.
- **Vendor flips:** items to buy on the AH and sell to a vendor, directly or after one craft, with optional Telegram alerts.
- **Trader:** what is under its usual price now, what to do with what you bought, and simulations of your trading rules: a replay of past prices and a race with pretend gold. Tips need three days of hourly prices.
- **Status:** data sources, the ForeverDB budget, enabled professions and settings.

Two processes from one image: the **web server** (API and site) and the **worker**, which takes an hourly Blizzard AH snapshot, estimates sales by following single auctions between snapshots, finds flips, and syncs recipes and gathering data from ForeverDB. Everything lives in Postgres.

## Development

Needs Node 26, pnpm and Docker.

```sh
pnpm install
pnpm exec playwright install chromium
cp .env.example .env
pnpm db:up        # Postgres 18 in Docker on localhost:54329
pnpm db:seed      # sample data: Alchemy, Herbalism, a week of AH history
pnpm dev          # http://localhost:5173
```

`pnpm verify` runs everything: lint, types, unit and integration tests, the build, and Playwright at desktop and phone width (screenshots in `test-results/screens/`). [`CLAUDE.md`](CLAUDE.md) describes how changes are checked before they count as done.

## Live data

- **Blizzard AH and vendor sell prices:** a Battle.net API client from https://develop.battle.net/access/clients (`BNET_CLIENT_ID`, `BNET_CLIENT_SECRET`).
- **Recipes and gathering:** a ForeverDB API key (`FOREVERDB_API_KEY`), a paid subscription from https://foreverdb.net/developers. Without it the recipe side stays empty or on sample data.
- **Alerts (optional):** a Telegram bot from @BotFather (`TELEGRAM_BOT_TOKEN`). Message the bot once, then find `TELEGRAM_CHAT_ID` in `https://api.telegram.org/bot<token>/getUpdates`.

The site starts with EU Alliance house 111. To change it (the first house prices the site):

```sh
pnpm admin houses                   # lists the houses Blizzard knows
pnpm admin set-houses 111:Alliance  # ID:NAME ...
```

A fresh database starts in live mode. After `pnpm db:seed`, `pnpm db:seed --live` drops the sample data (and its sample house) and switches back.

## Deploy

On the home server, next to an existing Postgres:

1. Create a database and role for the app, for example `create role tinker_forever login password '...'; create database tinker_forever owner tinker_forever;`.
2. `cp .env.example .env` and set `TF_SECRETS_FILE`. Copy `tinker-forever.env.example` to that path, fill it in (`DATABASE_URL` and the keys above), `chmod 600`.
3. `./deploy.sh` builds the image and starts `tinker-forever-web` (port 8095, no auth: LAN/tailnet only) and `tinker-forever-worker`.
4. The house defaults to 111; to change it: `docker exec tinker-forever-worker node src/scripts/admin.ts set-houses ID:NAME`.

To update, with the server's checkout on `main`: git refuses a push to the branch a checkout has checked out, so push to a side branch and fast-forward there.

```sh
git push -f <server>:<path-to-checkout> main:refs/heads/incoming
ssh <server> 'cd <path-to-checkout> && git merge --ff-only incoming && git branch -D incoming && ./deploy.sh'
```

The web server and the worker both apply new migrations on start.

Logs: `docker logs -f tinker-forever-worker`. The Status page shows when each source last ran and what failed.
