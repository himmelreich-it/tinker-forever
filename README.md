# Tinker Forever

Analysis tools for WoW: Forever: auction house, recipes, what is cheap to craft and profitable to sell. More to come.

<a href="https://foreverdb.net">Data by <img src="docs/foreverdb-logo.svg" alt="" width="16" height="16" align="absmiddle"> ForeverDB.net</a>

Design: the site plan is in [`tinker-forever.md`](tinker-forever.md), the UI mockups in [`design/`](design/).

## AH watcher

The first tool is a vendor-flip watcher (see `tinker-forever.md` for the site design). It runs on the home server as two containers:

- **tinker-forever-ahwatch**: `ahwatch.py loop` scans every hour, alerts via Telegram, and appends each scan to `history.db`
- **tinker-forever-web**: `web.py` serves current opportunities and price/profit trends on **:8095** (no auth, LAN/Tailscale only)

Host paths live in `.env` (gitignored; copy `.env.example`), read by both `docker compose` and `deploy.sh`:

| Path | What |
|---|---|
| `$TF_DATA_DIR/config.toml` | config, seeded from `config.example.toml` on first deploy |
| `$TF_DATA_DIR/{items,state}.json`, `history.db` | item cache, alert dedup state, scan history |
| `$TF_SECRETS_FILE` | `BNET_CLIENT_ID`, `BNET_CLIENT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (`chmod 600`) |

### First-time setup

1. Battle.net API client: https://develop.battle.net/access/clients
2. Telegram bot via @BotFather, message it, then get the chat id:
   `TELEGRAM_BOT_TOKEN=... python3 tgnotify.py chat-id`
3. `cp .env.example .env` and set `TF_DATA_DIR` and `TF_SECRETS_FILE`, then `set -a; . ./.env; set +a`.
   `cp tinker-forever.env.example "$TF_SECRETS_FILE"`, fill it in, `chmod 600`.
4. Pick houses and check recipes (one-off containers, before the loop starts alerting):
   ```sh
   docker build -t tinker-forever:local .
   R="docker run --rm -i --env-file $TF_SECRETS_FILE -v $TF_DATA_DIR:/data tinker-forever:local python"
   mkdir -p "$TF_DATA_DIR" && cp -n config.example.toml "$TF_DATA_DIR/config.toml"
   $R ahwatch.py houses               # put your faction's house + Blackwater in config.toml `houses`
   $R ahwatch.py check-recipes        # IDs in the example config were entered from memory
   $R ahwatch.py scan --dry-run --all
   $R tgnotify.py --title test <<< hi
   ```
5. `./deploy.sh`

Logs: `docker logs -f tinker-forever-ahwatch` or Dozzle (:8080). A house returning no listings logs a `WARNING` (wrong id/ruleset, or the undocumented API changed).

## Tests

Offline, with a fake API: `python3 -m unittest -v test_ahwatch`
