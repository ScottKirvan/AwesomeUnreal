import { describe, expect, it } from 'vitest';
import { parseWranglerJson } from '../scripts/load-catalog.mjs';

// Captured from `wrangler d1 execute DB --remote --file <sql> --yes --json` (wrangler
// 4.176.0): D1's import prints upload progress on stdout before the JSON.
const remoteFileOutput = [
  '├ Checking if file needs uploading',
  '│',
  '├ 🌀 Uploading 9db4b8d2-44fc-430c-8f88-a154390b9ac5.e6d23f23c49b7d17.sql',
  '│ 🌀 Uploading complete.',
  '│',
  '[',
  '  {',
  '    "results": [{ "Total queries executed": 1, "Rows read": 0, "Rows written": 3 }],',
  '    "success": true,',
  '    "meta": { "changes": 3, "rows_read": 0, "rows_written": 3 }',
  '  }',
  ']',
  '',
].join('\n');

const localOutput = '[\n  {\n    "results": [{ "n": 216 }],\n    "success": true,\n    "meta": { "rows_written": 0 }\n  }\n]\n';

describe('parseWranglerJson', () => {
  it('given remote --file output with upload progress before the JSON, then it returns the JSON', () => {
    const parsed = parseWranglerJson(remoteFileOutput) as { meta: { rows_written: number } }[];
    expect(parsed[0].meta.rows_written).toBe(3);
  });

  it('given output that is only JSON, then it returns the JSON', () => {
    const parsed = parseWranglerJson(localOutput) as { results: { n: number }[] }[];
    expect(parsed[0].results[0].n).toBe(216);
  });

  it('given output with no JSON, then it fails and quotes the output', () => {
    expect(() => parseWranglerJson('├ Checking if file needs uploading\n')).toThrow(
      /no JSON[\s\S]*Checking if file needs uploading/,
    );
  });
});
