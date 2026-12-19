import { expect, expectAccessible, expectNoSidewaysScroll, resetData, screenshot, test } from './fixtures.ts';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('tf.skill.alchemy')) localStorage.setItem('tf.skill.alchemy', '140');
    if (!localStorage.getItem('tf.skill.herbalism')) localStorage.setItem('tf.skill.herbalism', '128');
  });
});

test('by skill level: ranks, what to make now, what opens next', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'By skill level' }).click();
  await expect(page).toHaveURL(/\/skills\/alchemy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'The road to 300' })).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toContainText('Expert');

  const now = page.getByRole('region', { name: 'Make now for profit' });
  await expect(now.locator('.row').first()).toContainText('Healing Potion');
  const soon = page.getByRole('region', { name: /Opens in the next 40 points/ });
  await expect(soon).toContainText('Greater Healing Potion');
  await expect(soon).not.toContainText('Elixir of Agility'); // 185 is more than 40 points away
  await expect(page.getByRole('region', { name: 'Next worthwhile step' })).toContainText('Greater Healing Potion');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'skills');
  await expectAccessible(page);

  // Moving the slider moves everything with it, and the recipe page follows.
  await page.getByLabel('Your skill', { exact: true }).fill('60');
  await expect(page.locator('[aria-current="step"]')).toContainText('Journeyman');
  await expect(soon).toContainText('Elixir of Wisdom');
  await page.getByRole('link', { name: 'Recipes' }).click();
  await expect(page.getByLabel('Skill up to')).toHaveValue('60');
});

test('skill track: a pin shows its recipe on hover and focus, and opens its page', async ({ page }) => {
  await page.goto('/skills/alchemy');
  const pin = page.getByRole('link', { name: 'Elixir of Wisdom, learnable at 90' });
  const card = page.getByRole('tooltip');
  await expect(card).toHaveCount(0);

  await pin.hover();
  await expect(card).toContainText('Elixir of Wisdom');
  await expect(card).toContainText('Profit on the AH');
  await expect(card).toContainText('Mageroyal');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: `test-results/screens/skills-hover.${test.info().project.name}.png` });
  await expectAccessible(page);

  // Escape puts it away, and so does moving off; keyboard focus shows it too.
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await pin.focus();
  await expect(card).toContainText('Elixir of Wisdom');
  await pin.blur();
  await expect(card).toHaveCount(0);

  // The cards at both ends of the track stay inside the page.
  for (const end of ['first', 'last'] as const) {
    await page.locator('.pin')[end]().focus();
    await expect(card).toBeVisible();
    await expectNoSidewaysScroll(page);
  }

  await pin.click();
  await expect(page).toHaveURL(/\/recipes\/alchemy\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Elixir of Wisdom' })).toBeVisible();
});

test('recipe page: what it makes, and where every ingredient comes from', async ({ page }) => {
  await page.goto('/recipes/alchemy');
  await page.locator('tbody').getByRole('link', { name: 'Minor Healing Potion', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Minor Healing Potion' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('14s 80c');
  await expect(page.getByText('Use: Heals you for about 100 health.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText(/\d+ sure · ~9\d posted · 120 listed now/);

  const item = (name: string) => page.getByRole('listitem', { name, exact: true });
  await expect(item('Peacebloom')).toContainText('Gather at skill 1');
  await expect(item('Peacebloom')).toContainText('Elwynn Forest');
  await expect(item('Peacebloom')).toContainText('310 listed');
  const vial = item('Empty Vial');
  await expect(vial).toContainText('Mara Glassblower, Stormwind City');
  await expect(vial).toContainText('for 5');
  await expect(vial).not.toContainText('Zuljara'); // Horde only
  await expect(page.getByRole('region', { name: 'How to learn it' })).toContainText('Trainer');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'recipe');
  await expectAccessible(page);

  await page.getByRole('link', { name: 'All Alchemy recipes' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Alchemy', exact: true })).toBeVisible();

  // From one recipe to the one that makes its ingredient, and back out with the browser's button.
  await page.locator('tbody').getByRole('link', { name: 'Lesser Healing Potion', exact: true }).click();
  await item('Minor Healing Potion').getByRole('link', { name: 'Minor Healing Potion' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Minor Healing Potion' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Lesser Healing Potion' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Alchemy', exact: true })).toBeVisible();

  // A herb only found as a by-product says which node to look for.
  await page.goto('/materials');
  await page
    .locator('tbody tr')
    .filter({ has: page.getByText('Swiftthistle', { exact: true }) })
    .getByRole('link')
    .filter({ hasNotText: 'Swiftthistle' }) // its own name links to its price history
    .first()
    .click();
  await expect(item('Swiftthistle')).toContainText('Sometimes from Mageroyal');
});

test('by skill level: says what the recipes make does', async ({ page }) => {
  await page.goto('/skills/alchemy');
  await page.getByRole('slider').fill('140');
  await expect(page.getByRole('region', { name: 'Make now for profit' })).toContainText('Use: Heals you for about 300 health.');
  await expect(page.getByRole('region', { name: 'Opens in the next' })).toContainText('Use: Heals you for about 500 health.');
  await page.getByRole('link', { name: 'Swiftness Potion, learnable at 60' }).hover();
  await expect(page.getByRole('tooltip')).toContainText('Use: You run half again as fast for 15 seconds.');
});

test('gathering: raw value against the best crafted use, and where to find it', async ({ page }) => {
  await page.goto('/gathering/herbalism');
  await expect(page.getByRole('heading', { level: 1, name: 'Herbalism' })).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(13);

  await page.getByRole('button', { name: 'Briarthorn' }).click();
  const detail = page.getByRole('region', { name: 'Briarthorn' });
  await expect(detail.locator('li').first()).toContainText('Westfall');
  await expect(detail.locator('li').first()).toContainText('264 nodes');
  await expect(detail).toContainText('Craft it');
  await expect(page.locator('[aria-current="true"]')).toContainText('115 – 170');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'gathering');
  await expectAccessible(page);
});

test('fishing: one row per fish, with its catch chance per zone', async ({ page }) => {
  await resetData(page);
  const res = await page.request.put('/api/settings', { data: { professions: { fishing: true, cooking: true } } });
  expect(res.ok()).toBe(true);
  await page.goto('/gathering/herbalism');
  await page.getByRole('navigation', { name: 'Profession' }).getByRole('link', { name: 'Fishing' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Fishing' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Fish' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(4);

  await page.getByRole('button', { name: 'Raw Bristle Whisker Catfish' }).click();
  const detail = page.getByRole('region', { name: 'Raw Bristle Whisker Catfish' });
  await expect(detail.locator('li').first()).toContainText('Wetlands');
  await expect(detail.locator('li').first()).toContainText('63% of catches');
  await expect(detail.locator('li').first()).toContainText('120 caught');
  await expect(detail.locator('li').last()).toContainText('0.4% of catches');
  await expect(detail).toContainText('Sell raw');
  await expect(page.getByText('no skill-ups')).toHaveCount(0);

  // Fishing is gathered, not crafted: it isn't offered among the recipe pages.
  await page.goto('/recipes/alchemy');
  await expect(page.getByRole('heading', { level: 1, name: 'Alchemy' })).toBeVisible();
  const crafts = page.getByRole('navigation', { name: 'Profession' });
  await expect(crafts.getByRole('link', { name: 'Cooking' })).toBeVisible();
  await expect(crafts.getByRole('link', { name: 'Fishing' })).toHaveCount(0);

  await page.goto('/gathering/fishing');
  await expect(page.locator('tbody tr')).toHaveCount(4);
  await expectNoSidewaysScroll(page);
  await screenshot(page, 'gathering-fishing');
  await expectAccessible(page);
  await resetData(page);
});

test('materials: cheapest source, trend and uses, filterable by kind', async ({ page }) => {
  await page.goto('/materials');
  await expect(page.getByRole('heading', { level: 1, name: 'Materials' })).toBeVisible();
  const vial = page.locator('tbody tr').filter({ hasText: 'Empty Vial' });
  await expect(vial).toContainText('Vendor · Alchemy supplies');
  await expect(vial).toContainText('Minor Healing Potion');
  await expect(
    page
      .locator('tbody tr')
      .filter({ hasText: 'Peacebloom' })
      .getByRole('img', { name: /Price over the last 7 days/ }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Vendor', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: 'All', exact: true }).click();

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'materials');
  await expectAccessible(page);
});

test('vendor flips: what to buy, what it sells for, what it needs; alerts switch', async ({ page }) => {
  await resetData(page);
  await page.goto('/flips');
  await expect(page.getByRole('heading', { level: 1, name: 'Vendor flips' })).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Minor Mana Potion');
  await expect(rows.first()).toContainText('Alchemy 25');
  await expect(rows.nth(1)).toContainText('Nothing');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'flips');
  await expectAccessible(page);

  // What a flip buys links to its price history.
  await rows.first().getByRole('link', { name: 'Silverleaf' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Silverleaf' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Silverleaf: auction house prices/ })).toBeVisible();
  await page.goBack();
  await rows.nth(1).getByRole('link', { name: 'Mageweave Cloth' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mageweave Cloth' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Mageweave Cloth: auction house prices/ })).toBeVisible();
  await page.goBack();

  await page.getByRole('button', { name: 'Buy → vendor', exact: true }).click();
  await expect(rows).toHaveCount(1);

  const alerts = page.getByRole('switch', { name: 'Telegram alerts' });
  await expect(alerts).toHaveAttribute('aria-checked', 'false');
  await alerts.click();
  await expect(alerts).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Telegram alerts' })).toHaveAttribute('aria-checked', 'true');
  await resetData(page);
});

test('status: sources, budget, professions and settings', async ({ page }) => {
  await resetData(page);
  await page.goto('/status');
  await expect(page.getByRole('heading', { level: 1, name: 'Status' })).toBeVisible();
  const sources = page.getByRole('region', { name: 'Data sources' });
  await expect(sources).toContainText('Blizzard AH · Alliance');
  await expect(sources).toContainText('12 min ago');
  await expect(sources).toContainText('Failed: Timed out');
  await expect(page.getByRole('region', { name: 'ForeverDB budget' })).toContainText('1,240 / 10,000');
  await expect(page.getByRole('region', { name: 'Enabled professions' })).toContainText('Fishing' + 'Secondary · feeds Cooking');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'status');
  await expectAccessible(page);

  // Turning on Blacksmithing suggests its gathering partner.
  await page.getByRole('switch', { name: 'Enable Blacksmithing' }).click();
  await expect(page.getByRole('note').filter({ hasText: 'Blacksmithing is fed by Mining' })).toBeVisible();
  await page.getByRole('button', { name: 'Enable Mining' }).click();
  await expect(page.getByRole('switch', { name: 'Enable Mining' })).toHaveAttribute('aria-checked', 'true');

  // An empty AH cut isn't saved as 0%.
  await page.getByLabel('AH cut').fill('');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('the AH cut must be a number from 0 to 50');
  await expect(page.getByText('Saved.')).toHaveCount(0);
  expect((await (await page.request.get('/api/status')).json()).data.ahCutPct).toBe(5);

  // The AH cut changes what the recipe page shows.
  await page.getByLabel('AH cut').fill('10');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.goto('/recipes/alchemy');
  await expect(page.getByText('AH cut 10%')).toBeVisible();
  await resetData(page);
});

test('an unknown page says so', async ({ page }) => {
  await page.goto('/nowhere');
  await expect(page.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
});
