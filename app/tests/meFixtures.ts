import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fetchCurrentUser, type MeResponse } from '../src/lib/authLoginUi.js';

// The Worker's real `GET /api/me` answers, one per kind of account; worker/test/meDecisions.test.ts
// fails when they differ from what the Worker says now.
export const ME_RESPONSES = JSON.parse(
  readFileSync(path.resolve(process.cwd(), '../worker/test/fixtures/me-responses.json'), 'utf8'),
) as Record<string, unknown>;

/** The account `/api/me` answered for, parsed as the app parses it. */
export function meAs(account: string): Promise<MeResponse> {
  if (!(account in ME_RESPONSES)) throw new Error(`no /api/me fixture for ${account}`);
  return fetchCurrentUser('', async () => new Response(JSON.stringify(ME_RESPONSES[account])));
}
