import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationPath = path.join(workerDir, 'migrations/0001_stage2.sql');
const specPath = path.join(workerDir, '../notes/dev/cloudflare.md');

interface Statement {
  name: string;
  table: string;
  text: string;
}

// Splits SQL into CREATE statements, each with the comment lines directly above it.
function parseStatements(sql: string): { statements: Statement[]; stray: string[] } {
  const statements: Statement[] = [];
  const stray: string[] = [];
  let comments: string[] = [];
  let current: string[] | null = null;

  for (const line of sql.split(/\r?\n/)) {
    if (!current && /^\s*CREATE\b/.test(line)) {
      current = comments;
      comments = [];
    }
    if (current) {
      current.push(line);
      if (/;\s*(--.*)?$/.test(line)) {
        const text = current.join('\n');
        const match =
          /CREATE\s+(?:UNIQUE\s+)?(?:VIRTUAL\s+)?(TABLE|INDEX)\s+(\w+)(?:\s+ON\s+(\w+))?/.exec(text) ??
          /CREATE\s+(TRIGGER)\s+(\w+)\s+(?:BEFORE|AFTER)\s+(?:INSERT|UPDATE|DELETE)\s+ON\s+(\w+)/.exec(text);
        if (!match) throw new Error(`Unrecognised statement:\n${text}`);
        statements.push({ name: match[2], table: match[1] === 'TABLE' ? match[2] : match[3], text });
        current = null;
      }
    } else if (/^\s*--/.test(line)) {
      comments.push(line);
    } else if (line.trim() === '') {
      stray.push(...comments);
      comments = [];
    } else {
      stray.push(line);
    }
  }
  if (current) throw new Error(`Unterminated statement:\n${current.join('\n')}`);
  stray.push(...comments);
  return { statements, stray };
}

function specSchemaSql(markdown: string): string {
  const section = /^## 4\. .*$/m.exec(markdown);
  if (!section) throw new Error('cloudflare.md has no "## 4." heading');
  const block = /```sql\r?\n([\s\S]*?)```/.exec(markdown.slice(section.index));
  if (!block) throw new Error('cloudflare.md §4 has no sql code block');
  return block[1];
}

describe('given 0001_stage2.sql and the cloudflare.md §4 schema', () => {
  const migration = parseStatements(readFileSync(migrationPath, 'utf8'));
  const spec = parseStatements(specSchemaSql(readFileSync(specPath, 'utf8')));
  const stage2Tables = new Set(migration.statements.filter((s) => s.name === s.table).map((s) => s.name));

  it('then the migration holds only CREATE statements and their comments', () => {
    expect(migration.stray).toEqual([]);
    expect(stage2Tables).toEqual(
      new Set(['resources', 'resources_fts', 'submissions', 'resource_images', 'r2_pending_deletes', 'admin_actions', 'cache_generation']),
    );
  });

  it('then every Stage 2 statement in §4, with its comments, is in the migration verbatim and in the same order', () => {
    const specStage2 = spec.statements.filter((s) => stage2Tables.has(s.table));
    expect(migration.statements.map((s) => s.text)).toEqual(specStage2.map((s) => s.text));
  });
});

describe('given SQL that differs from another copy', () => {
  const base = `-- About t.\nCREATE TABLE t (\n  a TEXT -- note\n);\nCREATE INDEX idx_t ON t(a);\n`;

  it('when a column changes, then the statements differ', () => {
    const changed = base.replace('a TEXT', 'a INTEGER');
    expect(parseStatements(changed).statements.map((s) => s.text)).not.toEqual(
      parseStatements(base).statements.map((s) => s.text),
    );
  });

  it('when a comment changes, then the statements differ', () => {
    const changed = base.replace('About t.', 'About table t.');
    expect(parseStatements(changed).statements[0].text).not.toBe(parseStatements(base).statements[0].text);
  });

  it('when an index is added, then it is attributed to its table', () => {
    const { statements } = parseStatements(base);
    expect(statements.map((s) => [s.name, s.table])).toEqual([['t', 't'], ['idx_t', 't']]);
  });

  it('when a trigger is added, then it is attributed to the table it fires on', () => {
    const { statements } = parseStatements(`${base}CREATE TRIGGER t_bump AFTER UPDATE ON t BEGIN SELECT 1; END;\n`);
    expect(statements.map((s) => [s.name, s.table])).toEqual([['t', 't'], ['idx_t', 't'], ['t_bump', 't']]);
  });

  it('when a statement other than CREATE appears, then it is reported as stray', () => {
    expect(parseStatements(`${base}PRAGMA foreign_keys = OFF;\n`).stray).toEqual(['PRAGMA foreign_keys = OFF;']);
  });
});
