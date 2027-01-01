export const TOAST_DURATION_MS = 2800;

export type ToastElement = Pick<HTMLElement, 'textContent' | 'hidden'>;

/** Returns the notify function for a toast element: each message replaces the last and restarts the wait before hiding. */
export function createFeedToast(el: ToastElement | null, durationMs = TOAST_DURATION_MS): (message: string) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (message) => {
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      el.hidden = true;
    }, durationMs);
  };
}
