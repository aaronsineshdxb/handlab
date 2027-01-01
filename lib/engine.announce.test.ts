// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { HandLabEngine, type HudNodes } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

function makeHud(): { hud: HudNodes; meter: HTMLDivElement } {
  const meter = document.createElement("div");
  meter.setAttribute("role", "meter");
  meter.setAttribute("aria-valuemin", "-4");
  meter.setAttribute("aria-valuemax", "4");
  meter.setAttribute("aria-valuenow", "0");
  const depthi = document.createElement("i");
  meter.append(depthi);

  const el = () => document.createElement("span");
  const hud: HudNodes = {
    "d-hand": el(),
    "t-hand": el(),
    "t-pinch": el(),
    "t-xyz": el(),
    "t-count": el(),
    "t-model": el(),
    "t-fps": el(),
    "t-detect": el(),
    "t-pr": el(),
    "t-z": el(),
    depthi,
  };
  return { hud, meter };
}

function makeHand(thumbTipDist: number): NormalizedLandmark[] {
  const pts: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));
  pts[0] = { x: 0.5, y: 0.7, z: 0, visibility: 1 }; // wrist
  pts[9] = { x: 0.5, y: 0.5, z: 0, visibility: 1 }; // middle MCP (palm size = 0.2)
  pts[8] = { x: 0.5, y: 0.4, z: 0, visibility: 1 }; // index tip
  pts[4] = { x: 0.5 + thumbTipDist, y: 0.4, z: 0, visibility: 1 }; // thumb tip
  return pts;
}

describe("Engine discrete status announcements and 2D fallback depth meter", () => {
  it("HandLabEngine announces discrete hand and count transitions without per-frame chatter", () => {
    const { hud } = makeHud();
    const onAnnounce = vi.fn();
    const fake = {
      opts: {
        hud,
        cursor2d: document.createElement("div"),
        onAnnounce,
        onScene: vi.fn(),
      },
      hudCache: {} as Record<string, string>,
      lastHandOn: null as boolean | null,
      lastHandCount: -1,
      lastCount: 0,
      handActive: false,
      pinchState: false,
      pinchState2: false,
      scaleCtrl: { end: vi.fn(), active: false },
      rulerLabel: null,
      pinchHeld: false,
      grabbed: null,
      grabbedHandle: null,
      uiDownEl: null,
      fistSince: 0,
      fistFrames: 0,
      anchor: null,
      lastCur2dVis: false,
      spawnables: [] as unknown[],
      setText: HandLabEngine.prototype["setText"],
    };

    // Initial hand-off should not announce "Hand tracking lost"
    HandLabEngine.prototype["setHandUI"].call(fake, false);
    expect(onAnnounce).not.toHaveBeenCalled();

    // Detecting 1 hand announces once; repeated frames with 1 hand do not re-announce
    HandLabEngine.prototype["setHandUI"].call(fake, true, 1);
    HandLabEngine.prototype["setHandUI"].call(fake, true, 1);
    HandLabEngine.prototype["setHandUI"].call(fake, true, 1);
    expect(onAnnounce).toHaveBeenCalledTimes(1);
    expect(onAnnounce).toHaveBeenLastCalledWith("1 hand detected", "polite");

    // Transition to 2 hands announces once
    HandLabEngine.prototype["setHandUI"].call(fake, true, 2);
    expect(onAnnounce).toHaveBeenCalledTimes(2);
    expect(onAnnounce).toHaveBeenLastCalledWith("2 hands detected", "polite");

    // Losing tracking after hands were detected announces once
    HandLabEngine.prototype["setHandUI"].call(fake, false);
    HandLabEngine.prototype["setHandUI"].call(fake, false);
    expect(onAnnounce).toHaveBeenCalledTimes(3);
    expect(onAnnounce).toHaveBeenLastCalledWith("Hand tracking lost", "polite");

    // Count change announces once per distinct count
    fake.spawnables.push({});
    HandLabEngine.prototype["setCount"].call(fake);
    HandLabEngine.prototype["setCount"].call(fake);
    expect(onAnnounce).toHaveBeenCalledTimes(4);
    expect(onAnnounce).toHaveBeenLastCalledWith("1 object placed", "polite");
    expect(hud["t-count"].textContent).toBe("1");
  });

  it("HandLabFallbackEngine announces discrete hand/pinch/count transitions and updates depth meter aria-valuenow", () => {
    const { hud, meter } = makeHud();
    const onAnnounce = vi.fn();
    const fake = {
      opts: {
        hud,
        onAnnounce,
        onScene: vi.fn(),
        onMath: vi.fn(),
      },
      hudCache: {} as Record<string, string>,
      skelRenderer: { queue: vi.fn() },
      lostFrames: 0,
      handActive: false,
      lastHandOn: false,
      lastHandCount: 0,
      lastCount: 0,
      pinchState: false,
      pinchState2: false,
      pinchHeld: false,
      dragging: null,
      selected: null,
      hovered: null,
      anchor: null,
      smoothZ: 0,
      fSize: 0,
      sizeInit: false,
      palm: { observe: vi.fn(), sample: () => null, reset: vi.fn() },
      scaleCtrl: { active: false, factor: 1, update: vi.fn(), end: vi.fn() },
      cursor: { x: 0, y: 0, z: 0 },
      objs: [] as unknown[],
      idSeq: 1,
      shape: "cube",
      color: "#2563eb",
      lineMode: false,
      disposed: false,
      raf: 0,
      lastT: 0,
      spin: false,
      reducedMotion: true,
      setText: HandLabFallbackEngine.prototype["setText"],
      setCount: HandLabFallbackEngine.prototype["setCount"],
      drive: HandLabFallbackEngine.prototype["drive"],
      resetHandInput: HandLabFallbackEngine.prototype["resetHandInput"],
      nearestObj: () => null,
      emitMath: vi.fn(),
      draw: vi.fn(),
    };

    // 1 hand open: announces hand detected once across multiple frames
    const openHand = makeHand(0.12);
    HandLabFallbackEngine.prototype["processHands"].call(fake, [openHand]);
    HandLabFallbackEngine.prototype["processHands"].call(fake, [openHand]);
    expect(onAnnounce).toHaveBeenCalledTimes(1);
    expect(onAnnounce).toHaveBeenCalledWith("1 hand detected", "polite");

    // Pinch down: announces Pinch + 1 object placed (new solid created at cursor)
    const pinchedHand = makeHand(0.02);
    HandLabFallbackEngine.prototype["processHands"].call(fake, [pinchedHand]);
    // Held pinch on next frame does NOT re-announce
    HandLabFallbackEngine.prototype["processHands"].call(fake, [pinchedHand]);
    expect(onAnnounce).toHaveBeenCalledTimes(3);
    expect(onAnnounce).toHaveBeenNthCalledWith(2, "Pinch", "polite");
    expect(onAnnounce).toHaveBeenNthCalledWith(3, "1 object placed", "polite");

    // Pinch release: announces Pinch released once
    HandLabFallbackEngine.prototype["processHands"].call(fake, [openHand]);
    expect(onAnnounce).toHaveBeenCalledTimes(4);
    expect(onAnnounce).toHaveBeenNthCalledWith(4, "Pinch released", "polite");

    // Verify depth meter update directly with a real HandLabFallbackEngine instance
    const canvas = document.createElement("canvas");
    const mockCtx = new Proxy(
      {
        measureText: () => ({ width: 10 }),
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop as keyof typeof target];
          return vi.fn();
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    vi.spyOn(canvas, "getContext").mockReturnValue(mockCtx);
    const skel = document.createElement("canvas");
    vi.spyOn(skel, "getContext").mockReturnValue(mockCtx);

    const rafCallbacks: FrameRequestCallback[] = [];
    const origRaf2 = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    };
    globalThis.cancelAnimationFrame = vi.fn();

    let engine: HandLabFallbackEngine | null = null;
    try {
      engine = new HandLabFallbackEngine({
        canvas,
        video: document.createElement("video"),
        skel,
        cursor2d: document.createElement("div"),
        toast: document.createElement("div"),
        hud,
        emit: vi.fn(),
        onAnnounce,
      });
      // Move cursor depth to 2.0 and tick one frame
      (
        engine as unknown as { cursor: { x: number; y: number; z: number } }
      ).cursor.z = 2.0;
      const cb = rafCallbacks.shift();
      cb?.(16);
      expect(hud["t-z"].textContent).toBe("2.0");
      expect(hud.depthi.style.width).toBe("75%");
      expect(meter.getAttribute("aria-valuenow")).toBe("2.0");

      // Move cursor depth to -2.0 and tick another frame
      (
        engine as unknown as { cursor: { x: number; y: number; z: number } }
      ).cursor.z = -2.0;
      const cb2 = rafCallbacks.shift();
      cb2?.(32);
      expect(hud["t-z"].textContent).toBe("-2.0");
      expect(hud.depthi.style.width).toBe("25%");
      expect(meter.getAttribute("aria-valuenow")).toBe("-2.0");
    } finally {
      engine?.dispose();
      globalThis.requestAnimationFrame = origRaf2;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });
});
