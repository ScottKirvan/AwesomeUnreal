import { describe, expect, it } from 'vitest';
import { resourceIdFor } from '../src/lib/resourceId.js';
import { makeResourceId } from '../src/lib/url.js';

// The Worker gives an editor-accepted submission its id with resourceIdFor (Web Crypto),
// and autoQA and the enrichment use makeResourceId (node:crypto): both must agree.
describe('given the catalog id rule', () => {
  const cases: [string, string][] = [
    ['https://github.com/someone/rope-physics', 'Rope-Physics'],
    ['https://github.com/Some.Owner/Rope_Physics', 'ignored for GitHub'],
    ['https://example.com/tools/rope', 'Rope Physics & Cloth'],
    ['https://example.com/tools/rope', '¡¿!'],
    ['https://fab.com/listings/ünïcødé', 'Ünïcødé Tools 🚀'],
  ];

  it.each(cases)('when %s named %s gets its id in the Worker, then it is the id autoQA would give it', async (url, name) => {
    expect(await resourceIdFor(url, name)).toBe(makeResourceId(url, name));
  });
});
