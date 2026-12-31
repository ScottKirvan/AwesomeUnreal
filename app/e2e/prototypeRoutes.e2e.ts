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

for (const route of ['preview/', 'preview/dashboard/', 'preview/profile/', 'preview/review/']) {
  test(`given the built site, when the retired prototype ${route} is requested, then it is not found`, async ({
    request,
  }) => {
    const response = await request.get(`${site.origin}${base}${route}`);
    expect(response.status()).toBe(404);
  });
}
