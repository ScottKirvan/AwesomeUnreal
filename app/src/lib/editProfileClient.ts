import { fetchCurrentUser, type MeResponse } from './authLoginUi.js';
import {
  buildEditProfileInitialValues,
  compressImageFile,
  fetchSavedProfile,
  getGitHubRedirectStatus,
  MAX_TECH_STACK_TAG_LENGTH,
  MAX_TECH_STACK_TAGS,
  PROFILE_LINK_PLATFORMS,
  type ProfileLink,
  type ProfileLinkPlatform,
  type SavedProfileData,
  saveProfile,
  type UePlatform,
  unlinkGitHubAccount,
  uploadProfileMedia,
} from './profilePage.js';

const MAX_PROFILE_LINKS = 8;

export interface MountEditProfileOptions {
  base: string;
  me: MeResponse;
  saved?: SavedProfileData | null;
  onSaved?: (saved: SavedProfileData) => void | Promise<void>;
  onCancel?: () => void;
  onGitHubChanged?: (updatedMe: MeResponse) => void;
}

/**
 * Hydrates and wires the shared EditProfileForm component without making any Bluesky API calls.
 */
export async function mountEditProfileForm(options: MountEditProfileOptions): Promise<void> {
  const { base, me, onSaved, onCancel, onGitHubChanged } = options;

  const editForm = document.getElementById('edit-profile-form') as HTMLFormElement | null;
  if (!editForm) return;

  const editSaveBtn = document.getElementById('edit-profile-save-btn') as HTMLButtonElement | null;
  const editCancelBtn = document.getElementById('edit-profile-cancel-btn');
  const editStatusEl = document.getElementById('edit-profile-status');
  const editLinksList = document.getElementById('edit-links-list');
  const editAddLinkBtn = document.getElementById('edit-add-link-btn') as HTMLButtonElement | null;
  const techStackChipsEl = document.getElementById('edit-tech-stack-chips');
  const techStackInput = document.getElementById('edit-tech-stack-input') as HTMLInputElement | null;
  const techStackAddBtn = document.getElementById('edit-tech-stack-add-btn') as HTMLButtonElement | null;

  const avatarFileInput = document.getElementById('edit-avatar-file') as HTMLInputElement | null;
  const avatarUrlInput = document.getElementById('edit-avatar-url') as HTMLInputElement | null;
  const avatarPreviewImg = document.getElementById('edit-avatar-preview') as HTMLImageElement | null;
  const avatarPlaceholder = document.getElementById('edit-avatar-placeholder');
  const avatarClearBtn = document.getElementById('edit-avatar-clear-btn');

  const bannerFileInput = document.getElementById('edit-banner-file') as HTMLInputElement | null;
  const bannerUrlInput = document.getElementById('edit-banner-url') as HTMLInputElement | null;
  const bannerPreviewImg = document.getElementById('edit-banner-preview') as HTMLImageElement | null;
  const bannerPlaceholder = document.getElementById('edit-banner-placeholder');
  const bannerClearBtn = document.getElementById('edit-banner-clear-btn');

  const githubUnlinkedBox = document.getElementById('github-unlinked-box');
  const githubLinkedBox = document.getElementById('github-linked-box');
  const githubLinkedHandle = document.getElementById('github-linked-handle');
  const githubUnlinkBtn = document.getElementById('github-unlink-btn') as HTMLButtonElement | null;

  function setEditStatus(message: string, state: 'error' | 'info' | '' = '') {
    if (!editStatusEl) return;
    if (!message) {
      editStatusEl.textContent = '';
      editStatusEl.hidden = true;
      editStatusEl.removeAttribute('data-state');
      return;
    }
    editStatusEl.textContent = message;
    editStatusEl.hidden = false;
    if (state) {
      editStatusEl.setAttribute('data-state', state);
    } else {
      editStatusEl.removeAttribute('data-state');
    }
  }

  function renderGitHubLinkState(user: MeResponse) {
    const login = user.githubLink?.githubLogin?.trim();
    if (login) {
      if (githubLinkedHandle) githubLinkedHandle.textContent = `@${login}`;
      if (githubUnlinkedBox) githubUnlinkedBox.hidden = true;
      if (githubLinkedBox) githubLinkedBox.hidden = false;
    } else {
      if (githubLinkedHandle) githubLinkedHandle.textContent = '';
      if (githubUnlinkedBox) githubUnlinkedBox.hidden = false;
      if (githubLinkedBox) githubLinkedBox.hidden = true;
    }
  }

  function updateMediaPreview(
    url: string,
    previewImg: HTMLImageElement | null,
    placeholder: HTMLElement | null,
  ) {
    const trimmed = url.trim();
    const valid = /^https?:\/\//i.test(trimmed);
    if (previewImg) {
      if (valid) {
        previewImg.src = trimmed;
        previewImg.hidden = false;
      } else {
        previewImg.removeAttribute('src');
        previewImg.hidden = true;
      }
    }
    if (placeholder) {
      placeholder.hidden = valid;
    }
  }

  let techStackTags: string[] = [];

  function renderTechStackChips() {
    if (!techStackChipsEl) return;
    techStackChipsEl.replaceChildren();
    techStackChipsEl.hidden = techStackTags.length === 0;
    for (const tag of techStackTags) {
      const chip = document.createElement('span');
      chip.className = 'tech-stack-chip';
      const text = document.createElement('span');
      text.textContent = tag;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'tech-stack-chip-remove';
      removeBtn.setAttribute('aria-label', `Remove ${tag}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        techStackTags = techStackTags.filter((t) => t !== tag);
        renderTechStackChips();
      });
      chip.append(text, removeBtn);
      techStackChipsEl.appendChild(chip);
    }
    if (techStackAddBtn) {
      techStackAddBtn.disabled = techStackTags.length >= MAX_TECH_STACK_TAGS;
    }
  }

  function addTechStackFromInput() {
    if (!techStackInput) return;
    const raw = techStackInput.value;
    if (!raw.trim()) {
      techStackInput.value = '';
      return;
    }
    const parts = raw
      .split(',')
      .map((s) => s.trim().slice(0, MAX_TECH_STACK_TAG_LENGTH))
      .filter(Boolean);
    let changed = false;
    for (const part of parts) {
      if (techStackTags.length >= MAX_TECH_STACK_TAGS) break;
      if (!techStackTags.includes(part)) {
        techStackTags.push(part);
        changed = true;
      }
    }
    techStackInput.value = '';
    if (changed) {
      renderTechStackChips();
    }
  }

  function updateAddLinkButtonState() {
    if (!editAddLinkBtn || !editLinksList) return;
    editAddLinkBtn.disabled = editLinksList.childElementCount >= MAX_PROFILE_LINKS;
  }

  function appendLinkRow(link?: Partial<ProfileLink>) {
    if (!editLinksList || editLinksList.childElementCount >= MAX_PROFILE_LINKS) return;

    const row = document.createElement('div');
    row.className = 'edit-link-row';

    const platformSelect = document.createElement('select');
    platformSelect.className = 'edit-link-platform';
    platformSelect.setAttribute('aria-label', 'Link platform');
    for (const platform of PROFILE_LINK_PLATFORMS) {
      const opt = document.createElement('option');
      opt.value = platform;
      opt.textContent = platform;
      if (link?.platform === platform) opt.selected = true;
      platformSelect.appendChild(opt);
    }
    if (!link?.platform) platformSelect.value = 'website';

    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'edit-link-label';
    labelInput.placeholder = 'Label (optional)';
    labelInput.maxLength = 64;
    labelInput.value = link?.label ?? '';
    labelInput.setAttribute('aria-label', 'Link label');

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'edit-link-url';
    urlInput.placeholder = 'https://...';
    urlInput.maxLength = 512;
    urlInput.required = true;
    urlInput.value = link?.url ?? '';
    urlInput.setAttribute('aria-label', 'Link URL');

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'edit-link-remove';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => {
      row.remove();
      updateAddLinkButtonState();
    });

    row.append(platformSelect, labelInput, urlInput, removeBtn);
    editLinksList.appendChild(row);
    updateAddLinkButtonState();
  }

  function wireMediaControls(cfg: {
    kind: 'avatar' | 'banner';
    maxDim: number;
    fileInput: HTMLInputElement | null;
    urlInput: HTMLInputElement | null;
    previewImg: HTMLImageElement | null;
    placeholder: HTMLElement | null;
    clearBtn: HTMLElement | null;
  }) {
    const { kind, maxDim, fileInput, urlInput, previewImg, placeholder, clearBtn } = cfg;

    urlInput?.addEventListener('input', () => {
      updateMediaPreview(urlInput.value, previewImg, placeholder);
    });

    clearBtn?.addEventListener('click', () => {
      if (urlInput) urlInput.value = '';
      if (fileInput) fileInput.value = '';
      updateMediaPreview('', previewImg, placeholder);
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;

      const label = kind === 'avatar' ? 'avatar' : 'banner';
      if (editSaveBtn) editSaveBtn.disabled = true;
      setEditStatus(`Uploading ${label}…`, 'info');

      try {
        const compressed = await compressImageFile(file, maxDim);
        const result = await uploadProfileMedia(base, kind, compressed);
        if (!result.ok) {
          setEditStatus(result.error, 'error');
          return;
        }
        if (urlInput) urlInput.value = result.url;
        updateMediaPreview(result.url, previewImg, placeholder);
        setEditStatus(
          `${kind === 'avatar' ? 'Avatar' : 'Banner'} uploaded. Save profile to apply.`,
          'info',
        );
      } finally {
        if (editSaveBtn) editSaveBtn.disabled = false;
      }
    });
  }

  if (onCancel && editCancelBtn) {
    editCancelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      onCancel();
    });
  }

  if (!editForm.dataset.wired) {
    editForm.dataset.wired = 'true';

    wireMediaControls({
      kind: 'avatar',
      maxDim: 512,
      fileInput: avatarFileInput,
      urlInput: avatarUrlInput,
      previewImg: avatarPreviewImg,
      placeholder: avatarPlaceholder,
      clearBtn: avatarClearBtn,
    });

    wireMediaControls({
      kind: 'banner',
      maxDim: 1600,
      fileInput: bannerFileInput,
      urlInput: bannerUrlInput,
      previewImg: bannerPreviewImg,
      placeholder: bannerPlaceholder,
      clearBtn: bannerClearBtn,
    });

    editAddLinkBtn?.addEventListener('click', () => {
      appendLinkRow();
    });

    techStackAddBtn?.addEventListener('click', () => {
      addTechStackFromInput();
      techStackInput?.focus();
    });

    techStackInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        addTechStackFromInput();
      }
    });

    githubUnlinkBtn?.addEventListener('click', async () => {
      githubUnlinkBtn.disabled = true;
      setEditStatus('Unlinking GitHub account…', 'info');
      try {
        const result = await unlinkGitHubAccount(base);
        if (!result.ok) {
          setEditStatus(result.error, 'error');
          return;
        }
        const updated = await fetchCurrentUser(base);
        renderGitHubLinkState(updated);
        onGitHubChanged?.(updated);
        setEditStatus('GitHub account unlinked.', 'info');
      } finally {
        githubUnlinkBtn.disabled = false;
      }
    });

    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const sourceSelect = document.getElementById('edit-profile-source') as HTMLSelectElement | null;
      const nameInput = document.getElementById('edit-display-name') as HTMLInputElement | null;
      const bioInput = document.getElementById('edit-bio') as HTMLTextAreaElement | null;
      const websiteInput = document.getElementById('edit-website-url') as HTMLInputElement | null;

      const profileSource = sourceSelect?.value === 'bsky' ? 'bsky' : 'custom';
      const displayName = nameInput?.value.trim() ?? '';
      const bio = bioInput?.value.trim() ?? '';
      const websiteUrl = websiteInput?.value.trim() ?? '';
      const avatarUrl = avatarUrlInput?.value.trim() ?? '';
      const bannerUrl = bannerUrlInput?.value.trim() ?? '';

      const ueVersions = Array.from(
        document.querySelectorAll<HTMLInputElement>(
          '#edit-ue-versions-group input[name="ueVersions"]:checked',
        ),
      ).map((cb) => cb.value);

      const platforms = Array.from(
        document.querySelectorAll<HTMLInputElement>(
          '#edit-platforms-group input[name="platforms"]:checked',
        ),
      ).map((cb) => cb.value as UePlatform);

      const links: ProfileLink[] = [];
      if (editLinksList) {
        const rows = Array.from(editLinksList.querySelectorAll('.edit-link-row'));
        for (const row of rows) {
          const platformEl = row.querySelector('.edit-link-platform') as HTMLSelectElement | null;
          const labelEl = row.querySelector('.edit-link-label') as HTMLInputElement | null;
          const urlEl = row.querySelector('.edit-link-url') as HTMLInputElement | null;
          const url = urlEl?.value.trim() ?? '';
          if (!url) continue;
          const label = labelEl?.value.trim() ?? '';
          const platform = platformEl?.value as ProfileLinkPlatform | undefined;
          links.push({
            ...(platform ? { platform } : {}),
            ...(label ? { label } : {}),
            url,
          });
        }
      }

      addTechStackFromInput();

      const payload: SavedProfileData = {
        profileSource,
        ...(displayName ? { displayName } : {}),
        ...(bio ? { bio } : {}),
        ...(websiteUrl ? { websiteUrl } : {}),
        ...(ueVersions.length > 0 ? { ueVersions, ueVersion: ueVersions[0] } : {}),
        ...(platforms.length > 0 ? { platforms } : {}),
        ...(techStackTags.length > 0 ? { techStack: [...techStackTags] } : {}),
        ...(links.length > 0 ? { links } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(bannerUrl ? { bannerUrl } : {}),
      };

      if (editSaveBtn) editSaveBtn.disabled = true;
      setEditStatus('Saving profile…', 'info');

      try {
        const result = await saveProfile(base, payload);
        if (!result.ok) {
          setEditStatus(result.error, 'error');
          return;
        }
        try {
          if (avatarUrl) {
            localStorage.setItem('awesomeue_avatar_url', avatarUrl);
          } else {
            localStorage.removeItem('awesomeue_avatar_url');
          }
        } catch {
          // Ignore storage errors
        }
        if (onSaved) {
          setEditStatus('Profile saved.', 'info');
          await onSaved(payload);
        } else {
          setEditStatus('Profile saved. Redirecting…', 'info');
          window.location.assign(`${base}/profile/`);
        }
      } finally {
        if (editSaveBtn) editSaveBtn.disabled = false;
      }
    });
  }

  renderGitHubLinkState(me);

  const redirectStatus = getGitHubRedirectStatus(window.location.search);
  if (redirectStatus) {
    setEditStatus(redirectStatus.message, redirectStatus.state);
  }

  const saved = options.saved !== undefined ? options.saved : await fetchSavedProfile(base);
  const initial = buildEditProfileInitialValues(me, saved, null);

  const sourceSelect = document.getElementById('edit-profile-source') as HTMLSelectElement | null;
  const nameInput = document.getElementById('edit-display-name') as HTMLInputElement | null;
  const bioInput = document.getElementById('edit-bio') as HTMLTextAreaElement | null;
  const websiteInput = document.getElementById('edit-website-url') as HTMLInputElement | null;

  if (sourceSelect) sourceSelect.value = initial.profileSource;
  if (nameInput) nameInput.value = initial.displayName;
  if (bioInput) bioInput.value = initial.bio;
  if (websiteInput) websiteInput.value = initial.websiteUrl;
  if (avatarUrlInput) avatarUrlInput.value = initial.avatarUrl;
  if (bannerUrlInput) bannerUrlInput.value = initial.bannerUrl;
  updateMediaPreview(initial.avatarUrl, avatarPreviewImg, avatarPlaceholder);
  updateMediaPreview(initial.bannerUrl, bannerPreviewImg, bannerPlaceholder);

  const ueCheckboxes = document.querySelectorAll<HTMLInputElement>(
    '#edit-ue-versions-group input[name="ueVersions"]',
  );
  const activeUe = new Set(initial.ueVersions);
  ueCheckboxes.forEach((cb) => {
    cb.checked = activeUe.has(cb.value);
  });

  const platformCheckboxes = document.querySelectorAll<HTMLInputElement>(
    '#edit-platforms-group input[name="platforms"]',
  );
  const activePlatforms = new Set(initial.platforms);
  platformCheckboxes.forEach((cb) => {
    cb.checked = activePlatforms.has(cb.value as UePlatform);
  });

  if (editLinksList) {
    editLinksList.replaceChildren();
    for (const link of initial.links) {
      appendLinkRow(link);
    }
    updateAddLinkButtonState();
  }

  techStackTags = [...initial.techStack];
  renderTechStackChips();
}
