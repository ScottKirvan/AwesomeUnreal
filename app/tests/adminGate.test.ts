import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adminActionsEnabled } from '../src/lib/adminGate.js';

const read = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('admin gate', () => {
  it('given no user, adminActionsEnabled() stays closed', () => {
    expect(adminActionsEnabled()).toBe(false);
    expect(adminActionsEnabled(null)).toBe(false);
    expect(adminActionsEnabled({ authenticated: false })).toBe(false);
  });

  it('given a user, adminActionsEnabled(user) delegates to editor/admin access', () => {
    expect(adminActionsEnabled({ authenticated: true, roles: ['member'] })).toBe(false);
    expect(adminActionsEnabled({ authenticated: true, roles: ['mod'] })).toBe(false);
    expect(adminActionsEnabled({ authenticated: true, roles: ['editor'] })).toBe(true);
    expect(adminActionsEnabled({ authenticated: true, roles: ['admin'] })).toBe(true);
    expect(adminActionsEnabled({ authenticated: true, roles: ['ops'], opsScopes: ['edit'] })).toBe(true);
  });

  it('src/pages/resources/[id].astro marks its gate with __MISSING_ADMIN_GATE__', () => {
    const content = read('src/pages/resources/[id].astro');
    expect(content).toContain('__MISSING_ADMIN_GATE__');
    expect(content).toMatch(/if \(adminActionsEnabled\(\)\)/);
  });

  it('src/pages/admin/badges.astro gates its workspace with hasEditorAccess and adminActionsEnabled', () => {
    const content = read('src/pages/admin/badges.astro');
    expect(content).toContain('hasEditorAccess');
    expect(content).toMatch(/adminActionsEnabled\(/);
  });
});
