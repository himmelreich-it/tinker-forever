/**
 * Every end-to-end test runs with these checks on. A test fails when the page
 * logs a console error, throws, or a request fails or answers 4xx/5xx; the
 * browser clock is pinned to E2E_NOW so relative times and trends don't move.
 */
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import { E2E_NOW } from './constants.ts';

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') problems.push(`console error: ${msg.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('requestfailed', (req) => problems.push(`request failed: ${req.method()} ${req.url()} ${req.failure()?.errorText ?? ''}`));
      page.on('response', (res) => {
        if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.request().method()} ${res.url()}`);
      });
      await page.clock.setFixedTime(E2E_NOW);
      await use(problems);
      expect(problems, 'the page reported problems').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Fail on any axe accessibility violation (WCAG 2.2 A and AA). */
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help} — ${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 3)
        .join(', ')}`,
  );
  expect(summary, 'accessibility violations').toEqual([]);
}

/**
 * Full-page screenshot to test-results/screens/<name>.<project>.png, for the
 * agent (or you) to look at against the mockup in design/.
 */
export async function screenshot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `test-results/screens/${name}.${test.info().project.name}.png`, fullPage: true });
}

/** Restore the sample data and default settings (for tests that change them). */
export async function resetData(page: Page): Promise<void> {
  const res = await page.request.post('/__test/reset');
  expect(res.ok()).toBe(true);
}

/** The page fits the viewport: nothing makes it scroll sideways (wide tables scroll inside their own box). */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, 'page width beyond the viewport').toBeLessThanOrEqual(client);
}
