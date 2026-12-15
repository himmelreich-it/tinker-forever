import { expect, expectAccessible, expectNoSidewaysScroll, screenshot, test } from './fixtures.ts';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('tf.skill.alchemy')) localStorage.setItem('tf.skill.alchemy', '140');
  });
});

test('the start page is the recipe overview of the first crafting profession', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/recipes\/alchemy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Alchemy' })).toBeVisible();
  await expect(page.getByText('AH snapshot 12 min ago · AH cut 5%')).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Sample data');
  await expect(page.getByRole('link', { name: /ForeverDB\.net/ }).first()).toHaveAttribute('href', 'https://foreverdb.net');
});

test('recipes are priced, sorted by AH profit, and say how they are learned', async ({ page }) => {
  await page.goto('/recipes/alchemy');
  const rows = page.locator('tbody tr');
  // Recipes above your skill are hidden until you ask for them.
  await expect(rows).toHaveCount(13);
  await page.getByRole('button', { name: 'Hide above skill' }).click();
  await expect(rows).toHaveCount(15);
  await expect(rows.first()).toContainText('Elixir of Agility');
  await expect(rows.first()).toContainText('Learnable at 185');
  await expect(rows.first()).toContainText('missing'); // no vendor price known
  await expect(rows.first()).toContainText('Quest · hard');

  const healing = rows.filter({ has: page.locator('td:first-child').getByText('Minor Healing Potion', { exact: true }) });
  await expect(healing).toHaveCount(1);
  await expect(healing).toContainText('Peacebloom, Silverleaf, Empty Vial');
  await expect(healing.locator('td').nth(4)).toContainText('14s 80c');
  await expect(healing).toContainText('Grey · no skill-ups');

  // What it does, and what is put up for sale apart from what sells.
  await expect(healing).toContainText('Use: Heals you for about 100 health.');
  await expect(rows.filter({ hasText: 'Mana Well' })).toContainText('Effect not known yet');
  const sales = healing.locator('td').nth(1);
  await expect(sales).toContainText(/~4\d sold\s*\d+ sure\s*~9\d posted\s*120 listed now/);
  // In sight without scrolling the table sideways, on a phone too.
  const box = await sales.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

  await expect(page.getByText('Profitable up to skill 140')).toBeVisible();
  await expectNoSidewaysScroll(page);
  await screenshot(page, 'recipes');
  await expectAccessible(page);
});

test('filters, search, sorting and your skill narrow the list', async ({ page }) => {
  await page.goto('/recipes/alchemy');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(13);

  // Learn sources combine; All clears them.
  const all = page.getByRole('button', { name: 'All', exact: true });
  const trainer = page.getByRole('button', { name: 'Trainer', exact: true });
  const vendor = page.getByRole('button', { name: 'Vendor', exact: true });
  await vendor.click();
  await expect(rows).toHaveCount(2);
  await trainer.click();
  await expect(rows).toHaveCount(11);
  await expect(trainer).toHaveAttribute('aria-pressed', 'true');
  await expect(vendor).toHaveAttribute('aria-pressed', 'true');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await vendor.click();
  await expect(rows).toHaveCount(9);
  await all.click();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(trainer).toHaveAttribute('aria-pressed', 'false');
  await expect(rows).toHaveCount(13);

  // Show what opens above your skill too.
  const hideAbove = page.getByRole('button', { name: 'Hide above skill' });
  await expect(hideAbove).toHaveAttribute('aria-pressed', 'true');
  await hideAbove.click();
  await expect(rows).toHaveCount(15);

  await page.getByRole('searchbox', { name: 'Search recipes' }).fill('500 health');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Greater Healing Potion');
  await page.getByRole('searchbox', { name: 'Search recipes' }).fill('kingsblood');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Greater Healing Potion');
  await page.getByRole('searchbox', { name: 'Search recipes' }).fill('');

  await page.getByRole('button', { name: /Sold \/ day/ }).click();
  await expect(rows.first()).toContainText('Minor Healing Potion');

  await hideAbove.click();
  await page.getByLabel('Skill up to').fill('50');
  await expect(page.getByText('Profitable up to skill 50')).toBeVisible();
  // Mana Well's learn skill is unknown: it stays in the list rather than being guessed away.
  await expect(rows).toHaveCount(7);
  await expect(page.getByText('7 recipes', { exact: true })).toBeVisible();
  const manaWell = rows.filter({ has: page.locator('td:first-child').getByText('Mana Well', { exact: true }) });
  await expect(manaWell.locator('td').nth(2)).toContainText('? · 50 · 70 · 90');

  // Your skill is remembered in this browser.
  await page.reload();
  await expect(page.getByLabel('Skill up to')).toHaveValue('50');
});
