/**
 * Element-scoped DOM toast helper.
 *
 * State is stored in a WeakMap keyed by the toast element so engines
 * (1400 ms) and React UI callbacks (2600 ms) writing to the same `#toast`
 * node share a single active fade-out timer and never hide a newer toast
 * early.
 *
 * Interactive action toasts stay until dismissed via their action button,
 * Dismiss button, Escape, or a superseding toast, or until their optional
 * timeout runs out (paused while hovered or focused). Spoken announcements are routed exclusively through the optional
 * `announce` callback (backed by `LiveAnnouncerProvider`) on entry and never
 * re-fired on exit.
 */

export type ToastPoliteness = "polite" | "assertive";

export type ToastAnnounce = (
  message: string,
  politeness?: ToastPoliteness,
) => void;

export interface ToastAction {
  label: string;
  onAction: () => void;
}

export interface ToastOptions {
  announce?: ToastAnnounce;
}

interface ToastState {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number | null;
  timerStartedAt: number | null;
  pausedByHover: boolean;
  pausedByFocus: boolean;
  isAction: boolean;
  returnFocusEl: HTMLElement | null;
  cleanupListeners: (() => void) | null;
}

const states = new WeakMap<HTMLElement, ToastState>();

const DISMISS_ICON_SVG =
  '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false"><path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

function isRestorableTrigger(
  candidate: HTMLElement | null,
  toastEl: HTMLElement,
): candidate is HTMLElement {
  if (!candidate || !candidate.isConnected) return false;
  if (candidate === document.body || candidate === document.documentElement) {
    return false;
  }
  if (toastEl.contains(candidate)) return false;
  if (
    "disabled" in candidate &&
    Boolean((candidate as HTMLButtonElement).disabled)
  ) {
    return false;
  }
  if (candidate.getAttribute("aria-disabled") === "true") return false;
  if (
    candidate.hidden ||
    candidate.closest("[hidden], [inert], [aria-hidden='true']") !== null
  ) {
    return false;
  }
  return true;
}

function captureReturnFocus(
  toastEl: HTMLElement,
  prevState?: ToastState,
): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const active = document.activeElement;
  if (active instanceof HTMLElement && toastEl.contains(active)) {
    return prevState?.returnFocusEl ?? null;
  }
  if (active instanceof HTMLElement && isRestorableTrigger(active, toastEl)) {
    return active;
  }
  return null;
}

function restoreFocusIfInside(
  toastEl: HTMLElement,
  saved: HTMLElement | null,
): void {
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  if (!(active instanceof Node) || !toastEl.contains(active)) return;

  if (isRestorableTrigger(saved, toastEl)) {
    saved.focus();
    return;
  }
  const scene = document.getElementById("scene");
  if (scene instanceof HTMLElement && scene.isConnected) {
    scene.focus();
  }
}

function hasOpenDialog(toastEl: HTMLElement): boolean {
  if (typeof document === "undefined") return false;
  const dialogs = document.querySelectorAll<HTMLElement>(
    '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]',
  );
  for (const dialog of dialogs) {
    if (dialog === toastEl || toastEl.contains(dialog)) continue;
    if (dialog.hidden || dialog.getAttribute("aria-hidden") === "true") {
      continue;
    }
    return true;
  }
  return false;
}

function teardownState(el: HTMLElement, state: ToastState): void {
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  state.cleanupListeners?.();
  state.cleanupListeners = null;
  if (states.get(el) === state) {
    states.delete(el);
  }
}

function clearActionAttributes(el: HTMLElement): void {
  el.classList.remove("toast--action");
  el.removeAttribute("role");
  el.removeAttribute("aria-label");
}

function dismissActionToast(el: HTMLElement, state: ToastState): void {
  if (states.get(el) !== state) return;
  restoreFocusIfInside(el, state.returnFocusEl);
  teardownState(el, state);
  el.style.opacity = "0";
  clearActionAttributes(el);
  el.textContent = "";
}

export function showToast(
  el: HTMLElement | null | undefined,
  msg: string,
  ms?: number | null,
  action?: ToastAction,
  options?: ToastOptions,
): void {
  if (!el) return;

  const prev = states.get(el);
  const savedTrigger = action
    ? captureReturnFocus(el, prev)
    : (prev?.returnFocusEl ?? null);

  if (prev) {
    // Before removing or replacing interactive buttons on a superseding toast,
    // restore focus synchronously if focus is currently inside `#toast`.
    if (prev.isAction) {
      restoreFocusIfInside(el, prev.returnFocusEl);
    }
    teardownState(el, prev);
  }

  const state: ToastState = {
    timer: null,
    remainingMs: null,
    timerStartedAt: null,
    pausedByHover: false,
    pausedByFocus: false,
    isAction: Boolean(action),
    returnFocusEl: savedTrigger,
    cleanupListeners: null,
  };
  states.set(el, state);

  if (action) {
    el.textContent = "";
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", "Notification");

    const span = document.createElement("span");
    span.className = "toast__msg";
    span.textContent = msg;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast__action";
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      dismissActionToast(el, state);
      action.onAction();
    });

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "toast__dismiss";
    dismissBtn.setAttribute("aria-label", "Dismiss notification");
    dismissBtn.innerHTML = DISMISS_ICON_SVG;
    dismissBtn.addEventListener("click", () => {
      dismissActionToast(el, state);
    });

    el.append(span, btn, dismissBtn);
    el.classList.add("toast--action");

    const hasOptionalTimeout =
      typeof ms === "number" && Number.isFinite(ms) && ms > 0;

    const pauseTimer = () => {
      if (state.timer === null || state.remainingMs === null) return;
      clearTimeout(state.timer);
      state.timer = null;
      if (state.timerStartedAt !== null) {
        const elapsed = Date.now() - state.timerStartedAt;
        state.remainingMs = Math.max(0, state.remainingMs - elapsed);
        state.timerStartedAt = null;
      }
    };

    const resumeTimer = () => {
      if (
        !hasOptionalTimeout ||
        states.get(el) !== state ||
        state.pausedByHover ||
        state.pausedByFocus ||
        state.timer !== null ||
        state.remainingMs === null
      ) {
        return;
      }
      if (state.remainingMs <= 0) {
        dismissActionToast(el, state);
        return;
      }
      state.timerStartedAt = Date.now();
      state.timer = setTimeout(() => {
        dismissActionToast(el, state);
      }, state.remainingMs);
    };

    const onEnter = () => {
      state.pausedByHover = true;
      pauseTimer();
    };
    const onLeave = () => {
      state.pausedByHover = false;
      resumeTimer();
    };
    const onFocusIn = () => {
      state.pausedByFocus = true;
      pauseTimer();
    };
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget;
      if (next instanceof Node && el.contains(next)) return;
      state.pausedByFocus = false;
      resumeTimer();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (states.get(el) !== state) return;
      if (hasOpenDialog(el)) return;
      e.stopPropagation();
      dismissActionToast(el, state);
    };

    if (hasOptionalTimeout) {
      state.remainingMs = ms;
      el.addEventListener("pointerenter", onEnter);
      el.addEventListener("mouseenter", onEnter);
      el.addEventListener("pointerleave", onLeave);
      el.addEventListener("mouseleave", onLeave);
      el.addEventListener("focusin", onFocusIn);
      el.addEventListener("focusout", onFocusOut);
    }

    if (typeof document !== "undefined") {
      document.addEventListener("keydown", onKeyDown, false);
    }

    state.cleanupListeners = () => {
      if (hasOptionalTimeout) {
        el.removeEventListener("pointerenter", onEnter);
        el.removeEventListener("mouseenter", onEnter);
        el.removeEventListener("pointerleave", onLeave);
        el.removeEventListener("mouseleave", onLeave);
        el.removeEventListener("focusin", onFocusIn);
        el.removeEventListener("focusout", onFocusOut);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("keydown", onKeyDown, false);
      }
    };

    el.style.opacity = "1";

    if (hasOptionalTimeout) {
      if (
        typeof document !== "undefined" &&
        document.activeElement instanceof Node &&
        el.contains(document.activeElement)
      ) {
        state.pausedByFocus = true;
      } else {
        resumeTimer();
      }
    }
  } else {
    clearActionAttributes(el);
    el.textContent = msg;
    el.style.opacity = "1";

    const duration =
      typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : 1400;
    const id = setTimeout(() => {
      if (states.get(el) === state) {
        teardownState(el, state);
      }
      el.style.opacity = "0";
    }, duration);
    state.timer = id;
  }

  options?.announce?.(msg, "polite");
}

/** Undo reverts the latest edit, so a toast that outlived its own edit would
 *  undo the wrong one. */
export const UNDO_TOAST_MS = 5000;

export function showToastWithUndo(
  el: HTMLElement | null | undefined,
  msg: string,
  onUndo: () => void,
  options?: ToastOptions,
): void {
  if (el)
    showToast(
      el,
      msg,
      UNDO_TOAST_MS,
      { label: "Undo", onAction: onUndo },
      options,
    );
}

export function clearToast(el: HTMLElement | null | undefined): void {
  if (!el) return;
  const state = states.get(el);
  if (!state) return;
  if (state.isAction) {
    restoreFocusIfInside(el, state.returnFocusEl);
    clearActionAttributes(el);
  }
  teardownState(el, state);
}
