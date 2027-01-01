import { normalizeCatalogQuery } from './catalogSearch.js';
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
  FILTER_INPUT,
  hasCatalogParams,
  maintainerMatches,
  newsMatches,
  parseActiveWithin,
  parseCatalogAddress,
  railViewForGroups,
  resourcesHeadingText,
  RESOURCE_GROUPS,
  reversedSort,
  showsEmptyMessage,
  sortCatalogItems,
  sortDirControl,
  sortForChoice,
  type CatalogFilters,
  type CatalogSort,
  type RailView,
} from './homeCatalogFilters.js';
import type { SortableItem } from './sort.js';

export interface HomeCatalogPanelElements {
  rows: HTMLElement | null;
  feedTabs: HTMLElement | null;
  panel: HTMLElement | null;
  grid: HTMLElement | null;
  title: HTMLElement | null;
  count: HTMLElement | null;
  empty: HTMLElement | null;
  resourcesHeading: HTMLElement | null;
  maintainerResults: HTMLElement | null;
  maintainerHeading: HTMLElement | null;
  newsResults: HTMLElement | null;
  newsHeading: HTMLElement | null;
  activeBar: HTMLElement | null;
  activeSearchChip: HTMLElement | null;
  activeSearchText: HTMLElement | null;
  clearSearchButton: HTMLElement | null;
  filterChips: HTMLElement | null;
  inlineClearButton: HTMLElement | null;
  filtersButton: HTMLElement | null;
  filtersCount: HTMLElement | null;
  filterDialog: HTMLElement | null;
  filterCloseButton: HTMLElement | null;
  filterDoneButton: HTMLElement | null;
  clearFiltersButton: HTMLElement | null;
  sortSelect: HTMLSelectElement | null;
  sortDirButton: HTMLButtonElement | null;
  archived: HTMLInputElement | null;
  searchInput: HTMLInputElement | null;
  searchBar: HTMLElement | null;
  searchToggle: HTMLElement | null;
  /** The Home, Plugins and Resources links of the side rail and the phone's bottom bar. */
  railLinks: Iterable<HTMLAnchorElement>;
  /** The phone's bottom bar; its links carry `aria-current` as well as `is-active`. */
  bottomTabs: Element | null;
}

export interface HomeCatalogPanel {
  /** The maintainer cards the search filters; cards appended to it are filtered too. */
  maintainerCards: HTMLElement[];
  catalogCardElements: HTMLElement[];
  /** Re-runs the search and filters; `syncUrl: false` leaves the address as it is. */
  applyFilters(options?: { syncUrl?: boolean }): void;
}

interface CatalogCardItem extends SortableItem {
  el: HTMLElement;
}

/** Wires the homepage's in-page catalog panel and opens it when the address asks for it; `base` has no trailing slash. */
export function initHomeCatalogPanel({ base, elements }: { base: string; elements: HomeCatalogPanelElements }): HomeCatalogPanel {
  const {
    rows,
    feedTabs,
    panel,
    grid,
    title,
    count,
    empty,
    resourcesHeading,
    maintainerResults,
    maintainerHeading,
    newsResults,
    newsHeading,
    activeBar,
    activeSearchChip,
    activeSearchText,
    clearSearchButton,
    filterChips,
    inlineClearButton,
    filtersButton,
    filtersCount,
    filterDialog,
    filterCloseButton,
    filterDoneButton,
    clearFiltersButton,
    sortSelect,
    sortDirButton,
    archived,
    searchInput,
    searchBar,
    searchToggle,
    bottomTabs,
  } = elements;
  const railLinks = Array.from(elements.railLinks);

  const maintainerCards = maintainerResults
    ? Array.from(maintainerResults.querySelectorAll<HTMLElement>('.maintainer-card'))
    : [];
  const newsCards = newsResults ? Array.from(newsResults.querySelectorAll<HTMLElement>('.news-search-card')) : [];
  const catalogCards: CatalogCardItem[] = grid
    ? Array.from(grid.querySelectorAll<HTMLElement>('.card')).map((el) => ({ el, ...catalogSortableItem(el.dataset) }))
    : [];

  let activeRailView: RailView = 'home';
  let activeSort: CatalogSort = DEFAULT_CATALOG_SORT;

  function getCheckedValues(name: string): Set<string> {
    if (!filterDialog) return new Set();
    return new Set(
      Array.from(filterDialog.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)).map((el) => el.value),
    );
  }

  function setCheckedValues(name: string, values: Iterable<string>) {
    if (!filterDialog) return;
    const set = new Set(values);
    filterDialog.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((el) => {
      el.checked = set.has(el.value);
    });
  }

  function getActiveWithin() {
    if (!filterDialog) return '';
    const checked = filterDialog.querySelector<HTMLInputElement>(`input[name="${FILTER_INPUT.active}"]:checked`);
    return parseActiveWithin(checked?.value ?? '');
  }

  function setActiveWithin(value: string) {
    if (!filterDialog) return;
    const target = parseActiveWithin(value);
    filterDialog.querySelectorAll<HTMLInputElement>(`input[name="${FILTER_INPUT.active}"]`).forEach((el) => {
      el.checked = el.value === target;
    });
  }

  function readFilters(): CatalogFilters {
    return {
      groups: getCheckedValues(FILTER_INPUT.group),
      categories: getCheckedValues(FILTER_INPUT.category),
      ues: getCheckedValues(FILTER_INPUT.ue),
      modules: getCheckedValues(FILTER_INPUT.module),
      licenses: getCheckedValues(FILTER_INPUT.license),
      activeWithin: getActiveWithin(),
      showArchived: Boolean(archived?.checked),
    };
  }

  function updateSortDirButton() {
    if (!sortDirButton) return;
    const { text, label } = sortDirControl(activeSort.dir);
    sortDirButton.textContent = text;
    sortDirButton.setAttribute('aria-label', label);
  }

  function setSort(sort: CatalogSort) {
    activeSort = sort;
    updateSortDirButton();
  }

  function clearAllCatalogFilters(keepSort = false) {
    if (filterDialog) {
      filterDialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((el) => {
        el.checked = false;
      });
      setActiveWithin('');
    }
    if (!keepSort) {
      activeSort = DEFAULT_CATALOG_SORT;
      if (sortSelect) sortSelect.value = activeSort.key;
      updateSortDirButton();
    }
  }

  function setRailActive(view: RailView) {
    for (const link of railLinks) {
      const active = link.getAttribute('data-rail-view') === view;
      link.classList.toggle('is-active', active);
      if (bottomTabs?.contains(link)) {
        if (active) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    }
  }

  function setRailView(view: RailView) {
    activeRailView = view;
    setRailActive(view);
  }

  function showHomeView(syncUrl = true) {
    setRailView('home');
    if (rows) rows.hidden = false;
    if (feedTabs) feedTabs.hidden = false;
    if (panel) panel.hidden = true;
    if (syncUrl && window.location.search) {
      window.history.replaceState(null, '', `${base}/`);
    }
  }

  function showCatalogPanel(panelTitle: string) {
    if (rows) rows.hidden = true;
    if (feedTabs) feedTabs.hidden = true;
    if (panel) panel.hidden = false;
    if (title) title.textContent = panelTitle;
  }

  function sortCatalogCards() {
    if (!grid || catalogCards.length === 0) return;
    const frag = document.createDocumentFragment();
    for (const item of sortCatalogItems(catalogCards, activeSort)) {
      frag.appendChild(item.el);
    }
    grid.appendChild(frag);
  }

  function hasAnyActiveFilterCheckbox(): boolean {
    if (!filterDialog) return false;
    return Boolean(filterDialog.querySelector('input[type="checkbox"]:checked')) || getActiveWithin() !== '';
  }

  function currentQuery(): string {
    return normalizeCatalogQuery(searchInput?.value ?? '');
  }

  function clearChipFilter(name: string, value: string) {
    if (name === FILTER_INPUT.archived) {
      if (archived) archived.checked = false;
    } else if (name === FILTER_INPUT.active) {
      setActiveWithin('');
    } else if (filterDialog) {
      const input = filterDialog.querySelector<HTMLInputElement>(`input[name="${name}"][value="${CSS.escape(value)}"]`);
      if (input) input.checked = false;
    }
    if (activeRailView === 'catalog' && !currentQuery() && !hasAnyActiveFilterCheckbox()) {
      showHomeView();
    } else {
      applyFilters();
    }
  }

  function renderChips(filters: CatalogFilters, q: string) {
    if (!filterChips) return;
    const chips = activeFilterChips(filters);
    filterChips.replaceChildren();
    filterChips.hidden = chips.length === 0;
    for (const chip of chips) {
      const wrap = document.createElement('span');
      wrap.className = 'active-search-chip';
      const txt = document.createElement('span');
      txt.textContent = `${chip.label}: ${chip.value}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-clear';
      btn.setAttribute('aria-label', `Remove ${chip.label} ${chip.value}`);
      btn.textContent = '✕';
      btn.addEventListener('click', () => clearChipFilter(chip.name, chip.value));
      wrap.append(txt, btn);
      filterChips.appendChild(wrap);
    }

    const hasAnyBarContent = Boolean(q) || chips.length > 0;
    if (activeBar) activeBar.hidden = !hasAnyBarContent;
    if (inlineClearButton) inlineClearButton.hidden = !hasAnyBarContent;
  }

  function applyFilters(options: { syncUrl?: boolean } = {}) {
    const q = currentQuery();
    const filters = readFilters();

    const filterCount = activeFilterCount(filters);
    if (filtersCount) {
      filtersCount.textContent = String(filterCount);
      filtersCount.hidden = filterCount === 0;
    }

    if (options.syncUrl !== false) {
      const params = catalogSearchParams(searchInput?.value ?? '', filters, activeSort);
      window.history.replaceState(null, '', catalogAddress(window.location.pathname, params));
    }

    sortCatalogCards();

    let resources = 0;
    for (const item of catalogCards) {
      const show = catalogCardMatches(item.el.dataset, item.pushedAt, filters, q);
      item.el.hidden = !show;
      if (show) resources += 1;
    }

    let maintainers = 0;
    for (const card of maintainerCards) {
      const show = maintainerMatches(card.dataset, q);
      card.hidden = !show;
      if (show) maintainers += 1;
    }
    if (maintainerResults) maintainerResults.hidden = maintainers === 0;
    if (maintainerHeading) maintainerHeading.textContent = `Maintainers & Members (${maintainers})`;

    let news = 0;
    for (const card of newsCards) {
      const show = newsMatches(card.dataset, q);
      card.hidden = !show;
      if (show) news += 1;
    }
    if (newsResults) newsResults.hidden = news === 0;
    if (newsHeading) newsHeading.textContent = `News (${news})`;

    const counts = { resources, maintainers, news };
    if (resourcesHeading) {
      const heading = resourcesHeadingText(q, counts);
      resourcesHeading.hidden = heading === null;
      if (heading !== null) resourcesHeading.textContent = heading;
    }
    if (count) count.textContent = catalogCountText(q, counts);
    if (empty) empty.hidden = !showsEmptyMessage(counts);

    if (activeSearchChip && activeSearchText) {
      if (q) {
        activeSearchText.textContent = searchInput?.value.trim() ?? q;
        activeSearchChip.hidden = false;
      } else {
        activeSearchChip.hidden = true;
      }
    }

    renderChips(filters, q);
  }

  function activateRailCatalog(view: 'plugins' | 'resources') {
    setRailView(view);
    clearAllCatalogFilters(true);
    setCheckedValues(FILTER_INPUT.group, view === 'plugins' ? ['plugins'] : RESOURCE_GROUPS);
    showCatalogPanel(catalogViewTitle(view, false));
    applyFilters();
  }

  function openSearchBar() {
    if (searchBar) searchBar.hidden = false;
    searchToggle?.setAttribute('aria-expanded', 'true');
  }

  for (const link of railLinks) {
    link.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const view = link.getAttribute('data-rail-view');
      if (view === 'home') {
        e.preventDefault();
        if (searchInput) searchInput.value = '';
        clearAllCatalogFilters();
        showHomeView();
      } else if (view === 'plugins' || view === 'resources') {
        e.preventDefault();
        activateRailCatalog(view);
      }
    });
  }

  if (filtersButton && filterDialog instanceof HTMLDialogElement) {
    filtersButton.addEventListener('click', () => {
      filterDialog.showModal();
      filtersButton.setAttribute('aria-expanded', 'true');
    });
    filterCloseButton?.addEventListener('click', () => filterDialog.close());
    filterDoneButton?.addEventListener('click', () => filterDialog.close());
    filterDialog.addEventListener('click', (e) => {
      if (e.target === filterDialog) filterDialog.close();
    });
    filterDialog.addEventListener('close', () => {
      filtersButton.setAttribute('aria-expanded', 'false');
    });

    filterDialog
      .querySelectorAll<HTMLInputElement>(`input[type="checkbox"], input[name="${FILTER_INPUT.active}"]`)
      .forEach((input) => {
        input.addEventListener('change', () => {
          applyFilters();
        });
      });
  }

  if (sortSelect) {
    sortSelect.value = activeSort.key;
    sortSelect.addEventListener('change', () => {
      setSort(sortForChoice(sortSelect.value));
      applyFilters();
    });
  }

  if (sortDirButton) {
    updateSortDirButton();
    sortDirButton.addEventListener('click', () => {
      setSort(reversedSort(activeSort));
      applyFilters();
    });
  }

  clearFiltersButton?.addEventListener('click', () => {
    clearAllCatalogFilters();
    if (activeRailView === 'plugins' || activeRailView === 'resources') {
      setRailView('catalog');
      if (title) title.textContent = catalogViewTitle('catalog', false);
    }
    applyFilters();
  });

  clearSearchButton?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    if (activeRailView === 'catalog' && !hasAnyActiveFilterCheckbox()) {
      showHomeView();
    } else {
      applyFilters();
    }
  });

  inlineClearButton?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    clearAllCatalogFilters();
    if (activeRailView === 'plugins' || activeRailView === 'resources') {
      activateRailCatalog(activeRailView);
    } else {
      showHomeView();
    }
  });

  searchInput?.addEventListener('input', () => {
    if (currentQuery()) {
      if (activeRailView === 'home') {
        setRailView('catalog');
        showCatalogPanel(catalogViewTitle('catalog', true));
      }
      applyFilters();
    } else if (activeRailView === 'catalog' && !hasAnyActiveFilterCheckbox()) {
      showHomeView();
    } else if (activeRailView !== 'home') {
      applyFilters();
    }
  });

  grid?.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e instanceof MouseEvent && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) {
      return;
    }

    const avatarLink = e.target.closest<HTMLAnchorElement>('.card-avatar-hang');
    if (avatarLink) {
      const owner = avatarLink.getAttribute('data-filter-owner');
      if (owner && searchInput) {
        e.preventDefault();
        searchInput.value = owner;
        openSearchBar();
        applyFilters();
      }
      return;
    }

    const badgeLink = e.target.closest<HTMLAnchorElement>('.badge-link[data-filter-key]');
    if (badgeLink) {
      const key = badgeLink.getAttribute('data-filter-key');
      const val = badgeLink.getAttribute('data-filter-val');
      if (!key || !val) return;
      e.preventDefault();
      if (key === 'activeWithin') {
        setActiveWithin(val);
        applyFilters();
        return;
      }
      const inputName = badgeFilterInputName(key);
      if (inputName && filterDialog) {
        const input = filterDialog.querySelector<HTMLInputElement>(`input[name="${inputName}"][value="${CSS.escape(val)}"]`);
        if (input) {
          input.checked = true;
          applyFilters();
        }
      }
    }
  });

  const initParams = new URLSearchParams(window.location.search);
  if (hasCatalogParams(initParams)) {
    const address = parseCatalogAddress(initParams);
    if (address.search && searchInput) {
      searchInput.value = address.search;
      openSearchBar();
    }

    setCheckedValues(FILTER_INPUT.group, address.groups);
    setCheckedValues(FILTER_INPUT.category, address.categories);
    setCheckedValues(FILTER_INPUT.ue, address.ues);
    setCheckedValues(FILTER_INPUT.module, address.modules);
    setCheckedValues(FILTER_INPUT.license, address.licenses);
    setActiveWithin(address.activeWithin);
    if (archived) archived.checked = address.showArchived;

    if (address.sort) {
      activeSort = address.sort;
      if (sortSelect) sortSelect.value = activeSort.key;
      updateSortDirButton();
    }

    const view = railViewForGroups(address.groups);
    setRailView(view);
    showCatalogPanel(catalogViewTitle(view, Boolean(address.search)));

    applyFilters({ syncUrl: false });
  }

  return {
    maintainerCards,
    catalogCardElements: catalogCards.map((item) => item.el),
    applyFilters,
  };
}
