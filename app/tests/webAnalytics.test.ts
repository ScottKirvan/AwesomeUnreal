import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { siteAddress } from '../../site-address.mjs';
import { WEB_ANALYTICS_BEACON, webAnalyticsLoader } from '../../web-analytics.mjs';

// Runs the loader against a stand-in document at `origin` and returns the scripts it adds.
function scriptsAddedAt(origin: string, code: string) {
  const added: Record<string, unknown>[] = [];
  const document = {
    createElement: () => ({ dataset: {} as Record<string, string> }),
    body: { append: (element: Record<string, unknown>) => added.push(element) },
  };
  runInNewContext(code, { document, location: { origin } });
  return added;
}

describe('webAnalyticsLoader', () => {
  it("given production, when a page is served from production's address, then it adds the beacon with production's token", () => {
    const code = webAnalyticsLoader('production');
    expect(code).not.toBeNull();

    expect(scriptsAddedAt(siteAddress('production').origin, code!)).toEqual([
      { type: 'module', src: WEB_ANALYTICS_BEACON, dataset: { cfBeacon: JSON.stringify({ token: siteAddress('production').webAnalyticsToken }) } },
    ]);
  });

  it('given production, when the same build is served from anywhere else (a test server, a local preview), then it adds nothing', () => {
    const code = webAnalyticsLoader('production')!;

    for (const origin of ['http://127.0.0.1:4321', 'http://localhost:4321', siteAddress('staging').origin]) {
      expect(scriptsAddedAt(origin, code), origin).toEqual([]);
    }
  });

  it('given staging, which has no token, then there is no loader at all', () => {
    expect(webAnalyticsLoader('staging')).toBeNull();
  });
});
