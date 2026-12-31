import { describe, expect, it } from 'vitest';
import {
  MAX_STATEMENT_BYTES,
  loadCatalog,
  planDevRankHistoryStatements,
  planPluginRankHistoryStatements,
} from '../scripts/catalog-load.mjs';
import { computeDevRanks, computePluginPopularityRanks } from '../../app/src/lib/devRank.js';
import { memberPageEntries } from '../../app/src/lib/memberPages.js';
import type { CatalogResource } from '../../app/src/lib/types.js';

const DAY = 86_400_000;
// The catalog's generatedAt; the load runs later, as it does in a deploy.
const RANKED_AT = Date.parse('2026-12-20T00:00:00Z');
const RECORDED_AT = RANKED_AT + 30 * DAY;

type Rec = { id: string; subjectUrl: string; [key: string]: unknown };

function rec(id: string, owner: string, extra: Record<string, unknown> = {}): Rec {
  return {
    id,
    subjectUrl: `https://github.com/${owner}/${id}`,
    name: id,
    description: `About ${id}`,
    category: 'Misc',
    githubOwner: owner,
    githubStars: 0,
    githubForks: 0,
    ueVersions: ['5.4'],
    contributors: [],
    ...extra,
  };
}

// alice's push is recent at RANKED_AT, so she leads then; by RECORDED_AT her recency boost
// has faded and bob's three stars put him ahead. A rejected resource would put dave first.
const CATALOG: Rec[] = [
  rec('alice-tool', 'alice', { defaultBranchCommittedAt: new Date(RANKED_AT).toISOString() }),
  rec('bob-tool', 'bob', { githubStars: 3 }),
  rec('zed-tool', 'zed', { githubStars: 1 }),
  rec('amy-tool', 'amy', { githubStars: 1 }),
  rec('dave-gone', 'dave', { githubStars: 9000, curation: { status: 'rejected' } }),
];

interface Row {
  key: string;
  rank: number;
  score: number;
  stars?: number;
  recordedAt: number;
}

function rowsOf(statements: string[]): Row[] {
  const rows: Row[] = [];
  const tuple = /\(CAST\(X'([0-9a-f]*)' AS TEXT\), (\d+), ([-\d.e]+), (?:(\d+), )?(\d+)\)/g;
  for (const statement of statements) {
    for (const m of statement.matchAll(tuple)) {
      rows.push({
        key: Buffer.from(m[1], 'hex').toString('utf8'),
        rank: Number(m[2]),
        score: Number(m[3]),
        ...(m[4] !== undefined ? { stars: Number(m[4]) } : {}),
        recordedAt: Number(m[5]),
      });
    }
  }
  return rows;
}

const asResources = (records: Rec[]) => records as unknown as CatalogResource[];
const visible = CATALOG.filter((r) => (r.curation as { status?: string } | undefined)?.status !== 'rejected');

describe('planDevRankHistoryStatements', () => {
  it('given no rank state (the history table is missing), then it records nothing', () => {
    expect(planDevRankHistoryStatements(CATALOG, undefined, RECORDED_AT, RANKED_AT)).toEqual([]);
  });

  it('given an empty history, then it records every ranked owner once, at the load time', () => {
    const rows = rowsOf(planDevRankHistoryStatements(CATALOG, {}, RECORDED_AT, RANKED_AT));
    expect(rows.map((r) => r.key).sort()).toEqual(['alice', 'amy', 'bob', 'zed']);
    expect(new Set(rows.map((r) => r.recordedAt))).toEqual(new Set([RECORDED_AT]));
  });

  it('given the ranks it would record, then the rows hold the shared calculation as of the catalog time', () => {
    const rows = rowsOf(planDevRankHistoryStatements(CATALOG, {}, RECORDED_AT, RANKED_AT));
    const expected = computeDevRanks(asResources(CATALOG), RANKED_AT);
    expect(rows.map((r) => [r.key, r.rank])).toEqual(expected.map((e) => [e.ownerSlug, e.devRank]));
    expect(rows.find((r) => r.key === 'alice')?.rank).toBe(1);
  });

  it('given every owner already at their latest recorded rank, then it records nothing', () => {
    const latest = Object.fromEntries(
      computeDevRanks(asResources(CATALOG), RANKED_AT).map((e) => [e.ownerSlug, e.devRank]),
    );
    expect(planDevRankHistoryStatements(CATALOG, latest, RECORDED_AT, RANKED_AT)).toEqual([]);
  });

  it('given one owner whose rank moved, then only that owner gets a row', () => {
    const latest = Object.fromEntries(
      computeDevRanks(asResources(CATALOG), RANKED_AT).map((e) => [e.ownerSlug, e.devRank]),
    );
    latest.bob = 4;
    latest.gone = 1;
    const rows = rowsOf(planDevRankHistoryStatements(CATALOG, latest, RECORDED_AT, RANKED_AT));
    expect(rows.map((r) => r.key)).toEqual(['bob']);
  });

  it('given more rows than fit in one statement, then they are split within D1 limits and none is lost', () => {
    const many = Array.from({ length: 4000 }, (_, i) => rec(`r${i}`, `owner-with-a-long-slug-${i}`));
    const statements = planDevRankHistoryStatements(many, {}, RECORDED_AT, RANKED_AT);
    expect(statements.length).toBeGreaterThan(1);
    for (const s of statements) expect(Buffer.byteLength(s, 'utf8')).toBeLessThanOrEqual(MAX_STATEMENT_BYTES);
    expect(rowsOf(statements)).toHaveLength(4000);
  });
});

describe('planPluginRankHistoryStatements', () => {
  it('given no rank state, then it records nothing', () => {
    expect(planPluginRankHistoryStatements(CATALOG, undefined, RECORDED_AT, RANKED_AT)).toEqual([]);
  });

  it('given an empty history, then it records every shown resource with its rank and stars, at the load time', () => {
    const rows = rowsOf(planPluginRankHistoryStatements(CATALOG, {}, RECORDED_AT, RANKED_AT));
    const expected = computePluginPopularityRanks(asResources(CATALOG), RANKED_AT);
    expect(rows.map((r) => [r.key, r.rank, r.stars])).toEqual(
      expected.map((e) => [e.resourceId, e.popularityRank, e.stars]),
    );
    expect(rows.map((r) => r.key)).not.toContain('dave-gone');
    expect(new Set(rows.map((r) => r.recordedAt))).toEqual(new Set([RECORDED_AT]));
  });

  it('given every resource at its latest recorded rank, then it records nothing', () => {
    const latest = Object.fromEntries(
      computePluginPopularityRanks(asResources(CATALOG), RANKED_AT).map((e) => [e.resourceId, e.popularityRank]),
    );
    expect(planPluginRankHistoryStatements(CATALOG, latest, RECORDED_AT, RANKED_AT)).toEqual([]);
  });

  it('given one resource whose rank moved, then only that resource gets a row', () => {
    const latest = Object.fromEntries(
      computePluginPopularityRanks(asResources(CATALOG), RANKED_AT).map((e) => [e.resourceId, e.popularityRank]),
    );
    latest['zed-tool'] = 99;
    const rows = rowsOf(planPluginRankHistoryStatements(CATALOG, latest, RECORDED_AT, RANKED_AT));
    expect(rows.map((r) => r.key)).toEqual(['zed-tool']);
  });
});

describe('given a member page built from a catalog and the load of the same catalog', () => {
  it("then the page's DEVmeter rank and total are what the history records for every owner", () => {
    // The page sees what the site shows (rejected removed); the load gets every record.
    const pages = memberPageEntries(asResources(visible), RANKED_AT);
    const recorded = new Map(
      rowsOf(planDevRankHistoryStatements(CATALOG, {}, RECORDED_AT, RANKED_AT)).map((r) => [r.key, r.rank]),
    );
    expect(pages.map((p) => [p.params.owner, p.props.devRank]).sort()).toEqual(
      [...recorded.entries()].sort(),
    );
    for (const p of pages) expect(p.props.totalMaintainers).toBe(recorded.size);
  });
});

describe('loadCatalog rank history', () => {
  it('given a rank time, then the history it writes ranks as of that time, not the load time', async () => {
    const executed: string[] = [];
    const target = {
      readState: async () => ({ records: [], pendingKeys: [], latestDevRanks: {}, latestPluginRanks: {} }),
      readPendingKeys: async () => [],
      deleteObjects: async () => {},
      execute: async (statements: string[]) => {
        executed.push(...statements);
        return { rowsWritten: 0 };
      },
    };
    await loadCatalog({ records: CATALOG, target, rankedAtMs: RANKED_AT });
    const devRows = rowsOf(executed.filter((s) => s.startsWith('INSERT INTO devrank_history')));
    expect(devRows.map((r) => [r.key, r.rank])).toEqual(
      computeDevRanks(asResources(CATALOG), RANKED_AT).map((e) => [e.ownerSlug, e.devRank]),
    );
    const pluginRows = rowsOf(executed.filter((s) => s.startsWith('INSERT INTO plugin_rank_history')));
    expect(pluginRows.map((r) => [r.key, r.rank])).toEqual(
      computePluginPopularityRanks(asResources(CATALOG), RANKED_AT).map((e) => [e.resourceId, e.popularityRank]),
    );
  });
});
