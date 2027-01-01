export type StatusKind = 'info' | 'error' | 'success';

export function showStatus(element: HTMLElement, text: string, kind: StatusKind) {
  element.textContent = text;
  element.dataset.kind = kind;
}
