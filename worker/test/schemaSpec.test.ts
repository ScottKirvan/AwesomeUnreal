import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(workerDir, 'migrations');
const specPath = path.join(workerDir, '../notes/dev/cloudflare.md');

type Statement =
  | { kind: 'create'; name: string; table: string; text: string }
  | { kind: 'rename'; table: string; to: string; text: string }
  | { kind: 'drop'; table: string; text: string }
  | { kind: 'copy'; table: string; text: string };

function classify(text: string): Statement | null {
  const create =
    /CREATE\s+(?:UNIQUE\s+)?(?:VIRTUAL\s+)?(TABLE|INDEX)\s+(\w+)(?:\s+ON\s+(\w+))?/.exec(text) ??
    /CREATE\s+(TRIGGER)\s+(\w+)\s+(?:BEFORE|AFTER)\s+(?:INSERT|UPDATE|DELETE)\s+ON\s+(\w+)/.exec(text);
  if (create) return { kind: 'create', name: create[2], table: create[1] === 'TABLE' ? create[2] : create[3], text };
  const rename = /^\s*ALTER\s+TABLE\s+(\w+)\s+RENAME\s+TO\s+(\w+)\s*;/m.exec(text);
  if (rename) return { kind: 'rename', table: rename[1], to: rename[2], text };
  const drop = /^\s*DROP\s+TABLE\s+(\w+)\s*;/m.exec(text);
  if (drop) return { kind: 'drop', table: drop[1], text };
  const copy = /^\s*INSERT\s+INTO\s+(\w+)\s*\([^)]*\)\s*SELECT\b/m.exec(text);
  if (copy) return { kind: 'copy', table: copy[1], text };
  return null;
}

// Splits SQL into statements, each with the comment lines directly above it.
function parseStatements(sql: string): { statements: Statement[]; stray: string[] } {
  const statements: Statement[] = [];
  const stray: string[] = [];
  let comments: string[] = [];
  let current: string[] | null = null;

  for (const line of sql.split(/\r?\n/)) {
    const isComment = /^\s*--/.test(line);
    if (!current && line.trim() !== '' && !isComment) {
      current = comments;
      comments = [];
    }
    if (current) {
      current.push(line);
      if (/;\s*(--.*)?$/.test(line)) {
        const text = current.join('\n');
        const statement = classify(text);
        if (statement) statements.push(statement);
        else stray.push(...current);
        current = null;
      }
    } else if (isComment) {
      comments.push(line);
    } else {
      stray.push(...comments);
      comments = [];
    }
  }
  if (current) throw new Error(`Unterminated statement:\n${current.join('\n')}`);
  stray.push(...comments);
  return { statements, stray };
}

// The CREATE statements in force after running the statements in order, by table.
function schemaAfter(statements: readonly Statement[]): Map<string, string[]> {
  const schema = new Map<string, string[]>();
  for (const statement of statements) {
    if (statement.kind === 'create') schema.set(statement.table, [...(schema.get(statement.table) ?? []), statement.text]);
    if (statement.kind === 'drop') schema.delete(statement.table);
    if (statement.kind === 'rename') {
      schema.set(statement.to, schema.get(statement.table) ?? []);
      schema.delete(statement.table);
    }
  }
  return schema;
}

function specSchemaSql(markdown: string): string {
  const section = /^## 4\. .*$/m.exec(markdown);
  if (!section) throw new Error('cloudflare.md has no "## 4." heading');
  const block = /```sql\r?\n([\s\S]*?)```/.exec(markdown.slice(section.index));
  if (!block) throw new Error('cloudflare.md §4 has no sql code block');
  return block[1];
}

// Stage 3's tables come from their own migrations and are outside this check.
const STAGE2_TABLES = new Set(['resources', 'resources_fts', 'submissions', 'resource_images', 'r2_pending_deletes', 'admin_actions', 'cache_generation']);

describe('given the migrations and the cloudflare.md §4 schema', () => {
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const migrations = files.map((file) => ({ file, ...parseStatements(readFileSync(path.join(migrationsDir, file), 'utf8')) }));
  const stage2Migrations = migrations.filter((m) => m.statements.some((s) => STAGE2_TABLES.has(s.table)));
  const schema = new Map([...schemaAfter(migrations.flatMap((m) => m.statements))].filter(([table]) => STAGE2_TABLES.has(table)));
  const spec = parseStatements(specSchemaSql(readFileSync(specPath, 'utf8')));

  it('then there is more than one migration, numbered in order from 0001', () => {
    expect(files.length).toBeGreaterThan(1);
    expect(files.map((f) => f.slice(0, 4))).toEqual(files.map((_, i) => String(i + 1).padStart(4, '0')));
  });

  it('then 0001 holds only CREATE statements and their comments', () => {
    const [first] = migrations;
    expect(first.stray).toEqual([]);
    expect(first.statements.every((s) => s.kind === 'create')).toBe(true);
  });

  it('then every later migration that touches a Stage 2 table holds only CREATE statements and table rebuilds, with their comments', () => {
    expect(stage2Migrations.map((m) => m.file)).toContain('0003_submission_pipeline.sql');
    for (const migration of stage2Migrations.slice(1)) expect(migration.stray, migration.file).toEqual([]);
  });

  it('then the migrations leave every Stage 2 table', () => {
    expect(new Set(schema.keys())).toEqual(STAGE2_TABLES);
  });

  it('then every Stage 2 statement in §4, with its comments, is what the migrations leave, verbatim and in the same order per table', () => {
    const specStage2 = new Map<string, string[]>();
    for (const s of spec.statements) {
      if (s.kind === 'create' && schema.has(s.table)) specStage2.set(s.table, [...(specStage2.get(s.table) ?? []), s.text]);
    }
    expect(Object.fromEntries(schema)).toEqual(Object.fromEntries(specStage2));
  });
});

describe('given SQL that differs from another copy', () => {
  const base = `-- About t.\nCREATE TABLE t (\n  a TEXT -- note\n);\nCREATE INDEX idx_t ON t(a);\n`;
  const texts = (sql: string) => parseStatements(sql).statements.map((s) => s.text);

  it('when a column changes, then the statements differ', () => {
    expect(texts(base.replace('a TEXT', 'a INTEGER'))).not.toEqual(texts(base));
  });

  it('when a comment changes, then the statements differ', () => {
    expect(texts(base.replace('About t.', 'About table t.'))[0]).not.toBe(texts(base)[0]);
  });

  it('when an index is added, then it is attributed to its table', () => {
    expect([...schemaAfter(parseStatements(base).statements)]).toEqual([['t', [texts(base)[0], texts(base)[1]]]]);
  });

  it('when a trigger is added, then it is attributed to the table it fires on', () => {
    const sql = `${base}CREATE TRIGGER t_bump AFTER UPDATE ON t BEGIN SELECT 1; END;\n`;
    expect(schemaAfter(parseStatements(sql).statements).get('t')).toHaveLength(3);
  });

  it('when a statement other than CREATE or a rebuild appears, then it is reported as stray', () => {
    expect(parseStatements(`${base}PRAGMA foreign_keys = OFF;\n`).stray).toEqual(['PRAGMA foreign_keys = OFF;']);
  });

  it('when a table is rebuilt, then only the new statements remain', () => {
    const rebuilt = `${base}ALTER TABLE t RENAME TO t_old;\n-- New t.\nCREATE TABLE t (\n  a TEXT NOT NULL\n);\nINSERT INTO t (a) SELECT a FROM t_old;\nDROP TABLE t_old;\nCREATE INDEX idx_t ON t(a);\n`;
    const { statements, stray } = parseStatements(rebuilt);
    expect(stray).toEqual([]);
    expect([...schemaAfter(statements)]).toEqual([
      ['t', ['-- New t.\nCREATE TABLE t (\n  a TEXT NOT NULL\n);', 'CREATE INDEX idx_t ON t(a);']],
    ]);
  });
});
