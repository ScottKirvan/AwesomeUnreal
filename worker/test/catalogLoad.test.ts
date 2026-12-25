import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MAX_STATEMENT_BYTES,
  catalogRecords,
  loadCatalog,
  planCatalogLoad,
  sqlText,
} from '../scripts/catalog-load.mjs';
import { bucketName } from '../scripts/load-catalog.mjs';

type Rec = { id: string; subjectUrl: string; [key: string]: unknown };

function rec(id: string, extra: Record<string, unknown> = {}): Rec {
  return { id, subjectUrl: `https://github.com/a/${id}`, name: id, ...extra };
}

const EMPTY = { records: [], images: [] };

function stateOf(records: Rec[], images: { resourceId: string; r2Key: string }[] = []) {
  return { records: records.map((r) => ({ id: r.id, recordJson: JSON.stringify(r) })), images };
}

describe('catalogRecords', () => {
  it('given a catalog, then it returns its resources in order', () => {
    const resources = [rec('a'), rec('b', { isStaging: true })];
    expect(catalogRecords({ generatedAt: 'x', resources })).toEqual(resources);
  });

  it('given no resources array, then it throws', () => {
    expect(() => catalogRecords({})).toThrow(/"resources" array/);
    expect(() => catalogRecords(null)).toThrow(/"resources" array/);
  });

  it('given a resource without a string id or subjectUrl, then it throws naming its position', () => {
    expect(() => catalogRecords({ resources: [rec('a'), { subjectUrl: 'https://x' }] })).toThrow(/resources\[1\].*id/);
    expect(() => catalogRecords({ resources: [{ id: 'a' }] })).toThrow(/resources\[0\].*subjectUrl/);
    expect(() => catalogRecords({ resources: ['a'] })).toThrow(/resources\[0\]/);
  });

  it('given two resources with the same id or subjectUrl, then it throws naming the duplicate', () => {
    expect(() => catalogRecords({ resources: [rec('a'), rec('a')] })).toThrow(/duplicate id "a"/);
    expect(() =>
      catalogRecords({ resources: [rec('a'), { ...rec('b'), subjectUrl: 'https://github.com/a/a' }] }),
    ).toThrow(/duplicate subjectUrl "https:\/\/github.com\/a\/a"/);
  });
});

describe('sqlText', () => {
  it('encodes text as a UTF-8 hex literal cast to TEXT, so no character can end the literal or the statement', () => {
    expect(sqlText("a'; --é")).toBe(`CAST(X'${Buffer.from("a'; --é", 'utf8').toString('hex')}' AS TEXT)`);
    expect(sqlText('BEGIN TRANSACTION;')).not.toMatch(/BEGIN|;/);
  });
});

describe('planCatalogLoad', () => {
  it('given an empty database, then every resource is an insert', () => {
    const plan = planCatalogLoad([rec('a'), rec('b')], EMPTY);
    expect(plan.inserts).toEqual(['a', 'b']);
    expect(plan.updates).toEqual([]);
    expect(plan.deletes).toEqual([]);
    expect(plan.statements.length).toBeGreaterThan(0);
  });

  it('given the database already holds the same records, then nothing is planned', () => {
    const records = [rec('a'), rec('b')];
    const plan = planCatalogLoad(records, stateOf(records));
    expect(plan).toMatchObject({ inserts: [], updates: [], deletes: [], statements: [] });
  });

  it('given one record changed, then only that record is an update', () => {
    const before = [rec('a'), rec('b')];
    const plan = planCatalogLoad([rec('a'), rec('b', { name: 'B2' })], stateOf(before));
    expect(plan).toMatchObject({ inserts: [], updates: ['b'], deletes: [] });
    expect(plan.statements.join('\n')).toContain(Buffer.from(JSON.stringify(rec('b', { name: 'B2' }))).toString('hex'));
    expect(plan.statements.join('\n')).not.toContain(Buffer.from('"a"').toString('hex'));
  });

  it('given the same fields in another key order, then it is an update, since record_json stores the text exactly', () => {
    const stored = { name: 'a', id: 'a', subjectUrl: 'https://github.com/a/a' };
    const plan = planCatalogLoad([rec('a')], stateOf([stored as Rec]));
    expect(plan.updates).toEqual(['a']);
  });

  it('given a record no longer in the catalog, then it is deleted with its image keys', () => {
    const plan = planCatalogLoad(
      [rec('a')],
      stateOf([rec('a'), rec('gone')], [
        { resourceId: 'gone', r2Key: 'images/gone/1.webp' },
        { resourceId: 'gone', r2Key: 'images/gone/2.webp' },
        { resourceId: 'a', r2Key: 'images/a/1.webp' },
      ]),
    );
    expect(plan.deletes).toEqual([{ id: 'gone', r2Keys: ['images/gone/1.webp', 'images/gone/2.webp'] }]);
    expect(plan.inserts).toEqual([]);
    expect(plan.updates).toEqual([]);
  });

  it('then deletes come before inserts and updates, so a removed row frees its subjectUrl first', () => {
    const plan = planCatalogLoad([rec('new')], stateOf([rec('old')]));
    const firstDelete = plan.statements.findIndex((s: string) => s.startsWith('DELETE FROM resources'));
    const firstUpsert = plan.statements.findIndex((s: string) => s.startsWith('INSERT INTO resources ('));
    expect(firstDelete).toBeGreaterThanOrEqual(0);
    expect(firstDelete).toBeLessThan(firstUpsert);
  });

  it('then no statement deletes or replaces rows wholesale', () => {
    const plan = planCatalogLoad([rec('a', { name: 'x' })], stateOf([rec('a'), rec('b')]));
    for (const s of plan.statements) {
      expect(s).not.toMatch(/REPLACE|DELETE FROM resources(?! WHERE id = )/);
      expect(s).not.toMatch(/'rebuild'/);
    }
  });

  it('then every statement is within the D1 statement limit', () => {
    const plan = planCatalogLoad([rec('a', { description: 'x'.repeat(40_000) })], EMPTY);
    for (const s of plan.statements) expect(Buffer.byteLength(s, 'utf8')).toBeLessThanOrEqual(MAX_STATEMENT_BYTES);
  });

  it('given a record whose statement would exceed the D1 statement limit, then it throws naming the record', () => {
    const big = rec('big', { description: 'x'.repeat(MAX_STATEMENT_BYTES) });
    expect(() => planCatalogLoad([rec('a'), big], EMPTY)).toThrow(/"big".*100000 bytes/);
  });
});

describe('loadCatalog', () => {
  function fakeTarget(state: ReturnType<typeof stateOf>, failOn?: 'deleteObjects' | 'execute') {
    const calls: string[] = [];
    return {
      calls,
      readState: async () => {
        calls.push('readState');
        return state;
      },
      deleteObjects: async (keys: string[]) => {
        calls.push(`deleteObjects:${keys.join(',')}`);
        if (failOn === 'deleteObjects') throw new Error('R2 down');
      },
      execute: async (statements: string[]) => {
        calls.push(`execute:${statements.length}`);
        if (failOn === 'execute') throw new Error('D1 down');
        return { rowsWritten: 7 };
      },
    };
  }

  it('given nothing changed, then it writes nothing and reports zero rows written', async () => {
    const records = [rec('a')];
    const target = fakeTarget(stateOf(records));
    const result = await loadCatalog({ records, target });
    expect(target.calls).toEqual(['readState']);
    expect(result).toEqual({ inserted: 0, updated: 0, deleted: 0, objectsDeleted: 0, rowsWritten: 0 });
  });

  it('given a removed resource with images, then its R2 objects are deleted before the database is written', async () => {
    const target = fakeTarget(stateOf([rec('a'), rec('gone')], [{ resourceId: 'gone', r2Key: 'images/gone/1.webp' }]));
    const result = await loadCatalog({ records: [rec('a')], target });
    expect(target.calls).toEqual(['readState', 'deleteObjects:images/gone/1.webp', 'execute:2']);
    expect(result).toEqual({ inserted: 0, updated: 0, deleted: 1, objectsDeleted: 1, rowsWritten: 7 });
  });

  it('given a removed resource without images, then R2 is not called', async () => {
    const target = fakeTarget(stateOf([rec('a'), rec('gone')]));
    await loadCatalog({ records: [rec('a')], target });
    expect(target.calls).toEqual(['readState', 'execute:2']);
  });

  it('given the R2 delete fails, then the database is not written and the error propagates', async () => {
    const target = fakeTarget(stateOf([rec('gone')], [{ resourceId: 'gone', r2Key: 'k' }]), 'deleteObjects');
    await expect(loadCatalog({ records: [], target })).rejects.toThrow('R2 down');
    expect(target.calls).toEqual(['readState', 'deleteObjects:k']);
  });

  it('given a record too large for D1, then it throws before deleting objects or writing anything', async () => {
    const target = fakeTarget(stateOf([rec('gone')], [{ resourceId: 'gone', r2Key: 'k' }]));
    const big = rec('big', { description: 'x'.repeat(MAX_STATEMENT_BYTES) });
    await expect(loadCatalog({ records: [big], target })).rejects.toThrow(/"big"/);
    expect(target.calls).toEqual(['readState']);
  });

  it('then all statements go to the target in one call, so the target can apply them atomically', async () => {
    const target = fakeTarget(EMPTY as ReturnType<typeof stateOf>);
    const result = await loadCatalog({ records: [rec('a'), rec('b'), rec('c')], target });
    expect(target.calls.filter((c) => c.startsWith('execute'))).toHaveLength(1);
    expect(result.inserted).toBe(3);
  });
});

describe('bucketName', () => {
  it("given a wrangler config with a BUCKET R2 binding, then it is that binding's bucket_name", () => {
    const config = { r2_buckets: [{ binding: 'OTHER', bucket_name: 'x' }, { binding: 'BUCKET', bucket_name: 'images' }] };
    expect(bucketName(config)).toBe('images');
  });

  it('given no BUCKET R2 binding, then it throws', () => {
    expect(() => bucketName({ r2_buckets: [] })).toThrow(/BUCKET/);
    expect(() => bucketName({})).toThrow(/BUCKET/);
  });

  it("given the Worker's own wrangler.jsonc, then it names the images bucket", async () => {
    const { unstable_readConfig } = await import('wrangler');
    const config = unstable_readConfig({ config: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)) });
    expect(bucketName(config)).toBe('awesome-unreal-images');
  });
});
