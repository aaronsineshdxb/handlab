// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UNDO_TOAST_MS,
  clearToast,
  showToast,
  showToastWithUndo,
} from "./toast";

describe("toast helper", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("updates textContent, sets opacity to 1, and fades out after default 1400ms", () => {
    const el = document.createElement("div");

    showToast(el, "Placed cube");
    expect(el.textContent).toBe("Placed cube");
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1399);
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1);
    expect(el.style.opacity).toBe("0");
  });

  it("supports custom 2600ms UI toast duration", () => {
    const el = document.createElement("div");

    showToast(el, "Lesson imported", 2600);
    expect(el.textContent).toBe("Lesson imported");
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(2599);
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1);
    expect(el.style.opacity).toBe("0");
  });

  it("cancels an earlier timer when another caller writes to the same element", () => {
    const el = document.createElement("div");

    // Engine shows a 1400ms toast.
    showToast(el, "Cleared scene", 1400);
    vi.advanceTimersByTime(1000);
    expect(el.style.opacity).toBe("1");

    // Component shows a 2600ms toast on the same element before 1400ms elapses.
    showToast(el, "Invalid scene JSON file", 2600);
    expect(el.textContent).toBe("Invalid scene JSON file");
    expect(el.style.opacity).toBe("1");

    // Advancing past the original 1400ms mark must NOT hide the newer toast.
    vi.advanceTimersByTime(500);
    expect(el.style.opacity).toBe("1");

    // Fades out at 2600ms from the second call (500 + 2100 = 2600).
    vi.advanceTimersByTime(2099);
    expect(el.style.opacity).toBe("1");
    vi.advanceTimersByTime(1);
    expect(el.style.opacity).toBe("0");
  });

  it("cancels a longer UI timer when a shorter engine toast replaces it", () => {
    const el = document.createElement("div");

    showToast(el, "UI notice", 2600);
    vi.advanceTimersByTime(500);

    showToast(el, "Engine notice", 1400);
    expect(el.textContent).toBe("Engine notice");
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1400);
    expect(el.style.opacity).toBe("0");
  });

  it("tracks timers independently for distinct elements", () => {
    const el1 = document.createElement("div");
    const el2 = document.createElement("div");

    showToast(el1, "First", 1400);
    vi.advanceTimersByTime(500);
    showToast(el2, "Second", 2600);

    vi.advanceTimersByTime(900);
    expect(el1.style.opacity).toBe("0");
    expect(el2.style.opacity).toBe("1");

    vi.advanceTimersByTime(1700);
    expect(el2.style.opacity).toBe("0");
  });

  it("safely ignores null and undefined elements", () => {
    expect(() => showToast(null, "No-op")).not.toThrow();
    expect(() => showToast(undefined, "No-op", 2600)).not.toThrow();
    expect(() => clearToast(null)).not.toThrow();
    expect(() => clearToast(undefined)).not.toThrow();
  });

  it("cancels pending fade-out via clearToast and stays idempotent", () => {
    const el = document.createElement("div");

    showToast(el, "Visible", 1400);
    vi.advanceTimersByTime(700);
    clearToast(el);
    // Repeated cleanup (e.g., component unmount + engine.dispose()) is safe.
    clearToast(el);

    vi.advanceTimersByTime(5000);
    expect(el.style.opacity).toBe("1");
  });

  it("renders an inline action button when action is provided and cleans up after fade-out", () => {
    const el = document.createElement("div");
    const onUndo = vi.fn();

    showToast(el, "Scene cleared · 2 solids removed", 5000, {
      label: "Undo",
      onAction: onUndo,
    });

    expect(el.classList.contains("toast--action")).toBe(true);
    expect(el.querySelector(".toast__msg")?.textContent).toBe(
      "Scene cleared · 2 solids removed",
    );
    const btn = el.querySelector(
      "button.toast__action",
    ) as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toBe("Undo");

    btn?.click();
    expect(onUndo).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5000);
    expect(el.style.opacity).toBe("0");
    expect(el.classList.contains("toast--action")).toBe(false);
    expect(el.querySelector("button.toast__action")).toBeNull();
  });

  it("clears action button state when replaced by a plain toast", () => {
    const el = document.createElement("div");
    showToast(el, "Scene cleared", 5000, { label: "Undo", onAction: vi.fn() });
    expect(el.classList.contains("toast--action")).toBe(true);
    expect(el.getAttribute("role")).toBe("region");
    expect(el.getAttribute("aria-label")).toBe("Notification");

    showToast(el, "Undone", 1400);
    expect(el.classList.contains("toast--action")).toBe(false);
    expect(el.getAttribute("role")).toBeNull();
    expect(el.getAttribute("aria-label")).toBeNull();
    expect(el.querySelector("button")).toBeNull();
    expect(el.textContent).toBe("Undone");
  });

  it("keeps action toasts persistent when no timeout is supplied and exposes region semantics and Dismiss button", () => {
    const el = document.createElement("div");
    document.body.append(el);
    try {
      const announce = vi.fn();
      showToast(
        el,
        "Scene cleared · 1 solid removed",
        null,
        { label: "Undo", onAction: vi.fn() },
        { announce },
      );

      expect(el.getAttribute("role")).toBe("region");
      expect(el.getAttribute("aria-label")).toBe("Notification");
      expect(el.getAttribute("aria-live")).toBeNull();
      expect(el.querySelector("button.toast__action")?.textContent).toBe(
        "Undo",
      );
      const dismissBtn = el.querySelector(
        "button.toast__dismiss",
      ) as HTMLButtonElement | null;
      expect(dismissBtn).not.toBeNull();
      expect(dismissBtn?.getAttribute("aria-label")).toBe(
        "Dismiss notification",
      );
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        "Scene cleared · 1 solid removed",
        "polite",
      );

      // Must remain visible after > 10 seconds with no auto-dismiss.
      vi.advanceTimersByTime(15_000);
      expect(el.style.opacity).toBe("1");
      expect(el.classList.contains("toast--action")).toBe(true);
      expect(el.querySelector("button.toast__action")).not.toBeNull();

      // Dismiss closes silently with no duplicate exit announcement.
      dismissBtn?.click();
      expect(el.style.opacity).toBe("0");
      expect(el.classList.contains("toast--action")).toBe(false);
      expect(el.getAttribute("role")).toBeNull();
      expect(el.getAttribute("aria-label")).toBeNull();
      expect(announce).toHaveBeenCalledTimes(1);
    } finally {
      clearToast(el);
      el.remove();
    }
  });

  it("pauses an optional action toast timeout while focused or hovered and resumes on exit", () => {
    const el = document.createElement("div");
    document.body.append(el);
    try {
      showToast(el, "Scene cleared", 5000, {
        label: "Undo",
        onAction: vi.fn(),
      });

      vi.advanceTimersByTime(2000);
      expect(el.style.opacity).toBe("1");

      // Focus inside pauses the timer.
      const undoBtn = el.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement;
      undoBtn.focus();
      el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      vi.advanceTimersByTime(10_000);
      expect(el.style.opacity).toBe("1");

      // Moving focus to Dismiss keeps it paused.
      const dismissBtn = el.querySelector(
        "button.toast__dismiss",
      ) as HTMLButtonElement;
      el.dispatchEvent(
        new FocusEvent("focusout", {
          bubbles: true,
          relatedTarget: dismissBtn,
        }),
      );
      vi.advanceTimersByTime(10_000);
      expect(el.style.opacity).toBe("1");

      // Hovering while focus leaves still keeps it paused.
      el.dispatchEvent(new Event("pointerenter"));
      el.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
      );
      vi.advanceTimersByTime(10_000);
      expect(el.style.opacity).toBe("1");

      // Leaving hover resumes the remaining 3000ms.
      el.dispatchEvent(new Event("pointerleave"));
      vi.advanceTimersByTime(2999);
      expect(el.style.opacity).toBe("1");
      vi.advanceTimersByTime(1);
      expect(el.style.opacity).toBe("0");
    } finally {
      clearToast(el);
      el.remove();
    }
  });

  it("captures trigger focus and restores it synchronously on Undo, Dismiss, Escape, and superseding toast", () => {
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.textContent = "Clear solids";
    const scene = document.createElement("canvas");
    scene.id = "scene";
    scene.tabIndex = 0;
    const el = document.createElement("div");
    document.body.append(trigger, scene, el);

    try {
      const announce = vi.fn();

      // 1. Undo restores focus to trigger and speaks "Undone" once.
      trigger.focus();
      showToast(
        el,
        "Scene cleared · 1 solid removed",
        null,
        {
          label: "Undo",
          onAction: () =>
            showToast(el, "Undone", 1400, undefined, { announce }),
        },
        { announce },
      );
      const undoBtn = el.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement;
      undoBtn.focus();
      expect(document.activeElement).toBe(undoBtn);

      undoBtn.click();
      expect(document.activeElement).toBe(trigger);
      expect(el.textContent).toBe("Undone");
      expect(announce).toHaveBeenCalledTimes(2);
      expect(announce).toHaveBeenNthCalledWith(
        1,
        "Scene cleared · 1 solid removed",
        "polite",
      );
      expect(announce).toHaveBeenNthCalledWith(2, "Undone", "polite");

      // 2. Dismiss restores focus to trigger without announcing.
      trigger.focus();
      showToast(
        el,
        "Scene cleared",
        null,
        { label: "Undo", onAction: vi.fn() },
        { announce },
      );
      const dismissBtn = el.querySelector(
        "button.toast__dismiss",
      ) as HTMLButtonElement;
      dismissBtn.focus();
      dismissBtn.click();
      expect(document.activeElement).toBe(trigger);
      expect(announce).toHaveBeenCalledTimes(3);

      // 3. Escape while focused inside toast dismisses and restores focus.
      trigger.focus();
      showToast(
        el,
        "Scene cleared",
        null,
        { label: "Undo", onAction: vi.fn() },
        { announce },
      );
      const undoBtn2 = el.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement;
      undoBtn2.focus();
      undoBtn2.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      expect(el.style.opacity).toBe("0");
      expect(document.activeElement).toBe(trigger);
      expect(announce).toHaveBeenCalledTimes(4);

      // 4. Superseding passive toast while focused inside toast restores focus.
      trigger.focus();
      showToast(
        el,
        "Scene cleared",
        null,
        { label: "Undo", onAction: vi.fn() },
        { announce },
      );
      const undoBtn3 = el.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement;
      undoBtn3.focus();
      showToast(el, "Undone", 1400, undefined, { announce });
      expect(document.activeElement).toBe(trigger);

      // 5. Fallback to #scene when saved trigger is disabled or disconnected.
      trigger.focus();
      showToast(el, "Scene cleared", null, {
        label: "Undo",
        onAction: vi.fn(),
      });
      const undoBtn4 = el.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement;
      undoBtn4.focus();
      trigger.disabled = true;
      undoBtn4.click();
      expect(document.activeElement).toBe(scene);

      trigger.disabled = false;
      trigger.focus();
      showToast(el, "Scene cleared", null, {
        label: "Undo",
        onAction: vi.fn(),
      });
      const dismissBtn2 = el.querySelector(
        "button.toast__dismiss",
      ) as HTMLButtonElement;
      dismissBtn2.focus();
      trigger.remove();
      dismissBtn2.click();
      expect(document.activeElement).toBe(scene);
    } finally {
      clearToast(el);
      trigger.remove();
      scene.remove();
      el.remove();
    }
  });

  it("yields Escape dismissal when an open dialog is present or defaultPrevented", () => {
    const el = document.createElement("div");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(el, dialog);

    try {
      showToast(el, "Scene cleared", null, {
        label: "Undo",
        onAction: vi.fn(),
      });

      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      // Toast must yield to the open modal dialog.
      expect(el.style.opacity).toBe("1");
      expect(el.classList.contains("toast--action")).toBe(true);

      dialog.remove();

      // Default-prevented Escape also yields.
      const prevented = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      prevented.preventDefault();
      document.dispatchEvent(prevented);
      expect(el.style.opacity).toBe("1");

      // Once no dialog is open and event is not prevented, Escape dismisses.
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      expect(el.style.opacity).toBe("0");
      expect(el.classList.contains("toast--action")).toBe(false);
    } finally {
      clearToast(el);
      dialog.remove();
      el.remove();
    }
  });

  it("announces passive toasts once on entry and never re-announces on expiry", () => {
    const el = document.createElement("div");
    const announce = vi.fn();

    showToast(el, "Lesson imported", 2600, undefined, { announce });
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith("Lesson imported", "polite");

    vi.advanceTimersByTime(3000);
    expect(el.style.opacity).toBe("0");
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it("shows a 5000ms Undo action toast via showToastWithUndo, forwards announce, and ignores null elements", () => {
    const el = document.createElement("div");
    document.body.append(el);
    try {
      const onUndo = vi.fn();
      const announce = vi.fn();

      showToastWithUndo(el, "Lines cleared · 1 chain removed", onUndo, {
        announce,
      });
      expect(el.classList.contains("toast--action")).toBe(true);
      expect(el.getAttribute("role")).toBe("region");
      expect(el.getAttribute("aria-label")).toBe("Notification");
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        "Lines cleared · 1 chain removed",
        "polite",
      );
      const btn = el.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement | null;
      expect(btn?.textContent).toBe("Undo");

      vi.advanceTimersByTime(UNDO_TOAST_MS - 1);
      expect(el.style.opacity).toBe("1");

      btn?.click();
      expect(onUndo).toHaveBeenCalledTimes(1);
      expect(el.style.opacity).toBe("0");

      showToastWithUndo(el, "deleted cube", onUndo);
      vi.advanceTimersByTime(UNDO_TOAST_MS);
      expect(el.style.opacity).toBe("0");
      expect(el.querySelector("button.toast__action")).toBeNull();

      expect(() => showToastWithUndo(null, "No-op", onUndo)).not.toThrow();
    } finally {
      clearToast(el);
      el.remove();
    }
  });
});
