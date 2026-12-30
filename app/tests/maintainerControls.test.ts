import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hasPetitionsAccess, hasStaffAccess } from '../src/lib/adminGate.js';
import {
  fetchAdminPetitions,
  fetchAuthorMeta,
  resolveAdminPetition,
  saveAuthorMeta,
  submitPetition,
} from '../src/lib/maintainerControls.js';

const read = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), 'utf8');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('hasPetitionsAccess & hasStaffAccess', () => {
  it('closes for unauthenticated or non-petitions users', () => {
    expect(hasPetitionsAccess()).toBe(false);
    expect(hasPetitionsAccess(null)).toBe(false);
    expect(hasPetitionsAccess({ authenticated: false })).toBe(false);
    expect(hasPetitionsAccess({ authenticated: true, roles: ['member'] })).toBe(false);
    expect(hasPetitionsAccess({ authenticated: true, roles: ['editor'] })).toBe(false);
    expect(hasPetitionsAccess({ authenticated: true, roles: ['mod'] })).toBe(false);
    expect(hasPetitionsAccess({ authenticated: true, roles: ['ops'], opsScopes: ['edit'] })).toBe(false);
  });

  it('opens for admin, owner, and ops with petitions scope, and includes petitions in hasStaffAccess', () => {
    expect(hasPetitionsAccess({ authenticated: true, roles: ['admin'] })).toBe(true);
    expect(hasPetitionsAccess({ authenticated: true, roles: ['owner'] })).toBe(true);
    expect(hasPetitionsAccess({ authenticated: true, roles: ['ops'], opsScopes: ['petitions'] })).toBe(true);

    expect(hasStaffAccess({ authenticated: true, roles: ['ops'], opsScopes: ['petitions'] })).toBe(true);
  });
});

describe('maintainerControls helpers', () => {
  it('fetchAuthorMeta calls GET /api/author-meta with normalized base and same-origin credentials', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        ok: true,
        authorMeta: {
          subjectUrl: 'https://github.com/org/repo',
          authorDid: 'did:plc:abc',
          tagline: 'Official plugin',
          docsUrl: 'https://docs.example.com',
          ueVersions: ['5.4', '5.5'],
          updatedAt: '2026-12-29T00:00:00.000Z',
        },
      }),
    );

    const res = await fetchAuthorMeta('/app/', 'https://github.com/org/repo', fetchMock as unknown as typeof fetch);
    expect(res).toEqual({
      ok: true,
      authorMeta: {
        subjectUrl: 'https://github.com/org/repo',
        authorDid: 'did:plc:abc',
        tagline: 'Official plugin',
        docsUrl: 'https://docs.example.com',
        ueVersions: ['5.4', '5.5'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/app/api/author-meta?subjectUrl=https%3A%2F%2Fgithub.com%2Forg%2Frepo',
      expect.objectContaining({
        method: 'GET',
        credentials: 'same-origin',
      }),
    );
  });

  it('saveAuthorMeta sends PUT /api/author-meta and returns updated authorMeta', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        ok: true,
        atUri: 'at://did:plc:abc/org.awesomeunreal.authorMeta/repo',
        authorMeta: {
          subjectUrl: 'https://github.com/org/repo',
          authorDid: 'did:plc:abc',
          tagline: 'Updated tagline',
          updatedAt: '2026-12-29T01:00:00.000Z',
        },
      }),
    );

    const res = await saveAuthorMeta(
      '',
      { subjectUrl: 'https://github.com/org/repo', tagline: 'Updated tagline', ueVersions: ['5.5'] },
      fetchMock as unknown as typeof fetch,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.atUri).toBe('at://did:plc:abc/org.awesomeunreal.authorMeta/repo');
      expect(res.authorMeta.tagline).toBe('Updated tagline');
    }
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/author-meta',
      expect.objectContaining({
        method: 'PUT',
        credentials: 'same-origin',
        body: JSON.stringify({
          subjectUrl: 'https://github.com/org/repo',
          tagline: 'Updated tagline',
          ueVersions: ['5.5'],
        }),
      }),
    );
  });

  it('submitPetition sends POST /api/petitions and handles error responses', async () => {
    const okFetch = vi.fn(async () =>
      jsonResponse(
        {
          ok: true,
          petition: {
            id: 'pet-1',
            itemId: 'item-1',
            type: 'org_claim',
            githubOrgId: 'EpicGames',
            replacementRepoUrl: null,
            requesterDid: 'did:plc:user1',
            status: 'pending',
            resolvedByDid: null,
          },
        },
        201,
      ),
    );

    const res = await submitPetition(
      '/sub/',
      { itemId: 'item-1', type: 'org_claim', githubOrgId: 'EpicGames' },
      okFetch as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    expect(okFetch).toHaveBeenCalledWith(
      '/sub/api/petitions',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
      }),
    );

    const conflictFetch = vi.fn(async () =>
      jsonResponse({ error: 'conflict', message: 'Pending petition already exists' }, 409),
    );
    const errRes = await submitPetition(
      '',
      { itemId: 'item-1', type: 'external_claim' },
      conflictFetch as unknown as typeof fetch,
    );
    expect(errRes).toEqual({
      ok: false,
      status: 409,
      error: 'conflict',
      message: 'Pending petition already exists',
    });
  });

  it('fetchAdminPetitions and resolveAdminPetition call admin petition endpoints', async () => {
    const listFetch = vi.fn(async () =>
      jsonResponse({
        ok: true,
        petitions: [
          {
            id: 'pet-2',
            itemId: 'item-2',
            type: 'replacement_repo',
            githubOrgId: null,
            replacementRepoUrl: 'https://github.com/new/repo',
            requesterDid: 'did:plc:req',
            status: 'pending',
            resolvedByDid: null,
            requesterHandle: 'alice.bsky.social',
            requesterDisplayName: 'Alice',
            requesterGitHubLogin: 'alice',
          },
        ],
      }),
    );

    const listRes = await fetchAdminPetitions('', 'pending', listFetch as unknown as typeof fetch);
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.petitions).toHaveLength(1);
      expect(listRes.petitions[0].id).toBe('pet-2');
    }
    expect(listFetch).toHaveBeenCalledWith(
      '/api/admin/petitions?status=pending',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );

    const resolveFetch = vi.fn(async () =>
      jsonResponse({ ok: true, id: 'pet-2', status: 'approved' }),
    );
    const resolveRes = await resolveAdminPetition(
      '/base/',
      'pet-2',
      'approved',
      resolveFetch as unknown as typeof fetch,
    );
    expect(resolveRes).toEqual({ ok: true, id: 'pet-2', status: 'approved' });
    expect(resolveFetch).toHaveBeenCalledWith(
      '/base/api/admin/petitions/pet-2/resolve',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ decision: 'approved' }),
      }),
    );
  });
});

describe('astro page wiring', () => {
  it('resources/[id].astro wires authorMeta display and petition claim form without inline maintainer controls', () => {
    const content = read('src/pages/resources/[id].astro');
    expect(content).toContain('data-github-owner={resource.githubOwner ?? \'\'}');
    expect(content).toContain('id="author-meta-tagline"');
    expect(content).toContain('id="author-meta-docs-link"');
    expect(content).not.toContain('id="maintainer-controls-panel"');
    expect(content).toContain('id="petition-claim-panel"');
    expect(content).toContain('fetchAuthorMeta');
    expect(content).toContain('submitPetition');
    expect(content).toContain('hasAdminAccess');
    expect(content).toContain('__MISSING_ADMIN_GATE__');

    const editPage = read('src/pages/profile/plugin/edit.astro');
    expect(editPage).toContain('id="edit-category"');
    expect(editPage).toContain('<textarea');
    expect(editPage).toContain('id="edit-tagline"');
    expect(editPage).toContain('id="edit-platforms"');
    expect(editPage).toContain('id="edit-hide-support"');
    expect(editPage).toContain('id="edit-support-links-list"');
    expect(editPage).not.toContain('id="edit-graphic-color"');
    expect(editPage).not.toContain('id="edit-graphic-pattern"');
  });

  it('admin/index.astro wires the Petitions tab, access gate, and resolve handlers', () => {
    const content = read('src/pages/admin/index.astro');
    expect(content).toContain('data-admin-tab="petitions"');
    expect(content).toContain('id="tab-panel-petitions"');
    expect(content).toContain('hasPetitionsAccess');
    expect(content).toContain('fetchAdminPetitions');
    expect(content).toContain('resolveAdminPetition');
    expect(content).toContain(':global(.admin-petition-card)');
  });
});
