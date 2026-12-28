import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adminActionsEnabled } from '../src/lib/adminGate.js';

const read = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('admin gate', () => {
  it('given no user permissions matrix yet, then admin actions stay closed', () => {
    expect(adminActionsEnabled()).toBe(false);
  });

  it.each(['src/lib/adminGate.ts', 'src/pages/resources/[id].astro', 'src/pages/admin/badges.astro'])(
    '%s marks its gate with __MISSING_ADMIN_GATE__',
    (file) => {
      expect(read(file)).toContain('__MISSING_ADMIN_GATE__');
    },
  );

  it.each(['src/pages/resources/[id].astro', 'src/pages/admin/badges.astro'])(
    '%s opens its admin controls only through adminActionsEnabled()',
    (file) => {
      expect(read(file)).toMatch(/if \(adminActionsEnabled\(\)\)/);
    },
  );
});
