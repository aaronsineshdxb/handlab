// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { supportHint } from "./session";

const origXr = Object.getOwnPropertyDescriptor(navigator, "xr");

afterEach(() => {
  if (origXr) {
    Object.defineProperty(navigator, "xr", origXr);
  } else {
    delete (navigator as Navigator & { xr?: unknown }).xr;
  }
});

describe("supportHint", () => {
  it("distinguishes checking from resolved unsupported on HTTPS browsers with navigator.xr", () => {
    Object.defineProperty(navigator, "xr", {
      value: { isSessionSupported: async () => false },
      configurable: true,
    });

    // Unresolved state shows checking copy.
    expect(supportHint(null)).toBe("Checking headset…");
    // Resolved unsupported state must never fall through to "checking headset…".
    const resolved = supportHint(false);
    expect(resolved.toLowerCase()).not.toContain("checking headset");
    expect(resolved).toContain("No VR headset detected");
    expect(resolved).toContain("Desktop orbit preview is active");
  });

  it("reports ready when supported is true", () => {
    Object.defineProperty(navigator, "xr", {
      value: { isSessionSupported: async () => true },
      configurable: true,
    });
    expect(supportHint(true)).toBe("VR headset ready.");
  });
});
