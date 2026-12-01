# Tinker Forever

A self-hosted website that shows which WoW: Forever professions make gold, and at what skill level. It runs on the home server and refreshes its data in the background.

## Goal

The question behind it: "If I train this profession, what can I make at each skill level, what does it cost, what does it sell for, and does it actually sell?" The site answers that per profession, so a profession can be picked and levelled with selling in mind rather than just for skill-ups.

Vendor flipping (buying on the AH and selling to a vendor, directly or after crafting) stays part of the picture. Most of those flips need a profession and a skill level too, even First Aid has to be trained. So they belong in the same overview rather than in a separate tool.

## Scope: enabled professions

Professions can be switched on and off. Only enabled professions are fetched, refreshed and shown. We start with **Herbalism and Alchemy**, a natural pair: Herbalism supplies Alchemy's herbs.

This matters mostly because of ForeverDB's free tier: 30 requests per minute and 5,000 per day. Enabling one profession at a time keeps the first data load within that budget. More professions can be enabled later without changing anything else.

## What the site shows

### Per profession: the recipe overview
One row per recipe, sortable and filterable:

- **Materials:** what it needs, and what that costs. Materials are priced at the AH, or at a vendor when a vendor sells them (thread, vials). The cheaper option wins.
- **Sell value:** to a vendor, and on the AH after the AH cut.
- **Profit:** both ways, per craft.
- **Does it sell:** an estimate of how many sell per day, plus how much is listed. A high AH price is meaningless if nobody buys.
- **How easy it is to get the recipe:** trainer (easy), vendor (medium, harder with limited stock or one faction only), quest or drop (hard). Includes the training cost.
- **Skill level:** the skill needed to learn it, and when it turns orange, yellow, green and grey.

### Per profession: by skill level
The same data laid out along the skill range: what becomes available at each rank (Apprentice, Journeyman, Expert, Artisan), what the rank costs and which character level it needs. At any skill level it should be clear what you can already make for profit, and what the next worthwhile step is.

Filling in your current skill per profession narrows everything to what you can do now, and shows what opens up soon.

### Gathering professions
Herbalism has hardly any recipes. Its view is about what you can gather at which skill, where, and what those herbs are worth and how well they sell. It links to Alchemy: for each herb, compare selling it raw with crafting it yourself.

ForeverDB covers this reasonably well:
- every herb (and mining vein) with the skill it needs
- per zone, how many of each there are
- the best zones for each skill range

It doesn't give coordinates or faction. The spawn counts are Classic data until players' addons have seen them in Forever, and are labelled as such. Whether herbs link directly to their item, so we can price them, has to be checked in the actual response.

### Profession pairings
Which gathering profession feeds which crafting profession is a small, hand-maintained list rather than something we derive: Herbalism → Alchemy, Mining → Blacksmithing and Engineering, Skinning → Leatherworking, and so on. Enabling a crafting profession suggests its gathering partner.

### Materials
All materials used by the enabled professions in one list: price, trend, how well they sell, and which recipes use them.

### Vendor flips
Live opportunities to buy on the AH and sell to a vendor, directly or after one craft. Each one shows the profession and skill needed, so you see straight away whether you can do it. Phone alerts via Telegram remain an option.

### Status
When each data source was last refreshed, how much of the ForeverDB daily budget is used, and anything that failed.

## Data sources

| What | Source | Notes |
|---|---|---|
| Recipes, materials, yields, skill levels | ForeverDB | Taken from the Forever game files on each new game build. Classic-derived values are labelled. |
| How recipes are learned, training costs | ForeverDB | Trainers and vendors per faction, quests, drops. Some training costs are Classic values, labelled. |
| Gathering (what can be gathered at which skill, where) | ForeverDB | Skill per herb or vein, counts per zone, best zones per skill range. No coordinates; spawn counts partly Classic. |
| Vendor sell prices | Blizzard API first, ForeverDB for the gaps | Blizzard's Forever item data misses about 43% of items seen on the AH. |
| Vendor buy prices | ForeverDB | Including limited stock and reputation discounts. |
| Live AH listings | Blizzard API | Hourly. Current listings only: no sales history and no sellers. |
| Price history and "sold per day" | Own hourly snapshots of the Blizzard data | Estimated from listings that disappear well before expiring. Forever AH does the same and can serve as a cross-check or a stopgap while our own history builds up. |

Not used: Wowhead (no API, no Forever AH prices yet), Classic databases (Forever changed too much).

## Constraints and trade-offs

**ForeverDB rate limits.** 30 requests per minute and 5,000 per day on the free tier. Recipe data only changes with a new game build, so after the first load it barely uses the budget. The background job should spread its calls evenly, keep track of the daily budget, and resume where it left off. The paid tier ($5.99/month, double the limits) is an option if enabling more professions gets slow. It's not needed to start.

**ForeverDB terms.** The site will be reachable over the tailnet via Tailscale's HTTPS serve: only devices and people in the tailnet can open it, not the internet (that would be Tailscale Funnel). So it's semi-public: shareable with friends you add to the tailnet, invisible to everyone else.

The free tier requires a visible link to foreverdb.net wherever the data is shown: a footer link covers that. The remaining risk is that personal keys are disabled if used on any website. A tailnet-only site is far from what that rule targets, but it is still a website, and losing the key stops the recipe side. Options:
- Ask ForeverDB whether this setup is fine with a personal key.
- Take a website key, which is meant for one site.
- Take the paid tier.

Asking is cheap and settles it.

**Our own price history versus Forever AH.** Our own snapshots make us independent and let us choose exactly how "sold per day" is estimated. The cost: it takes a few weeks before the history means much, and the busiest AHs are about 9 MB per hourly pull. Forever AH has that history now but is a third-party dependency. Plan: build our own and use Forever AH for comparison at the start.

**"Sold per day" is an estimate.** Nobody has real sales data. A listing that disappears early may have been bought, or cancelled. Good enough to tell "sells all the time" from "never sells", not for exact numbers.

**Data gaps in Forever.** Blizzard's item data has holes, and some ForeverDB values are still Classic's. The site should show where a value came from, and when a value is missing or uncertain, rather than silently skipping it.

**Faction and houses.** We start with the Alliance AH in the EU region. The neutral Blackwater AH can be added later as a second source to buy from.

**AH cut and deposit.** Blizzard hasn't published a deposit formula or a sale commission for Forever. Guides assume the Classic 5% cut, so the cut is a setting with 5% as the default. The deposit only matters for listings that don't sell, since it's refunded on a sale. Forever started with a 1 silver minimum deposit per listing, which hurt cheap items. Blizzard announced a drop to 1 copper and postponed it to the 17 November maintenance. Whether it's live still needs checking in game. It's shown as a risk note on cheap AH sales rather than built into the profit figure.

## Setup and architecture (high level)

Runs on the Cubi. Python for the background work and the web backend, Postgres for storage, and a plain HTML, JavaScript and CSS front end.

Two parts:
- **Background worker:** fetches from ForeverDB and Blizzard on a schedule and keeps within the rate limits.
- **Website:** reads only from the database.

Both can be one container or two. Two keeps a slow or failing fetch away from the website. One is simpler to run. To decide when we get to the technical design.

## Phases

1. **Herbalism and Alchemy:** recipe overview, skill-level view, materials list, status page. Our own price history starts collecting.
2. **Vendor flips:** brought in from the earlier ahwatch prototype, with the profession and skill needed per flip. Telegram alerts.
3. **More professions,** enabled one at a time. Price history charts.

## Open questions

- **ForeverDB terms:** whether a personal key is fine for a tailnet-only site. To ask ForeverDB.
- **Herbs and items:** whether ForeverDB's gathering data links herbs to their item. Check in the first real response.
- **AH listing price:** whether a Blizzard AH listing's price is per item or for the whole stack. This affects every non-commodity price. To verify with the API key in Claude Code, by comparing a few listings with what the in-game AH shows.
- **Deposit:** whether the 1 copper minimum is live. Check in game.

## Decided

- **Access:** over the tailnet via Tailscale HTTPS serve, not public on the internet.
- **Houses:** the Alliance AH, EU, to start with.
- **Profession pairings:** a hand-maintained list.
- **AH cut:** a setting, default 5%.