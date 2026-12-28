import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BUILD_ENVIRONMENT_FILE,
  readBuildEnvironment,
  writeBuildEnvironment,
} from '../../build-environment.mjs';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'build-environment-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the build environment record', () => {
  it.each(['production', 'staging'] as const)('given a build for %s, then it records and reads back that environment', (environment) => {
    writeBuildEnvironment(dir, environment);
    expect(JSON.parse(readFileSync(path.join(dir, BUILD_ENVIRONMENT_FILE), 'utf8'))).toEqual({ environment });
    expect(readBuildEnvironment(dir, 'The app build')).toBe(environment);
  });

  it('given a build with no record, then reading it says the build must be redone', () => {
    expect(() => readBuildEnvironment(dir, 'The app build')).toThrow(/The app build.*site-environment\.json.*rebuild/);
  });

  it.each([['{"environment":"prod"}'], ['{}'], ['not json']])('given the record %s, then reading it throws', (text) => {
    writeFileSync(path.join(dir, BUILD_ENVIRONMENT_FILE), text);
    expect(() => readBuildEnvironment(dir, 'The docs build')).toThrow(/The docs build/);
  });

  it('given an unknown environment, then nothing is written', () => {
    expect(() => writeBuildEnvironment(dir, 'prod' as never)).toThrow(/production.*staging/);
    expect(() => readFileSync(path.join(dir, BUILD_ENVIRONMENT_FILE))).toThrow();
  });
});
