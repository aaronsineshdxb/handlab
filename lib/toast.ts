/**
 * Element-scoped DOM toast helper.
 *
 * Timers are stored in a WeakMap keyed by the toast element so engines
 * (1400 ms) and React UI callbacks (2600 ms) writing to the same `#toast`
 * node share a single active fade-out timer and never hide a newer toast
 * early.
 */
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function showToast(
  el: HTMLElement | null | undefined,
  msg: string,
  ms = 1400,
): void {
  if (!el) return;
  const prev = timers.get(el);
  if (prev !== undefined) clearTimeout(prev);
  el.textContent = msg;
  el.style.opacity = "1";
  const id = setTimeout(() => {
    if (timers.get(el) === id) timers.delete(el);
    el.style.opacity = "0";
  }, ms);
  timers.set(el, id);
}

export function clearToast(el: HTMLElement | null | undefined): void {
  if (!el) return;
  const prev = timers.get(el);
  if (prev !== undefined) {
    clearTimeout(prev);
    timers.delete(el);
  }
}
