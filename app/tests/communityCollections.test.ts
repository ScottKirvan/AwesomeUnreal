import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createDiscordWebhook,
  createFeed,
  createStack,
  deleteDiscordWebhook,
  deleteFeed,
  deleteStack,
  fetchDiscordWebhooks,
  fetchFeeds,
  fetchMaintainedPlugins,
  fetchMyWatches,
  fetchStacks,
  fetchWatchStatus,
  unwatchResource,
  updateStackVisibility,
  watchResource,
} from '../src/lib/communityCollections.js';

describe('watch helpers', () => {
  it('fetchWatchStatus calls GET /api/watch?subjectUrl=... with same-origin credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          watching: true,
          watch: {
            atUri: 'at://did:plc:u1/org.awesomeunreal.watch/1',
            subjectUrl: 'https://github.com/org/plugin',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
          watchCount: 4,
        }),
        { status: 200 },
      ),
    );

    const status = await fetchWatchStatus(
      '/AwesomeUnreal/',
      'https://github.com/org/plugin',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/AwesomeUnreal/api/watch?subjectUrl=https%3A%2F%2Fgithub.com%2Forg%2Fplugin',
      expect.objectContaining({
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      }),
    );
    expect(status.ok).toBe(true);
    expect(status.watching).toBe(true);
    expect(status.watchCount).toBe(4);
  });

  it('fetchMyWatches calls GET /api/watch and returns watches list', async () => {
    const watches = [
      {
        atUri: 'at://did:plc:u1/org.awesomeunreal.watch/1',
        subjectUrl: 'https://github.com/org/plugin',
        createdAt: '2026-12-20T00:00:00.000Z',
      },
    ];
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, watches }), { status: 200 }),
    );

    const result = await fetchMyWatches('/', fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/watch',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(result).toEqual(watches);
  });

  it('watchResource posts subjectUrl with same-origin credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          atUri: 'at://did:plc:u1/org.awesomeunreal.watch/2',
        }),
        { status: 201 },
      ),
    );

    const result = await watchResource(
      '',
      'https://github.com/org/plugin',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/watch',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ subjectUrl: 'https://github.com/org/plugin' }),
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('unwatchResource sends DELETE /api/watch?subjectUrl=... with same-origin credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );

    const result = await unwatchResource(
      '/AwesomeUnreal',
      'https://github.com/org/plugin',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/AwesomeUnreal/api/watch?subjectUrl=https%3A%2F%2Fgithub.com%2Forg%2Fplugin',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'same-origin',
      }),
    );
    expect(result.ok).toBe(true);
  });
});

describe('stacks helpers', () => {
  it('fetchStacks fetches /api/stacks with optional authorDid', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          stacks: [
            {
              atUri: 'at://did:plc:u1/org.awesomeunreal.stack/1',
              authorDid: 'did:plc:u1',
              authorHandle: 'dev.bsky.social',
              authorDisplayName: 'Dev',
              authorAvatarUrl: null,
              authorGithubLogin: null,
              name: 'Core Kit',
              description: 'Essential plugins',
              targetUeVersion: '5.5',
              items: [{ subjectUrl: 'https://github.com/org/a' }],
              createdAt: '2026-12-20T00:00:00.000Z',
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const stacks = await fetchStacks(
      '/',
      'did:plc:u1',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/stacks?authorDid=did%3Aplc%3Au1',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(stacks).toHaveLength(1);
    expect(stacks[0].name).toBe('Core Kit');
  });

  it('createStack posts stack payload and deleteStack sends DELETE with atUri', async () => {
    const postMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          atUri: 'at://did:plc:u1/org.awesomeunreal.stack/2',
        }),
        { status: 201 },
      ),
    );
    const created = await createStack(
      '',
      {
        name: 'Rendering Stack',
        targetUeVersion: '5.5',
        items: [{ subjectUrl: 'https://github.com/org/shader' }],
      },
      postMock as unknown as typeof fetch,
    );
    expect(postMock).toHaveBeenCalledWith(
      '/api/stacks',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
      }),
    );
    expect(created.ok).toBe(true);

    const delMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const deleted = await deleteStack(
      '',
      'at://did:plc:u1/org.awesomeunreal.stack/2',
      delMock as unknown as typeof fetch,
    );
    expect(delMock).toHaveBeenCalledWith(
      '/api/stacks?atUri=at%3A%2F%2Fdid%3Aplc%3Au1%2Forg.awesomeunreal.stack%2F2',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'same-origin',
      }),
    );
    expect(deleted.ok).toBe(true);
  });

  it('fetchStacks supports includePrivate and updateStackVisibility sends PATCH /api/stacks', async () => {
    const getMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, stacks: [] }), { status: 200 }),
    );
    await fetchStacks('', 'did:plc:u1', getMock as unknown as typeof fetch, {
      includePrivate: true,
    });
    expect(getMock).toHaveBeenCalledWith(
      '/api/stacks?authorDid=did%3Aplc%3Au1&includePrivate=1',
      expect.objectContaining({ credentials: 'same-origin' }),
    );

    const patchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const updated = await updateStackVisibility(
      '',
      'at://did:plc:u1/org.awesomeunreal.stack/2',
      false,
      patchMock as unknown as typeof fetch,
    );
    expect(patchMock).toHaveBeenCalledWith(
      '/api/stacks',
      expect.objectContaining({
        method: 'PATCH',
        credentials: 'same-origin',
        body: JSON.stringify({
          atUri: 'at://did:plc:u1/org.awesomeunreal.stack/2',
          isPublic: false,
        }),
      }),
    );
    expect(updated.ok).toBe(true);
  });
});

describe('feeds helpers', () => {
  it('fetchFeeds, createFeed, and deleteFeed call /api/feeds endpoints', async () => {
    const getMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          feeds: [
            {
              atUri: 'at://did:plc:u1/org.awesomeunreal.feed/1',
              authorDid: 'did:plc:u1',
              authorHandle: 'dev.bsky.social',
              authorDisplayName: null,
              authorAvatarUrl: null,
              authorGithubLogin: null,
              name: 'Networking 5.5',
              description: null,
              query: { q: 'replication', ueVersions: ['5.5'] },
              createdAt: '2026-12-20T00:00:00.000Z',
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const feeds = await fetchFeeds('/', 'did:plc:u1', getMock as unknown as typeof fetch);
    expect(getMock).toHaveBeenCalledWith(
      '/api/feeds?authorDid=did%3Aplc%3Au1',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(feeds).toHaveLength(1);

    const postMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ ok: true, atUri: 'at://did:plc:u1/org.awesomeunreal.feed/2' }),
        { status: 201 },
      ),
    );
    const created = await createFeed(
      '',
      { name: 'AI Plugins', query: { q: 'behavior tree', ueVersions: ['5.5'] } },
      postMock as unknown as typeof fetch,
    );
    expect(postMock).toHaveBeenCalledWith(
      '/api/feeds',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
      }),
    );
    expect(created.ok).toBe(true);

    const delMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const deleted = await deleteFeed(
      '',
      'at://did:plc:u1/org.awesomeunreal.feed/2',
      delMock as unknown as typeof fetch,
    );
    expect(delMock).toHaveBeenCalledWith(
      '/api/feeds?atUri=at%3A%2F%2Fdid%3Aplc%3Au1%2Forg.awesomeunreal.feed%2F2',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'same-origin',
      }),
    );
    expect(deleted.ok).toBe(true);
  });
});

describe('discord webhook helpers', () => {
  it('fetchDiscordWebhooks, createDiscordWebhook, and deleteDiscordWebhook call /api/webhooks/discord', async () => {
    const getMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          webhooks: [
            {
              id: 'wh-1',
              feedAtUri: null,
              maskedUrl: 'https://discord.com/api/webhooks/…abcd',
              createdAt: '2026-12-20T00:00:00.000Z',
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const webhooks = await fetchDiscordWebhooks('/', getMock as unknown as typeof fetch);
    expect(getMock).toHaveBeenCalledWith(
      '/api/webhooks/discord',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(webhooks).toHaveLength(1);
    expect(webhooks[0].maskedUrl).toContain('abcd');

    const postMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          webhook: {
            id: 'wh-2',
            feedAtUri: 'at://did:plc:u1/org.awesomeunreal.feed/1',
            maskedUrl: 'https://discord.com/api/webhooks/…1234',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
        }),
        { status: 201 },
      ),
    );
    const created = await createDiscordWebhook(
      '',
      {
        webhookUrl: 'https://discord.com/api/webhooks/123456/token1234',
        feedAtUri: 'at://did:plc:u1/org.awesomeunreal.feed/1',
      },
      postMock as unknown as typeof fetch,
    );
    expect(postMock).toHaveBeenCalledWith(
      '/api/webhooks/discord',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
      }),
    );
    expect(created.ok).toBe(true);

    const delMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const deleted = await deleteDiscordWebhook('', 'wh-2', delMock as unknown as typeof fetch);
    expect(delMock).toHaveBeenCalledWith(
      '/api/webhooks/discord?id=wh-2',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'same-origin',
      }),
    );
    expect(deleted.ok).toBe(true);
  });

  it('returns structured error result on failure', async () => {
    const errMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: 'invalid_parameter', message: 'Bad webhook URL' }),
        { status: 400 },
      ),
    );
    const res = await createDiscordWebhook(
      '',
      { webhookUrl: 'https://example.com/not-discord' },
      errMock as unknown as typeof fetch,
    );
    expect(res).toEqual({
      ok: false,
      status: 400,
      error: 'invalid_parameter',
      message: 'Bad webhook URL',
    });
  });
});

describe('astro page wiring', () => {
  it('resources/[id].astro wires the watch button in .plugin-hero', () => {
    const detailSource = readFileSync(
      resolve(process.cwd(), 'src/pages/resources/[id].astro'),
      'utf8',
    );
    expect(detailSource).toContain('id="watch-resource-btn"');
    expect(detailSource).toContain('data-subject-url={resource.subjectUrl}');
    expect(detailSource).toContain('fetchWatchStatus');
    expect(detailSource).toContain('watchResource');
    expect(detailSource).toContain('unwatchResource');
    expect(detailSource).toContain('login-dialog');
  });

  it('profile.astro and memberProfileClient.ts wire reviews, stacks, maintained, and watchlist/feeds/discord sections', () => {
    const profileSource = readFileSync(
      resolve(process.cwd(), 'src/pages/profile.astro'),
      'utf8',
    );
    const clientSource = readFileSync(
      resolve(process.cwd(), 'src/lib/memberProfileClient.ts'),
      'utf8',
    );
    const mpvSource = readFileSync(
      resolve(process.cwd(), 'src/components/MemberProfileView.astro'),
      'utf8',
    );
    expect(profileSource).toContain('data-account-view="stacks"');
    expect(profileSource).toContain('data-account-view="watchlist"');
    expect(profileSource).toContain('data-account-view="resources"');
    expect(clientSource).toContain('/api/reviews?authorDid=');
    expect(clientSource).toContain('fetchStacks');
    expect(clientSource).not.toContain('createStack');
    expect(clientSource).not.toContain('deleteStack');
    expect(profileSource).toContain('createStack');
    expect(profileSource).toContain('deleteStack');
    expect(profileSource).toContain('updateStackVisibility');
    expect(profileSource).toContain('fetchMyWatches');
    expect(profileSource).toContain('fetchFeeds');
    expect(profileSource).toContain('createFeed');
    expect(profileSource).toContain('deleteFeed');
    expect(profileSource).toContain('fetchDiscordWebhooks');
    expect(profileSource).toContain('createDiscordWebhook');
    expect(profileSource).toContain('deleteDiscordWebhook');
    expect(profileSource).toContain('fetchMaintainedPlugins');
    expect(mpvSource).toContain('id="mpv-plugins-grid"');
    expect(profileSource).toContain('All Watched Resources');
  });

  it('fetchMaintainedPlugins filters catalog.json by githubOwner case-insensitively and sorts by stars', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          resources: [
            { id: 'r1', name: 'Low Stars', githubOwner: 'scottkirvan', githubStars: 5, category: 'Tools' },
            { id: 'r2', name: 'Other', githubOwner: 'someoneelse', githubStars: 99, category: 'AI' },
            { id: 'r3', name: 'Top Plugin', githubOwner: 'ScottKirvan', githubStars: 42, category: 'Editor' },
          ],
        }),
        { status: 200 },
      ),
    );
    const list = await fetchMaintainedPlugins('/', 'ScottKirvan', fetchMock as unknown as typeof fetch);
    expect(list.map((p) => p.id)).toEqual(['r3', 'r1']);
  });
});
