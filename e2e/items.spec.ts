import { expect, expectAccessible, expectNoSidewaysScroll, screenshot, test } from './fixtures.ts';

test('item price history: from a recipe, lines over a week or a month', async ({ page }) => {
  await page.goto('/recipes/alchemy');
  await page.locator('tbody').getByRole('link', { name: 'Minor Healing Potion', exact: true }).click();
  await page.getByRole('link', { name: 'Price history' }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Minor Healing Potion' })).toBeVisible();

  const now = page.getByRole('region', { name: 'Now' });
  await expect(now).toContainText('32s'); // the cheapest, as on the recipe page
  await expect(now).toContainText('120');

  const prices = page.getByRole('region', { name: 'Prices, last 30 days' });
  const chart = prices.getByRole('img', { name: 'Minor Healing Potion: auction house prices over the last 30 days' });
  await expect(chart).toBeVisible();
  for (const line of ['Cheapest', 'p10', 'Median', 'Average', 'p90', 'Paid (24h)']) {
    await expect(prices.getByRole('button', { name: line, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(chart.locator('polyline')).toHaveCount(6);

  // Hovering shows every line's price at that hour.
  const box = await chart.boundingBox();
  if (!box) throw new Error('chart has no box');
  // Sent as an event: a phone has no mouse to hover with.
  await chart.dispatchEvent('pointermove', { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  await expect(prices.locator('.chart-tip')).toContainText('Median');

  await expectNoSidewaysScroll(page);
  await screenshot(page, 'item');
  await expectAccessible(page);

  await prices.getByRole('button', { name: 'p90', exact: true }).click();
  await expect(prices.getByRole('button', { name: 'p90', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(chart.locator('polyline')).toHaveCount(5);

  // The handle under the chart makes it taller, by keyboard or by dragging, and the height is kept.
  const handle = prices.getByRole('separator', { name: 'Chart height' });
  await expect(chart).toHaveAttribute('height', '240');
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(chart).toHaveAttribute('height', '320');
  await expect(handle).toHaveAttribute('aria-valuenow', '320');
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('handle has no box');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 100, { steps: 4 });
  await page.mouse.up();
  await expect(chart).toHaveAttribute('height', '420');
  await page.reload();
  await expect(page.getByRole('img', { name: /auction house prices/ })).toHaveAttribute('height', '420');

  await page.getByRole('button', { name: '7 days' }).click();
  await expect(page.getByRole('region', { name: 'Prices, last 7 days' }).getByRole('img')).toBeVisible();
});

test('item price history: reached from the trader and from an ingredient', async ({ page }) => {
  await page.goto('/trader');
  await page.getByRole('region', { name: 'Buy now' }).getByRole('link', { name: 'Runecloth' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Runecloth' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Runecloth: auction house prices/ })).toBeVisible();

  await page.goto('/recipes/alchemy');
  await page.locator('tbody').getByRole('link', { name: 'Minor Healing Potion', exact: true }).click();
  await page.getByRole('listitem', { name: 'Peacebloom', exact: true }).getByRole('link', { name: 'history' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Peacebloom' })).toBeVisible();
});

test('an unknown item says so', async ({ page, problems }) => {
  await page.goto('/items/999999');
  await expect(page.getByRole('alert')).toContainText('unknown item');
  problems.length = 0; // the 404 asked for
});
