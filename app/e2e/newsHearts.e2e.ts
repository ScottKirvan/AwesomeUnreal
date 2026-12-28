import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test('given the news page, then its heart counts are not pink, since pink is only for sponsor links', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}news/`);
  const hearts = page.locator('.news-heart-pill svg');
  expect(await hearts.count()).toBeGreaterThan(0);
  const colours = await hearts.evaluateAll((svgs) =>
    svgs.map((svg) => `${getComputedStyle(svg).fill} ${getComputedStyle(svg).stroke}`),
  );
  for (const colour of colours) expect(colour).not.toContain('rgb(236, 72, 153)');
});
