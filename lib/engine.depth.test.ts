// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEPTH_IDLE_GRACE_MS, HandLabEngine } from "./engine";
import { DepthAnythingV2Provider } from "./depth/monocular";

type StatusListener = (
  status: "off" | "loading" | "live" | "error",
  detail?: string,
) => void;

type Msg = { data: unknown };

class FakeWorker {
  static last: FakeWorker | null = null;
  static instances: FakeWorker[] = [];
  onmessage: ((e: Msg) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: unknown[] = [];
  terminated = false;
  constructor(public url: string | URL) {
    FakeWorker.last = this;
    FakeWorker.instances.push(this);
  }
  postMessage(m: unknown): void {
    this.posted.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const makeMapMsg = (val: number): Msg => ({
  data: {
    type: "map",
    data: new Float32Array([1, 1, val, val]),
    w: 2,
    h: 2,
    median: 1,
    std: Math.max(0.5, Math.abs(val - 1)),
  },
});

const makeHand = () =>
  Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));

describe("HandLabEngine Depth AI lifecycle", () => {
  it("emits ui.depth status updates and routes errors to opts.onError", () => {
    let captured: StatusListener | null = null;
    const setStatusListener = vi.fn((cb: StatusListener) => {
      captured = cb;
    });
    const toast = vi.fn();
    const emit = vi.fn();
    const onError = vi.fn();

    const fake = {
      depthListenerAttached: false,
      _depthEnabled: true,
      _depthStatus: "off",
      _depthDetail: "",
      disposed: false,
      mono: { setStatusListener, start: vi.fn(), stop: vi.fn() },
      opts: { onError, video: {} as HTMLVideoElement },
      pipeline: { isLive: true },
      toast,
      emit,
    };

    HandLabEngine.prototype["attachDepthListener"].call(fake);
    // Calling a second time is a no-op.
    HandLabEngine.prototype["attachDepthListener"].call(fake);
    expect(setStatusListener).toHaveBeenCalledTimes(1);
    expect(captured).not.toBeNull();

    captured!("loading", "fetching weights");
    expect(fake._depthStatus).toBe("loading");
    expect(toast).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledTimes(1);

    captured!("live");
    expect(fake._depthStatus).toBe("live");
    expect(toast).toHaveBeenCalledWith("depth AI live — push hand in/out");
    expect(emit).toHaveBeenCalledTimes(2);

    captured!("error", "WebGPU unavailable");
    expect(fake._depthStatus).toBe("error");
    expect(onError).toHaveBeenCalledWith({
      source: "depth",
      error: "WebGPU unavailable",
    });
    expect(emit).toHaveBeenCalledTimes(3);

    fake.disposed = true;
    captured!("live");
    captured!("error", "ignored");
    expect(toast).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(3);
  });

  it("toggles Depth AI via setDepthEnabled()", () => {
    const start = vi.fn();
    const stop = vi.fn();
    const setStatusListener = vi.fn();
    const emit = vi.fn();

    const fake = {
      depthListenerAttached: false,
      _depthEnabled: true,
      _depthStatus: "live",
      _depthDetail: "",
      disposed: false,
      mono: { setStatusListener, start, stop },
      opts: { video: {} as HTMLVideoElement },
      pipeline: { isLive: true },
      attachDepthListener: HandLabEngine.prototype["attachDepthListener"],
      toast: vi.fn(),
      emit,
    };

    HandLabEngine.prototype.setDepthEnabled.call(fake, false);
    expect(fake._depthEnabled).toBe(false);
    expect(fake._depthStatus).toBe("off");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(1);

    HandLabEngine.prototype.setDepthEnabled.call(fake, true);
    expect(fake._depthEnabled).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(2);
  });
});

describe("HandLabEngine depth AI gating on hands, visibility, and device capability", () => {
  const globals = globalThis as {
    Worker?: unknown;
    createImageBitmap?: unknown;
  };
  const prevWorker = globals.Worker;
  const prevCreateImageBitmap = globals.createImageBitmap;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(
    globalThis,
    "navigator",
  );
  const origHiddenDesc = Object.getOwnPropertyDescriptor(document, "hidden");

  function stubNavigator(value: unknown): void {
    Object.defineProperty(globalThis, "navigator", {
      value,
      configurable: true,
      writable: true,
    });
  }

  function setDocHidden(hidden: boolean): void {
    Object.defineProperty(document, "hidden", {
      value: hidden,
      configurable: true,
    });
  }

  function makeFakeEngine(mono = new DepthAnythingV2Provider()) {
    const video = {
      readyState: 4,
      videoWidth: 320,
      videoHeight: 240,
    } as unknown as HTMLVideoElement;
    const toast = vi.fn();
    const fake = {
      disposed: false,
      depthListenerAttached: false,
      _depthEnabled: true,
      _depthStatus: "off",
      _depthDetail: "",
      depthStarted: false,
      depthHandIdle: true,
      depthPauseTimer: undefined as ReturnType<typeof setTimeout> | undefined,
      onVisibility: null as (() => void) | null,
      lostFrames: 0,
      handActive: false,
      anchor: null,
      smoothZ: 0,
      filtInit: false,
      fistFrames: 0,
      mono,
      palm: { reset: vi.fn() },
      pipeline: { isLive: true },
      skelRenderer: { queue: vi.fn() },
      opts: { video, onCamLive: vi.fn() },
      toast,
      emit: vi.fn(),
      setHandUI: vi.fn(),
      drive: vi.fn(),
      // Bind real prototype methods so internal calls resolve identically to an instance.
      syncDepthPaused: HandLabEngine.prototype["syncDepthPaused"],
      clearDepthPauseTimer: HandLabEngine.prototype["clearDepthPauseTimer"],
      onCamLive: HandLabEngine.prototype["onCamLive"],
      onCamLost: HandLabEngine.prototype["onCamLost"],
      onHandDepthActive: HandLabEngine.prototype["onHandDepthActive"],
      attachDepthListener: HandLabEngine.prototype["attachDepthListener"],
      handLost: HandLabEngine.prototype["handLost"],
      processHands: HandLabEngine.prototype["processHands"],
    };
    return { fake, mono, toast };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    FakeWorker.last = null;
    FakeWorker.instances = [];
    globals.Worker = FakeWorker;
    globals.createImageBitmap = vi.fn(async () => ({ close: vi.fn() }));
    stubNavigator({ hardwareConcurrency: 8 });
    setDocHidden(false);
  });

  afterEach(() => {
    globals.Worker = prevWorker;
    globals.createImageBitmap = prevCreateImageBitmap;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, "navigator", origNavigatorDesc);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
    if (origHiddenDesc) {
      Object.defineProperty(document, "hidden", origHiddenDesc);
    } else {
      delete (document as { hidden?: unknown }).hidden;
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("defers DepthAnythingV2Provider.start on webcam open: 0 worker spawns, 0 infer messages, 0 timers over 10s with no hand", async () => {
    const { fake, mono } = makeFakeEngine();
    const startSpy = vi.spyOn(mono, "start");
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

    fake.onCamLive();
    // Simulate empty frames arriving for 10 seconds with no hand.
    for (let i = 0; i < 6; i++) fake.processHands([]);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(startSpy).not.toHaveBeenCalled();
    expect(FakeWorker.instances).toHaveLength(0);
    expect(mono.status).toBe("off");
    expect(vi.getTimerCount()).toBe(0);
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    fake.onCamLost();
  });

  it("starts depth lazily once on first hand, pauses after 4 empty frames + grace period, and leaves 0 timers/infers over 10s idle", async () => {
    const { fake, mono, toast } = makeFakeEngine();
    const startSpy = vi.spyOn(mono, "start");

    fake.onCamLive();
    expect(startSpy).not.toHaveBeenCalled();

    // First hand appears -> starts depth once.
    fake.processHands([makeHand()]);
    fake.processHands([makeHand()]);
    expect(startSpy).toHaveBeenCalledTimes(1);
    await flushMicrotasks();

    const w = FakeWorker.last!;
    expect(w).not.toBeNull();
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();

    expect(mono.status).toBe("live");
    expect(toast).toHaveBeenCalledWith("depth AI live — push hand in/out");
    // Initial frame was dispatched to worker (init + infer).
    expect(
      w.posted.filter((m) => (m as { type: string }).type === "infer"),
    ).toHaveLength(1);
    w.onmessage?.(makeMapMsg(3));
    expect(mono.sample(0.5, 0.5)?.source).toBe("monocular");

    // 3 empty frames: hysteresis has not declared handLost yet.
    for (let i = 0; i < 3; i++) fake.processHands([]);
    expect(fake.depthPauseTimer).toBeUndefined();

    // 4th empty frame declares handLost and starts the grace timer.
    fake.processHands([]);
    expect(fake.depthPauseTimer).toBeDefined();
    // Additional empty frames must NOT reset the grace timer.
    const firstTimer = fake.depthPauseTimer;
    fake.processHands([]);
    fake.processHands([]);
    expect(fake.depthPauseTimer).toBe(firstTimer);

    // Advance past the grace period -> provider pauses and clears cached map.
    // During the grace window, the scheduled next infer (#2) was dispatched;
    // deliver its worker reply so inFlight clears before measuring the idle window.
    await vi.advanceTimersByTimeAsync(DEPTH_IDLE_GRACE_MS);
    expect(fake.depthHandIdle).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(mono.sample(0.5, 0.5)).toBeNull();
    w.onmessage?.(makeMapMsg(3));
    expect(vi.getTimerCount()).toBe(0);

    // Over a 10s idle window: 0 timers, 0 new worker infer messages.
    const infersBeforeIdle = w.posted.filter(
      (m) => (m as { type: string }).type === "infer",
    ).length;
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(
      w.posted.filter((m) => (m as { type: string }).type === "infer"),
    ).toHaveLength(infersBeforeIdle);

    // Returning a hand resumes immediately with no stale-anchor jump.
    fake.processHands([makeHand()]);
    expect(fake.depthHandIdle).toBe(false);
    // Late pre-idle map is now 10s old (stale) -> yields null until a fresh map arrives.
    expect(mono.sample(0.5, 0.5)).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
    expect(
      w.posted.filter((m) => (m as { type: string }).type === "infer"),
    ).toHaveLength(infersBeforeIdle + 1);

    // Fresh post-resume map arrives -> anchors cleanly at dzMeters = 0.
    w.onmessage?.(makeMapMsg(5));
    const resumed = mono.sample(0.5, 0.5);
    expect(resumed).not.toBeNull();
    expect(resumed?.dzMeters).toBe(0);

    fake.onCamLost();
  });

  it("cancels the pause timer without interrupting inference if hand returns before grace expires", async () => {
    const { fake, mono } = makeFakeEngine();
    const setPausedSpy = vi.spyOn(mono, "setPaused");

    fake.onCamLive();
    fake.processHands([makeHand()]);
    await flushMicrotasks();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();
    w.onmessage?.(makeMapMsg(3));
    setPausedSpy.mockClear();

    // Lose hand for 4 frames, wait less than DEPTH_IDLE_GRACE_MS, then return hand.
    for (let i = 0; i < 4; i++) fake.processHands([]);
    expect(fake.depthPauseTimer).toBeDefined();
    await vi.advanceTimersByTimeAsync(DEPTH_IDLE_GRACE_MS - 300);

    fake.processHands([makeHand()]);
    expect(fake.depthPauseTimer).toBeUndefined();
    expect(fake.depthHandIdle).toBe(false);

    // Advancing past the original deadline must never pause mono.
    await vi.advanceTimersByTimeAsync(500);
    expect(setPausedSpy).not.toHaveBeenCalledWith(true);

    fake.onCamLost();
  });

  it("keeps depth paused when document.hidden flips true -> false while no hand is tracked", async () => {
    const { fake, mono } = makeFakeEngine();
    const setPausedSpy = vi.spyOn(mono, "setPaused");

    fake.onCamLive();
    fake.processHands([makeHand()]);
    await flushMicrotasks();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();
    w.onmessage?.(makeMapMsg(3));

    // Lose hand and let grace expire so depthHandIdle = true.
    for (let i = 0; i < 4; i++) fake.processHands([]);
    await vi.advanceTimersByTimeAsync(DEPTH_IDLE_GRACE_MS);
    expect(fake.depthHandIdle).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    setPausedSpy.mockClear();

    // Toggle tab visibility hidden -> visible while no hand is tracked.
    setDocHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setDocHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));

    expect(setPausedSpy).not.toHaveBeenCalledWith(false);
    expect(vi.getTimerCount()).toBe(0);

    // Conversely, showing a hand while tab is hidden keeps mono paused until visible.
    setDocHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setPausedSpy.mockClear();
    fake.processHands([makeHand()]);
    expect(setPausedSpy).toHaveBeenCalledWith(true);
    expect(setPausedSpy).not.toHaveBeenCalledWith(false);

    setDocHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(setPausedSpy).toHaveBeenCalledWith(false);

    fake.onCamLost();
  });

  it("skips worker spawn and emits no error toast on constrained devices", async () => {
    stubNavigator({ hardwareConcurrency: 2, connection: { saveData: true } });
    const { fake, mono, toast } = makeFakeEngine();

    fake.onCamLive();
    fake.processHands([makeHand()]);
    await flushMicrotasks();

    expect(FakeWorker.instances).toHaveLength(0);
    expect(mono.status).toBe("off");
    expect(toast).not.toHaveBeenCalled();

    fake.onCamLost();
  });

  it("clears pending grace timer and visibility listener on onCamLost and stays deferred on reconnect", async () => {
    const { fake, mono } = makeFakeEngine();
    const removeListenerSpy = vi.spyOn(document, "removeEventListener");

    fake.onCamLive();
    fake.processHands([makeHand()]);
    await flushMicrotasks();
    const w1 = FakeWorker.last!;
    w1.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();

    // Trigger grace timer, then disconnect camera before it fires.
    for (let i = 0; i < 4; i++) fake.processHands([]);
    expect(fake.depthPauseTimer).toBeDefined();

    fake.onCamLost();
    expect(fake.depthPauseTimer).toBeUndefined();
    expect(fake.depthStarted).toBe(false);
    expect(fake.depthHandIdle).toBe(true);
    expect(fake.onVisibility).toBeNull();
    expect(w1.terminated).toBe(true);
    expect(removeListenerSpy).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
    );
    expect(vi.getTimerCount()).toBe(0);

    // Reconnect webcam: stays deferred until next hand.
    fake.onCamLive();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(FakeWorker.instances).toHaveLength(1);
    expect(mono.status).toBe("off");

    // Next hand starts a fresh worker.
    fake.processHands([makeHand()]);
    await flushMicrotasks();
    expect(FakeWorker.instances).toHaveLength(2);

    fake.onCamLost();
  });
});
