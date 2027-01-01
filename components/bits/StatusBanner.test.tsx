// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import StatusBanner from "./StatusBanner";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe("StatusBanner", () => {
  it("uses role='status' for loading/info states and invokes actions", () => {
    const onCancel = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <StatusBanner
          tone="loading"
          message="Loading hand-tracking model…"
          secondaryAction={{ label: "Cancel", onClick: onCancel }}
        />,
      );
    });

    const banner = container.querySelector('[role="status"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain("Loading hand-tracking model…");

    const cancelBtn = container.querySelector("button");
    expect(cancelBtn?.textContent).toBe("Cancel");
    act(() => {
      cancelBtn?.click();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("uses role='alert' for error state with Retry and Dismiss controls", () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <StatusBanner
          tone="error"
          message="Camera permission was denied."
          detail="Allow camera access in your browser, then click Retry."
          action={{ label: "Retry", onClick: onRetry }}
          onDismiss={onDismiss}
        />,
      );
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain("Camera permission was denied.");
    expect(alert?.textContent).toContain("Allow camera access");

    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons[0]?.textContent).toBe("Retry");
    act(() => {
      buttons[0]?.click();
      buttons[1]?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
