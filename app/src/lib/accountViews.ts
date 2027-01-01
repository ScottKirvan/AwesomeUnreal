export const ACCOUNT_VIEWS = [
  'public',
  'edit',
  'resources',
  'stacks',
  'reviews',
  'bookmarks',
  'watchlist',
  'activity',
  'settings',
] as const;

export type AccountView = (typeof ACCOUNT_VIEWS)[number];

export function isAccountView(value: string | null): value is AccountView {
  return (ACCOUNT_VIEWS as readonly string[]).includes(value ?? '');
}

/** The view a signed-in member's `?view=` opens once the account shell is ready. */
export function initialAccountView(search: string): AccountView {
  const requested = new URLSearchParams(search).get('view');
  return isAccountView(requested) ? requested : 'public';
}

/** The address (path, query and hash) that records `view`, with the public view as no `view` parameter. */
export function accountViewAddress(href: string, view: AccountView): string {
  const url = new URL(href);
  if (view === 'public') {
    url.searchParams.delete('view');
  } else {
    url.searchParams.set('view', view);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export type SetAccountView = (view: AccountView, updateUrl?: boolean) => void;

function showAccountView(root: ParentNode, view: AccountView): void {
  root.querySelectorAll<HTMLButtonElement>('.account-nav-item[data-view]').forEach((btn) => {
    const active = btn.getAttribute('data-view') === view;
    btn.classList.toggle('is-active', active);
    if (active) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  root.querySelectorAll<HTMLElement>('.account-view').forEach((panel) => {
    panel.hidden = panel.getAttribute('data-account-view') !== view;
  });
}

/**
 * Wires the account menu (`.account-nav-item[data-view]`) and in-view jump buttons
 * (`[data-jump-view]`) under `root` to switch `.account-view` panels, and returns the switch.
 */
export function initAccountViewSwitcher(root: ParentNode): SetAccountView {
  const setAccountView: SetAccountView = (view, updateUrl = true) => {
    showAccountView(root, view);
    if (updateUrl) {
      window.history.replaceState(null, '', accountViewAddress(window.location.href, view));
    }
  };

  root.querySelectorAll<HTMLButtonElement>('.account-nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setAccountView((btn.getAttribute('data-view') as AccountView | null) ?? 'public');
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-jump-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setAccountView((btn.getAttribute('data-jump-view') as AccountView | null) ?? 'public');
    });
  });

  return setAccountView;
}
