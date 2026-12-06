# Tinker Forever

A self-hosted site that shows which WoW: Forever professions make gold, and at what skill level. The product design is `tinker-forever.md`; the UI mockups in `design/` set the look of every page.

Node 26 runs the TypeScript directly (type stripping): imports end in `.ts`, and only erasable syntax compiles (no `enum`, `namespace` or constructor parameter properties). One process serves the API and the built client (`src/server`, `web/`); a second, the worker (`src/worker/main.ts`), fetches upstream data. Postgres 18. Commands are in `package.json`.

## Rules the code doesn't show

- Money is copper, as a JS number. `null` means unknown: the UI shows it as missing, never as 0, and nothing invents a fallback value.
- A value that may come from Classic data or a fallback source carries its source (`*_source` columns, `source` fields), and the UI labels it with the `C` tag.
- `src/domain` and `src/shared` are pure: no database, no network. `src/shared` is bundled into the browser too.
- Upstream APIs (Blizzard, ForeverDB, Telegram) are reached through clients that take a `fetch` function; tests pass fakes from `test/`. Tests stay offline.
- The ForeverDB mapping (`src/worker/foreverdb/mapping.ts`) is checked against real responses of build 1.60.1; `test/fake-foreverdb.ts` mirrors those shapes with made-up values. Real responses never go into the repo: they carry marks that identify our key. They are kept in `upstream_raw`, so a mapping fix replays them without spending request budget.
- Migrations are append-only once deployed: a change is a new numbered file in `migrations/`.
- Committed files hold no host-specific values (hostnames, home paths, usernames). Those live in the gitignored `.env`.

## Test databases

Integration and end-to-end tests create their own databases on the local dev Postgres (`pnpm db:up`, 127.0.0.1:54329), from the fixed credentials in `test/pg.ts`. They never read `DATABASE_URL` or `.env`, so no test can drop a database on a shared server. Keep that property when you touch the harness.

## Done means verified

Every change goes through these steps. A step is complete only at its criterion.

1. **Tests with the change.** Pure logic gets a `*.test.ts` beside it. SQL, API and worker flows get a `*.int.test.ts` (one fresh database per file via `createTestDb`). Anything a user sees gets a spec in `e2e/`, using the fixtures in `e2e/fixtures.ts`. Complete when every changed behaviour has a test that goes red without the change.
2. **`pnpm db:up`, then `pnpm verify`.** It runs lint, types, unit, integration, build and the Playwright tests at desktop and phone width. A Playwright test fails by itself on a console error, a page error, a failed or 4xx/5xx request, or an axe (WCAG AA) violation. Complete at exit 0; on red, fix the cause and rerun the whole command.
3. **Look at the pages.** For every page the change touches, Read `test-results/screens/<page>.desktop.png` and `<page>.phone.png` and compare them with that page's mockup (`pnpm design:shots` renders the mockups to `test-results/design/`). Check layout, colours, fonts, money formatting, missing values, and that nothing is cut off or overlaps at phone width. Complete when you have seen every affected screenshot and fixed each difference or can say why it is intended.
4. **Review in a fresh context** (`/code-review`) and fix what survives.

Report with the summary lines of `pnpm verify` and the screenshots you checked.

## Running it

- `pnpm db:up && pnpm db:seed && pnpm dev`: sample data (labelled as such in the UI), API on :8095, client with live reload on :5173.
- Live data: put `BNET_CLIENT_ID` and `BNET_CLIENT_SECRET` in `.env`, run `pnpm db:seed --live` (drops the sample data; the house goes back to 110), then `pnpm worker`.
- Deploying is a separate step; host details are in `CLAUDE.local.md`.
