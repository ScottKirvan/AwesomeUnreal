import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page } from './pageErrors.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const reviewedWithUplugin = 'remremremre-remabilityutility-1fd781';
const reviewedWithoutUplugin = 'example-org-pendingtoolkit-0b8b0f';
const flaggedWithFullUplugin = 'fixture-fx-legacyweatherfx-5ed0c2';
const unreviewed = 'fixture-cams-orbitcamerakit-d3a17a';

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

function codeReviewUrl(id: string, hash = ''): string {
  return `${site.origin}${base}code-review/${id}/${hash}`;
}

function upluginSection(page: Page) {
  return page.locator('section.panel').filter({ has: page.getByRole('heading', { name: '.uplugin Summary' }) });
}

function upluginValue(page: Page, term: string) {
  return upluginSection(page)
    .locator('.meta-list > div')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) })
    .locator('dd');
}

test('given a reviewed plugin, then the header shows its grade chit, review date and commit, and the guide and listing links', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  await expect(page).toHaveTitle('Code Review: RemAbilityUtility — Awesome Unreal');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Code Review: RemAbilityUtility');

  const chit = page.getByLabel('Code review grade A, score 95 out of 100');
  await expect(chit.locator('.cr-chit-grade')).toHaveText('A');
  await expect(chit.locator('.cr-chit-symbol')).toHaveText('Ra');
  await expect(chit.locator('.cr-chit-score')).toHaveText('95/100');

  await expect(page.locator('.cr-head .muted')).toContainText('2026-12-20 12:00 UTC, (49c0c45090)');
  const guide = page.getByRole('link', { name: 'Code Review Guide & Disclaimer ↗' });
  await expect(guide).toHaveAttribute('href', '/docs/code-review.html');
  await expect(guide).toHaveAttribute('target', '_blank');
  await expect(guide).toHaveAttribute('rel', 'noopener');
  await expect(page.getByRole('link', { name: 'View Plugin Listing' })).toHaveAttribute(
    'href',
    `${base}resources/${reviewedWithUplugin}/`,
  );
});

test('given a review with no AI-slop signal, then no slop warning is shown', async ({ page }) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  await expect(page.locator('.cr-slop-warning')).toHaveCount(0);
  await expect(page.locator('section.panel').getByRole('alert')).toHaveCount(0);
});

test('given a reviewed plugin, then each bucket has a score bar naming its score and linking to its findings', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  const bars = page.locator('.cr-bar-link');
  await expect(bars).toHaveCount(2);

  const safety = bars.nth(0);
  await expect(safety.locator('.cr-bar-label')).toHaveText('Safety');
  await expect(safety.locator('.cr-bar-value')).toHaveText('90/100');
  await expect(safety).toHaveAttribute('href', '#code-review-summary-safety');
  await expect(safety).toHaveAttribute('title', 'Jump to Safety findings (90/100)');
  await expect(safety.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '90');

  const quality = bars.nth(1);
  await expect(quality.locator('.cr-bar-label')).toHaveText('Code Quality');
  await expect(quality.locator('.cr-bar-value')).toHaveText('100/100');
  await expect(quality).toHaveAttribute('href', '#code-review-summary-quality');
  await expect(quality.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
});

test('given a reviewed plugin, then each finding shows its severity, message and points earned out of the maximum', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  const safety = page.locator('#code-review-summary-safety');
  await expect(safety.locator('.cr-bucket-name')).toHaveText('Safety');
  await expect(safety.locator('.cr-bucket-score')).toHaveText('90/100');
  const warning = safety.locator('.cr-finding');
  await expect(warning).toHaveCount(1);
  await expect(warning.locator('.badge')).toHaveText('WARN');
  await expect(warning.locator('.cr-finding-body')).toHaveText('Fixture warning finding');
  await expect(warning.locator('.cr-penalty')).toHaveText('0/10');
  await expect(warning.locator('.cr-finding-evidence')).toHaveCount(0);

  const quality = page.locator('#code-review-summary-quality');
  await expect(quality.locator('.cr-bucket-score')).toHaveText('100/100');
  const pass = quality.locator('.cr-finding');
  await expect(pass).toHaveCount(1);
  await expect(pass.locator('.badge')).toHaveText('PASS');
  await expect(pass.locator('.cr-finding-body')).toHaveText('Fixture passing finding');
  await expect(pass.locator('.cr-penalty')).toHaveText('10/10');
});

test('given the bucket summaries, when one is clicked, then that bucket toggles open or closed', async ({ page }) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  const safety = page.locator('#code-review-summary-safety');
  const quality = page.locator('#code-review-summary-quality');

  await quality.locator('summary').click();
  await expect(quality).toHaveAttribute('open', '');
  await expect(quality.getByText('Fixture passing finding')).toBeVisible();

  await safety.locator('summary').click();
  await expect(safety).not.toHaveAttribute('open', '');
  await expect(safety.getByText('Fixture warning finding')).toBeHidden();
});

test('given a link straight to a closed bucket, when the page loads, then that bucket is open', async ({ page }) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin, '#code-review-summary-quality'));
  await expect(page.locator('#code-review-summary-quality')).toHaveAttribute('open', '');
  await expect(page.getByText('Fixture passing finding')).toBeVisible();
});

test('given a bucket the reader closed, when its score bar is clicked, then it opens again', async ({ page }) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  const safety = page.locator('#code-review-summary-safety');
  await safety.locator('summary').click();
  await expect(safety).not.toHaveAttribute('open', '');

  await page.locator('.cr-bar-link[data-cr-bucket="safety"]').click();
  await expect(page).toHaveURL(/#code-review-summary-safety$/);
  await expect(safety).toHaveAttribute('open', '');
});

test('given a plugin with .uplugin data, then the summary lists its file, modules, required plugins and binaries', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  await expect(upluginSection(page)).toBeVisible();
  await expect(upluginValue(page, 'File')).toHaveText('RemAbilityUtility.uplugin');
  await expect(upluginValue(page, 'File').locator('code')).toHaveCount(1);
  await expect(upluginValue(page, 'Modules')).toHaveText('RemAbilityUtility (Runtime)');
  await expect(upluginValue(page, 'Required Plugins')).toHaveText('GameplayAbilities');
  await expect(upluginValue(page, 'Prebuilt Binaries')).toHaveText('No');
});

test('given .uplugin data without optional fields, then no row is shown for the missing ones', async ({ page }) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  for (const term of ['Version', 'UE Category', 'EngineVersion', 'Platforms', 'Links']) {
    await expect(upluginValue(page, term), term).toHaveCount(0);
  }
  await expect(upluginSection(page).getByRole('link')).toHaveCount(0);
});

test('given .uplugin data naming an author without a URL, then the author is shown as plain text', async ({ page }) => {
  await page.goto(codeReviewUrl(reviewedWithUplugin));
  await expect(upluginValue(page, 'Author')).toHaveText('RemRemRemRe');
  await expect(upluginValue(page, 'Author').getByRole('link')).toHaveCount(0);
});

test('given a reviewed plugin without .uplugin data, then the header, bars and empty buckets render and there is no .uplugin summary', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(reviewedWithoutUplugin));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Code Review: PendingToolkit');
  await expect(page.getByRole('link', { name: '← PendingToolkit' })).toHaveAttribute(
    'href',
    `${base}resources/${reviewedWithoutUplugin}/`,
  );
  const chit = page.getByLabel('Code review grade B, score 88 out of 100');
  await expect(chit.locator('.cr-chit-grade')).toHaveText('B');
  await expect(chit.locator('.cr-chit-symbol')).toHaveText('Pt');
  await expect(chit.locator('.cr-chit-score')).toHaveText('88/100');
  await expect(page.locator('.cr-head .muted')).toContainText('2026-12-27 00:00 UTC, main ·');

  await expect(page.locator('.cr-bar-label')).toHaveText(['Safety', 'Code Quality', 'UE Style', 'Repo Health']);
  await expect(page.locator('.cr-bar-value')).toHaveText(['100/100', '80/100', '85/100', '87/100']);

  await expect(page.locator('#code-review-summary-safety')).not.toHaveAttribute('open', '');
  for (const bucket of ['quality', 'style', 'health']) {
    await expect(page.locator(`#code-review-summary-${bucket}`), bucket).toHaveAttribute('open', '');
  }
  await expect(page.locator('.cr-finding')).toHaveCount(0);

  await expect(page.getByRole('heading', { name: '.uplugin Summary' })).toHaveCount(0);
});

test('given a plugin without a full code review, when its code review address is opened, then the not-found page answers', async ({
  page,
}) => {
  const response = await page.goto(codeReviewUrl(unreviewed));
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
});

test('given a review that detected AI slop, then a warning names it with its summary and a link to how the review works', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  const warning = page.locator('section.panel').getByRole('alert');
  await expect(warning).toHaveCount(1);
  await expect(warning.locator('.badge')).toHaveText('Suspected AI Slop / Unfinished Prototype');
  await expect(warning).toContainText(
    'Detected 2 Unreal prototype/hallucination tells (placeholder-todos, no-automation-tests) alongside a big-bang commit shape.',
  );
  const howItWorks = warning.getByRole('link', { name: 'How this works ↗' });
  await expect(howItWorks).toHaveAttribute('href', '/docs/code-review.html#how-the-review-works');
  await expect(howItWorks).toHaveAttribute('target', '_blank');
  await expect(howItWorks).toHaveAttribute('rel', 'noopener');
});

test('given a low-scoring review on a branch, then the chit shows grade F and the meta line names the branch', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  const chit = page.getByLabel('Code review grade F, score 58 out of 100');
  await expect(chit.locator('.cr-chit-grade')).toHaveText('F');
  await expect(chit.locator('.cr-chit-symbol')).toHaveText('Lw');
  await expect(chit.locator('.cr-chit-score')).toHaveText('58/100');
  await expect(page.locator('.cr-head .muted')).toContainText('2026-12-21 09:30 UTC, master ·');
});

test('given a failing finding with evidence, then it shows FAIL, its message, its evidence and its points', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  const finding = page
    .locator('#code-review-summary-safety .cr-finding')
    .filter({ hasText: 'Found 1 prebuilt binary file(s) outside ThirdParty/.' });
  await expect(finding.locator('.badge')).toHaveText('FAIL');
  await expect(finding.locator('.cr-finding-evidence')).toHaveText('Binaries/Win64/UnrealEditor-LegacyWeatherFX.dll');
  await expect(finding.locator('.cr-penalty')).toHaveText('0/30');
});

test('given a failing secret-scan finding, then its message is replaced by a restricted notice and its evidence is withheld', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  const safety = page.locator('#code-review-summary-safety');
  await expect(safety.locator('.cr-finding')).toHaveCount(2);
  const secret = safety.locator('.cr-finding').first();
  await expect(secret.locator('.badge')).toHaveText('FAIL');
  await expect(secret.locator('.cr-finding-body')).toHaveText(
    'Potential secret or webhook detected (details restricted to admins, editors, and repo owner).',
  );
  await expect(secret.locator('.cr-finding-evidence')).toHaveCount(0);
  await expect(secret.locator('.cr-penalty')).toHaveText('0/35');
  await expect(page.locator('body')).not.toContainText('generic-api-key');
  await expect(page.locator('body')).not.toContainText('Config/DefaultWeather.ini');
});

test('given a partly earned finding, then it shows the points earned out of the maximum with its evidence', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  const finding = page.locator('#code-review-summary-quality .cr-finding');
  await expect(finding.locator('.badge')).toHaveText('WARN');
  await expect(finding.locator('.cr-finding-body > span')).toHaveText('Found 14 TODO/FIXME placeholder comment(s).');
  await expect(finding.locator('.cr-finding-evidence')).toHaveText('Source/LegacyWeatherFX/Private/RainComponent.cpp');
  await expect(finding.locator('.cr-penalty')).toHaveText('5/20');
});

test('given findings without a points maximum, then a penalty shows as minus its points and a zero penalty shows nothing', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  const health = page.locator('#code-review-summary-health');
  await expect(health).toHaveAttribute('open', '');
  const penalised = health.locator('.cr-finding').filter({ hasText: 'No CHANGELOG file found.' });
  await expect(penalised.locator('.badge')).toHaveText('INFO');
  await expect(penalised.locator('.cr-penalty')).toHaveText('-5');
  const unpenalised = health.locator('.cr-finding').filter({ hasText: 'GitHub Actions CI workflow(s) present.' });
  await expect(unpenalised.locator('.badge')).toHaveText('PASS');
  await expect(unpenalised.locator('.cr-penalty')).toHaveCount(0);
});

test('given .uplugin data with every optional field, then the summary shows each row and opens its links in a new tab', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  await expect(upluginValue(page, 'File')).toHaveText('LegacyWeatherFX.uplugin');
  await expect(upluginValue(page, 'Version')).toHaveText('2.1');
  const author = upluginValue(page, 'Author').getByRole('link', { name: 'fixture-fx' });
  await expect(author).toHaveAttribute('href', 'https://github.com/fixture-fx');
  await expect(author).toHaveAttribute('target', '_blank');
  await expect(upluginValue(page, 'UE Category')).toHaveText('Effects');
  await expect(upluginValue(page, 'EngineVersion')).toHaveText('4.26.0');
  await expect(upluginValue(page, 'Platforms')).toHaveText('Win64, Mac');

  const links = upluginValue(page, 'Links');
  for (const [name, href] of [
    ['Docs ↗', 'https://fixture-fx.example/legacyweatherfx/docs'],
    ['Support ↗', 'https://github.com/fixture-fx/LegacyWeatherFX/issues'],
    ['Fab ↗', 'https://www.fab.com/listings/00000000-0000-0000-0000-000000000000'],
  ]) {
    const link = links.getByRole('link', { name });
    await expect(link, name).toHaveAttribute('href', href);
    await expect(link, name).toHaveAttribute('target', '_blank');
    await expect(link, name).toHaveAttribute('rel', 'noopener');
  }
});

test('given .uplugin data with no modules, no required plugins and prebuilt binaries, then the summary says so', async ({
  page,
}) => {
  await page.goto(codeReviewUrl(flaggedWithFullUplugin));
  await expect(upluginValue(page, 'Modules')).toHaveText('None declared');
  await expect(upluginValue(page, 'Required Plugins')).toHaveText('None');
  await expect(upluginValue(page, 'Prebuilt Binaries')).toHaveText('Yes (detected)');
});
