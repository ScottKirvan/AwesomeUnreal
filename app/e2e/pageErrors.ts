import { expect, test as base } from '@playwright/test';

// A thrown error in a page script (an is:inline syntax error, say) can silently disable a
// whole page while the markup still looks right, so every test using this `test` fails on one.
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});

export { expect };
export type { Page, Route } from '@playwright/test';
