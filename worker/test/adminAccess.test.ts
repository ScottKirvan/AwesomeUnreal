import { beforeEach, describe, expect, it } from 'vitest';
import {
  accessConfig,
  forgetAccessKeys,
  KEYS_MAX_AGE_MS,
  UNKNOWN_KEY_REFETCH_MS,
  verifyAccessJwt,
} from '../src/admin/access.js';
import { accessToken, AUDIENCE, CERTS_URL, certsEndpoint, EDITOR_EMAIL, signingKey, TEAM_DOMAIN } from './accessStub.js';

const config = { teamDomain: TEAM_DOMAIN, audience: AUDIENCE };
const NOW = Date.parse('2026-12-28T12:00:00Z');

beforeEach(() => forgetAccessKeys());

describe('given the Access team domain and audience tag vars', () => {
  it('when both are set, then the team domain is its https origin', () => {
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: `${TEAM_DOMAIN}/`, ACCESS_AUD: ` ${AUDIENCE} ` })).toEqual(config);
  });

  it('when either is missing or empty, then admin is not configured', () => {
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM_DOMAIN })).toBeNull();
    expect(accessConfig({ ACCESS_AUD: AUDIENCE })).toBeNull();
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' })).toBeNull();
  });

  it("when the team domain is not an https cloudflareaccess.com origin, then admin is not configured", () => {
    for (const domain of ['http://awesome-test.cloudflareaccess.com', 'https://evil.example.com', `${TEAM_DOMAIN}/path`, 'awesome-test']) {
      expect(accessConfig({ ACCESS_TEAM_DOMAIN: domain, ACCESS_AUD: AUDIENCE })).toBeNull();
    }
  });
});

describe("given a Cloudflare Access token checked against the team's published keys", () => {
  const key = signingKey('key-1');
  const verify = (token: string, net = certsEndpoint(() => [key]), now = NOW) => verifyAccessJwt(token, config, net.outbound, now);

  it("when it is valid, then the editor's email comes from it", async () => {
    expect(await verify(accessToken(key, { now: NOW }))).toEqual({ ok: true, email: EDITOR_EMAIL });
  });

  it('when aud is the tag as a single string, then it is accepted too', async () => {
    expect(await verify(accessToken(key, { now: NOW, claims: { aud: AUDIENCE } }))).toMatchObject({ ok: true });
  });

  it('when it is signed by a key that is not the team\'s, under the team key\'s kid (forged), then it is refused', async () => {
    const forger = signingKey('key-1');
    expect(await verify(accessToken(key, { now: NOW, signWith: forger.privateKey }))).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('when its payload is changed after signing, then it is refused', async () => {
    const [header, , signature] = accessToken(key, { now: NOW }).split('.');
    const payload = Buffer.from(JSON.stringify({ aud: [AUDIENCE], email: 'attacker@example.com', iss: TEAM_DOMAIN, exp: NOW / 1000 + 60 })).toString('base64url');
    expect(await verify(`${header}.${payload}.${signature}`)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('when it is for another application (wrong audience), then it is refused', async () => {
    expect(await verify(accessToken(key, { now: NOW, claims: { aud: ['another-app'] } }))).toEqual({ ok: false, reason: 'wrong_audience' });
  });

  it('when it was issued by another team, then it is refused', async () => {
    expect(await verify(accessToken(key, { now: NOW, claims: { iss: 'https://other.cloudflareaccess.com' } }))).toEqual({
      ok: false,
      reason: 'wrong_issuer',
    });
  });

  it('when it has expired, or has no expiry, then it is refused', async () => {
    expect(await verify(accessToken(key, { now: NOW, claims: { exp: NOW / 1000 - 1 } }))).toEqual({ ok: false, reason: 'expired' });
    expect(await verify(accessToken(key, { now: NOW, claims: { exp: undefined } }))).toEqual({ ok: false, reason: 'expired' });
  });

  it('when it is not valid yet (nbf in the future), then it is refused', async () => {
    expect(await verify(accessToken(key, { now: NOW, claims: { nbf: NOW / 1000 + 120 } }))).toEqual({ ok: false, reason: 'not_yet_valid' });
  });

  it('when it carries no email (a service token), then it is refused', async () => {
    expect(await verify(accessToken(key, { now: NOW, claims: { email: undefined } }))).toEqual({ ok: false, reason: 'no_email' });
  });

  it('when it is not RS256 (alg none, HS256) or names no key, then it is refused before any signature check', async () => {
    for (const header of [{ alg: 'none' }, { alg: 'HS256' }, { kid: undefined }]) {
      expect(await verify(accessToken(key, { now: NOW, header }))).toEqual({ ok: false, reason: 'malformed' });
    }
  });

  it('when it is not a JWT at all, then it is refused', async () => {
    for (const token of ['', 'abc', 'a.b', 'a.b.c', '..']) expect(await verify(token)).toEqual({ ok: false, reason: 'malformed' });
  });

  it("when its kid is none of the team's keys, then it is refused", async () => {
    expect(await verify(accessToken(signingKey('unknown'), { now: NOW }))).toEqual({ ok: false, reason: 'unknown_key' });
  });
});

describe('given the signing keys are cached in the isolate', () => {
  it('when many requests are verified, then the keys are fetched once', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    for (let i = 0; i < 5; i++) expect(await verifyAccessJwt(accessToken(key, { now: NOW }), config, net.outbound, NOW + i)).toMatchObject({ ok: true });
    expect(net.fetched).toEqual([CERTS_URL]);
  });

  it('when requests arrive together before the first fetch has answered, then they share one fetch', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    const token = accessToken(key, { now: NOW });
    const results = await Promise.all([1, 2, 3].map(() => verifyAccessJwt(token, config, net.outbound, NOW)));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(net.fetched).toHaveLength(1);
  });

  it('when the cached keys are older than their maximum age, then they are fetched again', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    await verifyAccessJwt(accessToken(key, { now: NOW }), config, net.outbound, NOW);
    const later = NOW + KEYS_MAX_AGE_MS + 1;
    await verifyAccessJwt(accessToken(key, { now: later }), config, net.outbound, later);
    expect(net.fetched).toHaveLength(2);
  });

  it('when Access has rotated to a key the cache lacks, then the keys are fetched again at once and the new key verifies', async () => {
    const oldKey = signingKey('old');
    const newKey = signingKey('new');
    let current = [oldKey];
    const net = certsEndpoint(() => current);
    await verifyAccessJwt(accessToken(oldKey, { now: NOW }), config, net.outbound, NOW);
    current = [newKey, oldKey];
    const later = NOW + 10 * 60 * 1000;
    expect(later - NOW).toBeLessThan(KEYS_MAX_AGE_MS);
    expect(await verifyAccessJwt(accessToken(newKey, { now: later }), config, net.outbound, later)).toMatchObject({ ok: true });
    expect(net.fetched).toHaveLength(2);
  });

  it('when tokens keep naming unknown keys, then the keys are fetched again at most once per interval', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    await verifyAccessJwt(accessToken(key, { now: NOW }), config, net.outbound, NOW);
    await verifyAccessJwt(accessToken(signingKey('x1'), { now: NOW }), config, net.outbound, NOW + UNKNOWN_KEY_REFETCH_MS + 1);
    for (let i = 2; i < 6; i++) {
      await verifyAccessJwt(accessToken(signingKey(`x${i}`), { now: NOW }), config, net.outbound, NOW + UNKNOWN_KEY_REFETCH_MS + i);
    }
    expect(net.fetched).toHaveLength(2);
  });

  it('when the certs endpoint fails and nothing is cached, then verification cannot proceed (keys_unavailable)', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    net.fail(true);
    expect(await verifyAccessJwt(accessToken(key, { now: NOW }), config, net.outbound, NOW)).toEqual({ ok: false, reason: 'keys_unavailable' });
  });

  it('when a refresh fails but keys are cached, then the cached keys keep verifying', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    await verifyAccessJwt(accessToken(key, { now: NOW }), config, net.outbound, NOW);
    net.fail(true);
    const later = NOW + KEYS_MAX_AGE_MS + 1;
    expect(await verifyAccessJwt(accessToken(key, { now: later }), config, net.outbound, later)).toMatchObject({ ok: true });
  });

  it('when the team domain changes, then the other team\'s cached keys are not used', async () => {
    const key = signingKey('key-1');
    const net = certsEndpoint(() => [key]);
    await verifyAccessJwt(accessToken(key, { now: NOW }), config, net.outbound, NOW);
    const other = { teamDomain: 'https://other.cloudflareaccess.com', audience: AUDIENCE };
    const token = accessToken(key, { now: NOW, claims: { iss: other.teamDomain } });
    expect(await verifyAccessJwt(token, other, net.outbound, NOW)).toEqual({ ok: false, reason: 'keys_unavailable' });
  });
});
