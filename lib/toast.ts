/**
 * Element-scoped DOM toast helper.
 *
 * Timers are stored in a WeakMap keyed by the toast element so engines
 * (1400 ms) and React UI callbacks (2600 ms) writing to the same `#toast`
 * node share a single active fade-out timer and never hide a newer toast
 * early.
 */
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export interface ToastAction {
  label: string;
  onAction: () => void;
}

export function showToast(
  el: HTMLElement | null | undefined,
  msg: string,
  ms = 1400,
  action?: ToastAction,
): void {
  if (!el) return;
  const prev = timers.get(el);
  if (prev !== undefined) clearTimeout(prev);

  if (action) {
    el.textContent = "";
    const span = document.createElement("span");
    span.className = "toast__msg";
    span.textContent = msg;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast__action";
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      action.onAction();
    });
    el.append(span, btn);
    el.classList.add("toast--action");
  } else {
    el.classList.remove("toast--action");
    el.textContent = msg;
  }

  el.style.opacity = "1";
  const id = setTimeout(() => {
    if (timers.get(el) === id) timers.delete(el);
    el.style.opacity = "0";
    if (action) {
      el.classList.remove("toast--action");
      el.textContent = msg;
    }
  }, ms);
  timers.set(el, id);
}

export const UNDO_TOAST_MS = 5000;

export function showToastWithUndo(
  el: HTMLElement | null | undefined,
  msg: string,
  onUndo: () => void,
): void {
  if (el)
    showToast(el, msg, UNDO_TOAST_MS, { label: "Undo", onAction: onUndo });
}

export function clearToast(el: HTMLElement | null | undefined): void {
  if (!el) return;
  const prev = timers.get(el);
  if (prev !== undefined) {
    clearTimeout(prev);
    timers.delete(el);
  }
}
