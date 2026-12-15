import { expect, expectAccessible, expectNoSidewaysScroll, resetData, screenshot, test } from './fixtures.ts';

test.beforeEach(({ page }) => resetData(page));
test.afterAll(async ({ request }) => {
  await request.post('/__test/reset');
});

test('trader: what to buy, buying it, selling it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Trader' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Trader' })).toBeVisible();
  const buy = page.getByRole('region', { name: 'Buy now' });
  await expect(buy).toContainText('Runecloth');
  await expect(buy).toContainText('18% under its usual');
  await expect(buy).not.toContainText('Essence of Water'); // sells too slowly
  const sell = page.getByRole('region', { name: 'Sell and relist' });
  await expect(sell.locator('tbody tr').filter({ hasText: 'Thick Leather' })).toContainText('Sell now');
  await expect(sell.locator('tbody tr').filter({ hasText: 'Wool Cloth' })).toContainText('List and wait');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'trader');
  await expectAccessible(page);

  // Buying moves it to the things to sell, and its cost out of the gold.
  await buy.locator('tbody tr').filter({ hasText: 'Runecloth' }).getByRole('button', { name: 'I bought it' }).click();
  const bought = page.getByRole('form', { name: 'Bought Runecloth' });
  await bought.getByLabel('How many').fill('10');
  await bought.getByLabel('Paid for each').fill('lots');
  await bought.getByRole('button', { name: 'Save' }).click();
  await expect(bought.getByRole('alert')).toContainText('Write the price like');
  await bought.getByLabel('Paid for each').fill('9s 80c');
  await screenshot(page, 'trader-bought');
  await bought.getByRole('button', { name: 'Save' }).click();
  const held = sell.locator('tbody tr').filter({ hasText: 'Runecloth' });
  await expect(held).toContainText('10×');
  await expect(page.getByLabel('Your gold', { exact: true }).getByRole('textbox').first()).toHaveValue('39g 2s');

  await held.getByRole('button', { name: 'Sold' }).click();
  const sold = page.getByRole('form', { name: 'Sold Runecloth' });
  await sold.getByLabel('How many').fill('10');
  await sold.getByLabel('Sold for, each').fill('12s');
  await sold.getByRole('button', { name: 'Save' }).click();
  await expect(held).toHaveCount(0);
  const rules = page.getByRole('region', { name: 'Your gold and rules' });
  await expect(rules).toContainText('+16s'); // 10 × (11s 40c − 9s 80c)
});

test('trader: the buy tips as an Auctionator shopping list', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/trader');
  const buy = page.getByRole('region', { name: 'Buy now' });
  await expect(buy).toContainText('Runecloth');
  await buy.getByRole('button', { name: 'Auctionator list' }).click();
  const field = buy.getByLabel('Paste this into Auctionator');
  const text = await field.inputValue();
  expect(text).toMatch(/^Tinker Forever\^"/);
  // An exact search for each tip, with the most to pay in gold and how many to buy.
  expect(text).toMatch(/\^"Runecloth";;;;;;;;;\d+\.\d{5};;#;;\d+(\^|$)/);
  expect(text).toContain('"Heavy Leather";');
  await expectNoSidewaysScroll(page);
  await screenshot(page, 'trader-auctionator');
  await expectAccessible(page);

  await buy.getByRole('button', { name: 'Copy' }).click();
  await expect(buy.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
});

test('trader: the rules change the list, and hidden items can come back', async ({ page }) => {
  await page.goto('/trader');
  const buy = page.getByRole('region', { name: 'Buy now' });
  await expect(buy).toContainText('Heavy Leather');
  const rules = page.getByRole('region', { name: 'Your gold and rules' });
  await expect(rules.getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
  await rules.getByLabel('Price drop').fill('16');
  await expect(buy).not.toContainText('Heavy Leather');
  await expect(buy).toContainText('Runecloth');
  await buy.getByRole('button', { name: 'Hide Runecloth' }).click();
  await expect(buy).toContainText('Nothing fits your rules right now.');
  await expect(buy.getByRole('button', { name: 'Auctionator list' })).toHaveCount(0);
  await page.reload();
  await expect(rules.getByLabel('Price drop')).toHaveValue('16');
  await rules.getByRole('button', { name: 'Show Runecloth again' }).click();
  await expect(buy).toContainText('Runecloth');
  await rules.getByRole('button', { name: 'Balanced' }).click();
  await expect(buy).toContainText('Heavy Leather');
});

test('trader: leaving right after a change saves it, and a failed refresh keeps the page', async ({ page, problems }) => {
  await page.goto('/trader');
  await page.getByRole('button', { name: 'Bold' }).click();
  await page.getByRole('button', { name: 'Simulate' }).click();
  await page.getByRole('button', { name: 'Buy and sell' }).click();
  await expect(page.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await (await page.request.get('/api/trader')).json()).settings.minDropPct).toBe(7);

  await page.route('**/api/trader', (route) => route.fulfill({ status: 500, json: { error: 'down' } }));
  await page.getByRole('button', { name: 'Hide Runecloth' }).click();
  await expect.poll(() => problems.length).toBeGreaterThan(0);
  await expect(page.getByRole('region', { name: 'Buy now' })).toContainText('Runecloth');
  problems.length = 0; // the failure asked for
});

test('trader: looking an item up and watching it', async ({ page }) => {
  await page.goto('/trader');
  const market = page.getByRole('region', { name: 'Market', exact: true });
  await market.getByRole('searchbox').fill('essence');
  await market.getByRole('button', { name: 'Search' }).click();
  await expect(market.locator('tbody tr')).toContainText('Sells too slowly');
  await market.getByRole('button', { name: 'Watch Essence of Water' }).click();
  await expect(market.getByRole('button', { name: 'Watch Essence of Water' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(market).toContainText('Essence of Water');
  await market.getByRole('searchbox').fill('no such thing');
  await market.getByRole('button', { name: 'Search' }).click();
  await expect(market).toContainText('No item by that name');
});

test('trader: simulating rules and racing them', async ({ page }) => {
  await page.goto('/trader');
  await page.getByRole('button', { name: 'Simulate' }).click();
  const replay = page.getByRole('region', { name: 'Replay the past' });
  await replay.getByRole('button', { name: 'Bold' }).click();
  await replay.getByRole('button', { name: 'Run it' }).click();
  await expect(replay).toContainText('Cautious guess');
  await expect(replay.getByRole('img', { name: /Worth of the pretend gold/ })).toBeVisible();
  const race = page.getByRole('region', { name: 'Race with pretend gold' });
  await expect(race.locator('tbody tr')).toHaveCount(4);
  await expectNoSidewaysScroll(page);
  await screenshot(page, 'trader-simulate');
  await expectAccessible(page);

  // A week is too short to look for better rules.
  await replay.getByLabel('Look for better rules too').check();
  await replay.getByRole('button', { name: 'Run it' }).click();
  await expect(replay).toContainText('Not enough prices yet');

  await replay.getByRole('button', { name: 'Make these my rules' }).click();
  await expect(replay).toContainText('These are your rules now.');
  await page.getByRole('button', { name: 'Buy and sell' }).click();
  await expect(page.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');

  // Starting the race over asks first.
  await page.getByRole('button', { name: 'Simulate' }).click();
  await race.getByLabel('Gold each').fill('10g');
  await race.getByRole('button', { name: 'Start over' }).click();
  await race.getByRole('button', { name: /Yes, drop this race/ }).click();
  await expect(race).toContainText('0 / 0');
});
