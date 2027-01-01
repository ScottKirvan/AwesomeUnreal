import { describe, expect, it } from 'vitest';
import {
  activeFilterChips,
  activeFilterCount,
  badgeFilterInputName,
  catalogAddress,
  catalogCardMatches,
  catalogCountText,
  catalogSearchParams,
  catalogSortableItem,
  catalogViewTitle,
  DEFAULT_CATALOG_SORT,
  hasCatalogParams,
  maintainerMatches,
  newsMatches,
  parseActiveWithin,
  parseCatalogAddress,
  railViewForGroups,
  resourcesHeadingText,
  reversedSort,
  RESOURCE_GROUPS,
  showsEmptyMessage,
  sortCatalogItems,
  sortDirControl,
  sortForChoice,
  type CatalogFilters,
} from '../src/lib/homeCatalogFilters.js';

const DAY = 86_400_000;
const NOW = Date.parse('2027-02-10T00:00:00Z');

function filters(overrides: Partial<CatalogFilters> = {}): CatalogFilters {
  return {
    groups: new Set(),
    categories: new Set(),
    ues: new Set(),
    modules: new Set(),
    licenses: new Set(),
    activeWithin: '',
    showArchived: false,
    ...overrides,
  };
}

const orbit = {
  name: 'orbitcamerakit',
  desc: 'an orbit camera',
  owner: 'fixture-cams',
  author: 'fixture-cams',
  contributors: 'fixturecontributor',
  topics: 'camera,orbit',
  category: 'camera',
  categoryName: 'camera',
  categoryGroup: 'plugins',
  categoryGroupName: 'plugins',
  ue: '5.4,5.5',
  module: 'both',
  license: 'Apache-2.0',
  archived: '0',
};

describe('parseActiveWithin', () => {
  it('keeps the three activity windows and turns anything else into none', () => {
    expect(parseActiveWithin('3mo')).toBe('3mo');
    expect(parseActiveWithin('6mo')).toBe('6mo');
    expect(parseActiveWithin('1yr')).toBe('1yr');
    expect(parseActiveWithin('2yr')).toBe('');
    expect(parseActiveWithin('')).toBe('');
    expect(parseActiveWithin(null)).toBe('');
    expect(parseActiveWithin(undefined)).toBe('');
  });
});

describe('sort choices', () => {
  it('starts on Updated, newest first', () => {
    expect(DEFAULT_CATALOG_SORT).toEqual({ key: 'updated', dir: 'desc' });
  });

  it('gives a chosen field its default direction and an unknown one the default sort', () => {
    expect(sortForChoice('stars')).toEqual({ key: 'stars', dir: 'desc' });
    expect(sortForChoice('name')).toEqual({ key: 'name', dir: 'asc' });
    expect(sortForChoice('sponsorable')).toEqual({ key: 'sponsorable', dir: 'desc' });
    expect(sortForChoice('bogus')).toEqual(DEFAULT_CATALOG_SORT);
    expect(sortForChoice('')).toEqual(DEFAULT_CATALOG_SORT);
  });

  it('reverses only the direction', () => {
    expect(reversedSort({ key: 'stars', dir: 'desc' })).toEqual({ key: 'stars', dir: 'asc' });
    expect(reversedSort({ key: 'name', dir: 'asc' })).toEqual({ key: 'name', dir: 'desc' });
  });

  it('labels the direction button with an arrow and a spoken label', () => {
    expect(sortDirControl('asc')).toEqual({ text: '↑', label: 'Sort ascending' });
    expect(sortDirControl('desc')).toEqual({ text: '↓', label: 'Sort descending' });
  });
});

describe('sortCatalogItems', () => {
  const item = (name: string, order: number, stars: number, pushedAt: number) =>
    catalogSortableItem({ name, order: String(order), stars: String(stars), pushed: String(pushedAt) });

  it('orders by the field and direction, keeping catalog order on ties, without changing the input', () => {
    const items = [item('a', 0, 5, 30), item('b', 1, 9, 10), item('c', 2, 5, 20)];
    expect(sortCatalogItems(items, { key: 'stars', dir: 'desc' }).map((i) => i.name)).toEqual(['b', 'a', 'c']);
    expect(sortCatalogItems(items, { key: 'stars', dir: 'asc' }).map((i) => i.name)).toEqual(['a', 'c', 'b']);
    expect(sortCatalogItems(items, { key: 'updated', dir: 'desc' }).map((i) => i.name)).toEqual(['a', 'c', 'b']);
    expect(items.map((i) => i.name)).toEqual(['a', 'b', 'c']);
  });
});

describe('catalogSortableItem', () => {
  it('reads the sort fields from a card, with missing numbers as zero', () => {
    expect(
      catalogSortableItem({
        order: '3',
        stars: '40',
        starsYear: '12',
        forks: '2',
        pushed: '1000',
        created: '500',
        ueList: '5.4,5.5',
        name: 'orbit',
        author: 'cams',
        sponsorable: '1',
        archived: '1',
        popularityMultiplier: '0.5',
      }),
    ).toEqual({
      order: 3,
      stars: 40,
      starsLastYear: 12,
      forks: 2,
      pushedAt: 1000,
      createdAt: 500,
      ueScore: 505.5,
      name: 'orbit',
      author: 'cams',
      sponsorable: 1,
      isArchived: true,
      popularityMultiplier: 0.5,
    });
    expect(catalogSortableItem({ starsYear: '', popularityMultiplier: '' })).toEqual({
      order: 0,
      stars: 0,
      starsLastYear: undefined,
      forks: 0,
      pushedAt: 0,
      createdAt: 0,
      ueScore: -1,
      name: '',
      author: '',
      sponsorable: 0,
      isArchived: false,
      popularityMultiplier: undefined,
    });
  });
});

describe('catalogCardMatches', () => {
  const recent = NOW - 60 * DAY;

  it('shows every unarchived card when nothing is chosen', () => {
    expect(catalogCardMatches(orbit, recent, filters(), '', NOW)).toBe(true);
    expect(catalogCardMatches({ ...orbit, archived: '1' }, recent, filters(), '', NOW)).toBe(false);
    expect(catalogCardMatches({ ...orbit, archived: '1' }, recent, filters({ showArchived: true }), '', NOW)).toBe(true);
  });

  it('matches the search against any search field', () => {
    expect(catalogCardMatches(orbit, recent, filters(), 'orbit', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters(), 'fixturecontributor', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters(), 'linter', NOW)).toBe(false);
  });

  it('needs one chosen value of each group it filters by', () => {
    expect(catalogCardMatches(orbit, recent, filters({ groups: new Set(['plugins']) }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters({ groups: new Set(['tools-and-integrations']) }), '', NOW)).toBe(false);
    expect(catalogCardMatches(orbit, recent, filters({ categories: new Set(['effects', 'camera']) }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters({ categories: new Set(['effects']) }), '', NOW)).toBe(false);
    expect(catalogCardMatches(orbit, recent, filters({ ues: new Set(['5.5']) }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters({ ues: new Set(['5.3']) }), '', NOW)).toBe(false);
    expect(catalogCardMatches(orbit, recent, filters({ modules: new Set(['both']) }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters({ modules: new Set(['editor']) }), '', NOW)).toBe(false);
    expect(catalogCardMatches(orbit, recent, filters({ licenses: new Set(['Apache-2.0']) }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, recent, filters({ licenses: new Set(['MIT']) }), '', NOW)).toBe(false);
    expect(
      catalogCardMatches(orbit, recent, filters({ categories: new Set(['camera']), licenses: new Set(['MIT']) }), '', NOW),
    ).toBe(false);
  });

  it('never matches a chosen UE version for a card with no versions', () => {
    expect(catalogCardMatches({ ...orbit, ue: '' }, recent, filters({ ues: new Set(['untagged']) }), '', NOW)).toBe(false);
  });

  it('keeps cards pushed within the chosen activity window, and none never pushed', () => {
    expect(catalogCardMatches(orbit, recent, filters({ activeWithin: '3mo' }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, NOW - 120 * DAY, filters({ activeWithin: '3mo' }), '', NOW)).toBe(false);
    expect(catalogCardMatches(orbit, NOW - 120 * DAY, filters({ activeWithin: '6mo' }), '', NOW)).toBe(true);
    expect(catalogCardMatches(orbit, 0, filters({ activeWithin: '1yr' }), '', NOW)).toBe(false);
    expect(catalogCardMatches(orbit, 0, filters(), '', NOW)).toBe(true);
  });
});

describe('maintainer and news matches', () => {
  it('needs a search and matches it against any of their fields', () => {
    const maintainer = { owner: 'fixture-cams', name: 'cams', bio: 'camera tools', company: 'acme', location: 'oslo' };
    expect(maintainerMatches(maintainer, '')).toBe(false);
    expect(maintainerMatches(maintainer, 'fixture')).toBe(true);
    expect(maintainerMatches(maintainer, 'acme')).toBe(true);
    expect(maintainerMatches(maintainer, 'oslo')).toBe(true);
    expect(maintainerMatches(maintainer, 'camera')).toBe(true);
    expect(maintainerMatches({}, 'x')).toBe(false);

    const news = { title: 'unreal 5.6', summary: 'a release', source: 'epic', author: 'tim', section: 'releases' };
    expect(newsMatches(news, '')).toBe(false);
    expect(newsMatches(news, 'epic')).toBe(true);
    expect(newsMatches(news, 'tim')).toBe(true);
    expect(newsMatches(news, 'releases')).toBe(true);
    expect(newsMatches(news, 'godot')).toBe(false);
  });
});

describe('counts and headings', () => {
  it('counts resources alone unless a search also found maintainers or news', () => {
    expect(catalogCountText('', { resources: 1, maintainers: 0, news: 0 })).toBe('1 resource');
    expect(catalogCountText('', { resources: 0, maintainers: 0, news: 0 })).toBe('0 resources');
    expect(catalogCountText('', { resources: 3, maintainers: 2, news: 0 })).toBe('3 resources');
    expect(catalogCountText('x', { resources: 3, maintainers: 0, news: 0 })).toBe('3 resources');
    expect(catalogCountText('x', { resources: 3, maintainers: 2, news: 1 })).toBe('6 results');
    expect(catalogCountText('x', { resources: 0, maintainers: 1, news: 0 })).toBe('1 result');
  });

  it('heads the resources only when a search found resources beside maintainers or news', () => {
    expect(resourcesHeadingText('x', { resources: 2, maintainers: 1, news: 0 })).toBe('Plugins & Resources (2)');
    expect(resourcesHeadingText('x', { resources: 2, maintainers: 0, news: 1 })).toBe('Plugins & Resources (2)');
    expect(resourcesHeadingText('x', { resources: 2, maintainers: 0, news: 0 })).toBeNull();
    expect(resourcesHeadingText('x', { resources: 0, maintainers: 1, news: 0 })).toBeNull();
    expect(resourcesHeadingText('', { resources: 2, maintainers: 1, news: 0 })).toBeNull();
  });

  it('shows the empty message only when nothing at all matched', () => {
    expect(showsEmptyMessage({ resources: 0, maintainers: 0, news: 0 })).toBe(true);
    expect(showsEmptyMessage({ resources: 1, maintainers: 0, news: 0 })).toBe(false);
    expect(showsEmptyMessage({ resources: 0, maintainers: 1, news: 0 })).toBe(false);
    expect(showsEmptyMessage({ resources: 0, maintainers: 0, news: 1 })).toBe(false);
  });

  it('counts each chosen value, the activity window and Show archived as one filter each', () => {
    expect(activeFilterCount(filters())).toBe(0);
    expect(
      activeFilterCount(
        filters({
          groups: new Set(['a', 'b']),
          categories: new Set(['c']),
          ues: new Set(['5.5']),
          modules: new Set(['editor']),
          licenses: new Set(['MIT']),
          activeWithin: '3mo',
          showArchived: true,
        }),
      ),
    ).toBe(8);
  });
});

describe('activeFilterChips', () => {
  it('lists a chip per chosen value in a fixed order, then the activity window and archived status', () => {
    expect(
      activeFilterChips(
        filters({
          licenses: new Set(['MIT']),
          groups: new Set(['plugins']),
          categories: new Set(['camera', 'effects']),
          ues: new Set(['5.5']),
          modules: new Set(['editor']),
          activeWithin: '6mo',
          showArchived: true,
        }),
      ),
    ).toEqual([
      { label: 'Type', value: 'plugins', name: 'catalog-filter-group' },
      { label: 'Category', value: 'camera', name: 'catalog-filter-cat' },
      { label: 'Category', value: 'effects', name: 'catalog-filter-cat' },
      { label: 'UE', value: '5.5', name: 'catalog-filter-ue' },
      { label: 'Scope', value: 'editor', name: 'catalog-filter-module' },
      { label: 'License', value: 'MIT', name: 'catalog-filter-license' },
      { label: 'Active within', value: '6mo', name: 'catalog-filter-active' },
      { label: 'Status', value: 'Archived', name: 'catalog-filter-archived' },
    ]);
    expect(activeFilterChips(filters())).toEqual([]);
  });
});

describe('badgeFilterInputName', () => {
  it('names the filter input for each badge key, and none for the rest', () => {
    expect(badgeFilterInputName('categoryGroup')).toBe('catalog-filter-group');
    expect(badgeFilterInputName('category')).toBe('catalog-filter-cat');
    expect(badgeFilterInputName('ue')).toBe('catalog-filter-ue');
    expect(badgeFilterInputName('moduleType')).toBe('catalog-filter-module');
    expect(badgeFilterInputName('license')).toBe('catalog-filter-license');
    expect(badgeFilterInputName('activeWithin')).toBeUndefined();
    expect(badgeFilterInputName('toString')).toBeUndefined();
  });
});

describe('the address', () => {
  it('writes nothing for no search, no filters and the default sort', () => {
    expect(catalogSearchParams('', filters(), DEFAULT_CATALOG_SORT).toString()).toBe('');
    expect(catalogSearchParams('   ', filters(), DEFAULT_CATALOG_SORT).toString()).toBe('');
  });

  it('writes the trimmed search as typed, the filters in a fixed order and a sort other than the default', () => {
    const params = catalogSearchParams(
      '  Orbit Cam ',
      filters({
        licenses: new Set(['MIT']),
        groups: new Set(['plugins', 'tools-and-integrations']),
        categories: new Set(['camera']),
        ues: new Set(['5.5']),
        modules: new Set(['both']),
        activeWithin: '3mo',
        showArchived: true,
      }),
      { key: 'stars', dir: 'asc' },
    );
    expect([...params.entries()]).toEqual([
      ['q', 'Orbit Cam'],
      ['categoryGroup', 'plugins,tools-and-integrations'],
      ['category', 'camera'],
      ['ue', '5.5'],
      ['moduleType', 'both'],
      ['license', 'MIT'],
      ['activeWithin', '3mo'],
      ['showArchived', '1'],
      ['sort', 'stars'],
      ['dir', 'asc'],
    ]);
  });

  it('writes the default field with the other direction', () => {
    expect(catalogSearchParams('', filters(), { key: 'updated', dir: 'asc' }).toString()).toBe('sort=updated&dir=asc');
  });

  it('puts the query on the path, or leaves the path bare', () => {
    expect(catalogAddress('/', new URLSearchParams('q=a'))).toBe('/?q=a');
    expect(catalogAddress('/base/', new URLSearchParams())).toBe('/base/');
  });

  it('opens the catalog for any catalog key, and not for other keys', () => {
    for (const key of ['q', 'categoryGroup', 'category', 'ue', 'moduleType', 'license', 'activeWithin', 'showArchived', 'sort', 'dir']) {
      expect(hasCatalogParams(new URLSearchParams(`${key}=`))).toBe(true);
    }
    expect(hasCatalogParams(new URLSearchParams('utm_source=x'))).toBe(false);
    expect(hasCatalogParams(new URLSearchParams(''))).toBe(false);
  });

  it('reads the search as given, the comma lists trimmed and without blanks, and the known values', () => {
    expect(
      parseCatalogAddress(
        new URLSearchParams('q= Orbit &categoryGroup=plugins, tools-and-integrations,&category=camera&ue=5.5,5.4&moduleType=both&license=MIT&activeWithin=6mo&showArchived=1&sort=stars&dir=asc'),
      ),
    ).toEqual({
      search: ' Orbit ',
      groups: ['plugins', 'tools-and-integrations'],
      categories: ['camera'],
      ues: ['5.5', '5.4'],
      modules: ['both'],
      licenses: ['MIT'],
      activeWithin: '6mo',
      showArchived: true,
      sort: { key: 'stars', dir: 'asc' },
    });
  });

  it('reads missing values as empty, unknown ones as none, and a direction only with a known sort', () => {
    expect(parseCatalogAddress(new URLSearchParams('activeWithin=2yr&showArchived=true&sort=bogus&dir=asc'))).toEqual({
      search: '',
      groups: [],
      categories: [],
      ues: [],
      modules: [],
      licenses: [],
      activeWithin: '',
      showArchived: false,
      sort: null,
    });
    expect(parseCatalogAddress(new URLSearchParams('sort=name')).sort).toEqual({ key: 'name', dir: 'asc' });
    expect(parseCatalogAddress(new URLSearchParams('sort=stars&dir=sideways')).sort).toEqual({ key: 'stars', dir: 'desc' });
  });
});

describe('rail views', () => {
  it('opens Plugins for the plugins group alone, Resources for every resource group in any order, else the Catalog', () => {
    expect(railViewForGroups(['plugins'])).toBe('plugins');
    expect(railViewForGroups([...RESOURCE_GROUPS].reverse())).toBe('resources');
    expect(railViewForGroups(RESOURCE_GROUPS.slice(1))).toBe('catalog');
    expect(railViewForGroups([...RESOURCE_GROUPS, 'plugins'])).toBe('catalog');
    expect(railViewForGroups(['plugins', 'tools-and-integrations'])).toBe('catalog');
    expect(railViewForGroups([])).toBe('catalog');
  });

  it('lists the four resource groups', () => {
    expect(RESOURCE_GROUPS).toEqual([
      'tools-and-integrations',
      'templates-and-sample-projects',
      'assets-and-media',
      'documentation-and-learning',
    ]);
  });

  it('titles each view, and a Catalog opened with a search as Search Results', () => {
    expect(catalogViewTitle('plugins', false)).toBe('Plugins');
    expect(catalogViewTitle('resources', true)).toBe('Resources');
    expect(catalogViewTitle('catalog', true)).toBe('Search Results');
    expect(catalogViewTitle('catalog', false)).toBe('Catalog');
  });
});
