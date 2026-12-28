import type { D1Database } from '@cloudflare/workers-types';
import { PROTECTED_IDS_SQL, READ_STATE_SQL, loadCatalog, storedRecords } from '../scripts/catalog-load.mjs';

interface Row {
  [column: string]: unknown;
}

// The catalog loader run against a D1 binding, applying each plan the way `wrangler d1
// execute --local --file` does: every statement in one db.batch(), one transaction.
// There is no R2 here; deleting an object is a no-op. `readProtected: false` leaves the
// published submissions' listings out of the state read, as if they were published after
// the read, so only the statements' own guard keeps them.
export function loadIntoD1(
  db: D1Database,
  records: readonly { id: string; subjectUrl: string }[],
  { readProtected = true }: { readProtected?: boolean } = {},
) {
  const pendingKeys = async () =>
    (await db.prepare('SELECT r2_key FROM r2_pending_deletes').all<Row>()).results.map((r) => String(r.r2_key));
  return loadCatalog({
    records: [...records],
    target: {
      readState: async () => ({
        records: storedRecords((await db.prepare(READ_STATE_SQL).all<Row>()).results),
        pendingKeys: await pendingKeys(),
        protectedIds: readProtected
          ? (await db.prepare(PROTECTED_IDS_SQL).all<Row>()).results.map((r) => String(r.resource_id))
          : [],
      }),
      readPendingKeys: pendingKeys,
      deleteObjects: async () => {},
      execute: async (statements: string[]) => {
        const results = await db.batch(statements.map((s) => db.prepare(s)));
        return { rowsWritten: results.reduce((sum, r) => sum + r.meta.rows_written, 0) };
      },
    },
  });
}
