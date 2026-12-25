import { describe, expect, it } from 'vitest';
import {
  canonicalCatalogSearch,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  parseCatalogQuery,
  type CatalogQuery,
} from '../src/catalogQuery.js';

function parse(search: string) {
  return parseCatalogQuery(new URLSearchParams(search));
}

function parsed(search: string): CatalogQuery {
  const result = parse(search);
  if (!result.ok) throw new Error(`expected ${search} to parse: ${result.message}`);
  return result.query;
}

describe('parseCatalogQuery', () => {
  it('given no parameters, then it uses the app defaults: popular, descending, archived hidden', () => {
    expect(parsed('')).toEqual({
      q: '',
      categoryGroup: [],
      category: [],
      ue: [],
      license: [],
      moduleType: [],
      showArchived: false,
      sort: 'popular',
      dir: 'desc',
      limit: DEFAULT_LIMIT,
      offset: 0,
    });
  });

  it('given q with surrounding spaces and capitals, then it is trimmed and lowercased as the app does', () => {
    expect(parsed('q=%20%20Voxel%20Terrain%20').q).toBe('voxel terrain');
  });

  it('given a filter as a comma list and as repeated parameters, then both are read like the app reads its URL', () => {
    const query = parsed('category=ai,%20audio&category=networking&ue=5.7&ue=UE5,&license=MIT&categoryGroup=plugins');
    expect(query.category).toEqual(['ai', 'audio', 'networking']);
    expect(query.ue).toEqual(['5.7', 'UE5']);
    expect(query.license).toEqual(['MIT']);
    expect(query.categoryGroup).toEqual(['plugins']);
  });

  it('given moduleType values, then each must be a module type the catalog uses', () => {
    expect(parsed('moduleType=runtime,editor,both,unknown').moduleType).toEqual(['runtime', 'editor', 'both', 'unknown']);
    expect(parse('moduleType=runtime,plugin')).toMatchObject({ ok: false, parameter: 'moduleType' });
  });

  it('given showArchived=1, then archived resources are included; 0 hides them; anything else is rejected', () => {
    expect(parsed('showArchived=1').showArchived).toBe(true);
    expect(parsed('showArchived=0').showArchived).toBe(false);
    expect(parse('showArchived=yes')).toMatchObject({ ok: false, parameter: 'showArchived' });
  });

  it('given a sort without dir, then the direction is the app default for that key', () => {
    expect(parsed('sort=name')).toMatchObject({ sort: 'name', dir: 'asc' });
    expect(parsed('sort=author')).toMatchObject({ sort: 'author', dir: 'asc' });
    expect(parsed('sort=readme')).toMatchObject({ sort: 'readme', dir: 'asc' });
    expect(parsed('sort=stars')).toMatchObject({ sort: 'stars', dir: 'desc' });
    expect(parsed('sort=stars&dir=asc')).toMatchObject({ sort: 'stars', dir: 'asc' });
  });

  it('given dir without sort, then it is ignored as the app ignores it: popular, descending', () => {
    expect(parsed('dir=asc')).toMatchObject({ sort: 'popular', dir: 'desc' });
    expect(canonicalCatalogSearch(parsed('dir=asc'))).toBe(canonicalCatalogSearch(parsed('')));
  });

  it('given every app sort key, then each is accepted', () => {
    for (const key of ['popular', 'readme', 'stars', 'updated', 'name', 'author', 'sponsorable', 'forks', 'created', 'ue']) {
      expect(parsed(`sort=${key}`).sort).toBe(key);
    }
  });

  it('given an unknown sort or dir, then it is rejected', () => {
    expect(parse('sort=random')).toMatchObject({ ok: false, parameter: 'sort' });
    expect(parse('dir=up')).toMatchObject({ ok: false, parameter: 'dir' });
  });

  it('given limit and offset, then they must be whole numbers within bounds', () => {
    expect(parsed(`limit=${MAX_LIMIT}&offset=20`)).toMatchObject({ limit: MAX_LIMIT, offset: 20 });
    for (const bad of ['0', `${MAX_LIMIT + 1}`, '-1', '1.5', 'ten', '', '1e2']) {
      expect(parse(`limit=${bad}`), `limit=${bad}`).toMatchObject({ ok: false, parameter: 'limit' });
    }
    for (const bad of ['-1', '2.5', 'x', '', '100001']) {
      expect(parse(`offset=${bad}`), `offset=${bad}`).toMatchObject({ ok: false, parameter: 'offset' });
    }
  });

  it('given a single-valued parameter more than once, then it is rejected', () => {
    for (const name of ['q', 'showArchived', 'sort', 'dir', 'limit', 'offset']) {
      expect(parse(`${name}=1&${name}=2`), name).toMatchObject({ ok: false, parameter: name });
    }
  });

  it('given oversized input, then it is rejected', () => {
    expect(parse(`q=${'a'.repeat(201)}`)).toMatchObject({ ok: false, parameter: 'q' });
    expect(parse(`category=${'a'.repeat(101)}`)).toMatchObject({ ok: false, parameter: 'category' });
    expect(parse(`ue=${Array.from({ length: 51 }, (_, i) => i).join(',')}`)).toMatchObject({ ok: false, parameter: 'ue' });
  });

  it('given unknown parameters, then they are ignored', () => {
    expect(parsed('utm_source=x&gen=4&page=2')).toEqual(parsed(''));
  });
});

describe('canonicalCatalogSearch', () => {
  it('given the same query written differently, then the canonical form is identical', () => {
    const a = parsed('ue=5.7,UE5&category=b,a&q=Voxel&utm=1');
    const b = parsed('q=voxel&category=a&category=b&ue=UE5&ue=5.7&ue=5.7&sort=popular&dir=desc&limit=' + DEFAULT_LIMIT);
    expect(canonicalCatalogSearch(a)).toBe(canonicalCatalogSearch(b));
  });

  it('given queries that differ in any parameter, then their canonical forms differ', () => {
    const forms = [
      '', 'q=a', 'categoryGroup=a', 'category=a', 'ue=a', 'license=a', 'moduleType=editor',
      'showArchived=1', 'sort=stars', 'sort=name&dir=desc', 'limit=5', 'offset=5',
    ].map((s) => canonicalCatalogSearch(parsed(s)));
    expect(new Set(forms).size).toBe(forms.length);
  });

  it('given a value containing a comma-free special character, then it is encoded so it cannot change the meaning', () => {
    expect(canonicalCatalogSearch(parsed('q=a%26sort%3Dname'))).toContain('q=a%26sort%3Dname');
  });
});
