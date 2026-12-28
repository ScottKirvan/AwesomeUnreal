import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeOutputs } from '../scripts/autoqa.mjs';

// $GITHUB_OUTPUT takes one key=value per line, so a line break in a value would let it
// write outputs of its own.
describe('writeOutputs, which writes the GitHub Actions step outputs', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'autoqa-outputs-'));
    file = path.join(dir, 'output');
    writeFileSync(file, 'earlier=1\n');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('given one-line values, then it appends one key=value line each', () => {
    writeOutputs(file, { submission_id: 'sub-1', waiting: '0', scan_url: '' });
    expect(readFileSync(file, 'utf8')).toBe('earlier=1\nsubmission_id=sub-1\nwaiting=0\nscan_url=\n');
  });

  it.each([
    ['a line feed', 'ok\nstatus=published'],
    ['a carriage return', 'ok\rstatus=published'],
    ['a CRLF', 'ok\r\nstatus=published'],
  ])('given a value holding %s, then it refuses with a clear error and writes nothing, even the outputs before it', (_case, value) => {
    expect(() => writeOutputs(file, { status: 'held', resource_id: value })).toThrow(
      /The resource_id output must be one line: it holds a line break, which would add outputs of its own/,
    );
    expect(readFileSync(file, 'utf8')).toBe('earlier=1\n');
  });

  it.each(['', 'has space', 'a=b', 'line\nbreak'])('given the key %j, then it refuses and writes nothing', (key) => {
    expect(() => writeOutputs(file, { [key]: 'x' })).toThrow(/is not a valid output name/);
    expect(readFileSync(file, 'utf8')).toBe('earlier=1\n');
  });

  it('given no output file, then it writes nothing and does not fail', () => {
    expect(() => writeOutputs(undefined, { status: 'held' })).not.toThrow();
  });
});
