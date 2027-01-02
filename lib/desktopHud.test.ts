// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { setHudCount, setHudText, updateHudDepthMeter } from "./desktopHud";

describe("desktopHud helpers", () => {
  it("caches text updates via setHudText and skips redundant DOM writes", () => {
    const el = document.createElement("span");
    const setter = vi.spyOn(el, "textContent", "set");
    const hud = { "t-xyz": el };
    const cache: Record<string, string> = {};

    setHudText(hud, cache, "t-xyz", "1.0, 2.0, 3.0");
    setHudText(hud, cache, "t-xyz", "1.0, 2.0, 3.0");
    expect(el.textContent).toBe("1.0, 2.0, 3.0");
    expect(setter).toHaveBeenCalledTimes(1);

    setHudText(hud, cache, "t-xyz", "1.5, 2.0, 3.0");
    expect(setter).toHaveBeenCalledTimes(2);
  });

  it("updates count text, announces only on changes, and invokes onScene", () => {
    const countEl = document.createElement("span");
    const onAnnounce = vi.fn();
    const onScene = vi.fn();
    const opts = { hud: { "t-count": countEl }, onAnnounce, onScene };

    expect(setHudCount(opts, 1, 0)).toBe(1);
    expect(countEl.textContent).toBe("1");
    expect(onAnnounce).toHaveBeenCalledTimes(1);
    expect(onAnnounce).toHaveBeenCalledWith("1 object placed", "polite");
    expect(onScene).toHaveBeenCalledTimes(1);

    expect(setHudCount(opts, 1, 1)).toBe(1);
    expect(onAnnounce).toHaveBeenCalledTimes(1);
    expect(onScene).toHaveBeenCalledTimes(2);

    expect(setHudCount(opts, 2, 1)).toBe(2);
    expect(onAnnounce).toHaveBeenLastCalledWith("2 objects placed", "polite");
  });

  it("updates t-z text, depth bar width, and meter aria-valuenow", () => {
    const meter = document.createElement("div");
    meter.setAttribute("role", "meter");
    const depthi = document.createElement("i");
    meter.append(depthi);
    const tz = document.createElement("span");
    const cache: Record<string, string> = {};

    updateHudDepthMeter({ "t-z": tz, depthi }, cache, 2);
    expect(tz.textContent).toBe("2.0");
    expect(depthi.style.width).toBe("75%");
    expect(meter.getAttribute("aria-valuenow")).toBe("2.0");

    updateHudDepthMeter({ "t-z": tz, depthi }, cache, -2);
    expect(tz.textContent).toBe("-2.0");
    expect(depthi.style.width).toBe("25%");
    expect(meter.getAttribute("aria-valuenow")).toBe("-2.0");
  });
});
