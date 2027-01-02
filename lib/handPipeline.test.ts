import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HandLandmarker,
  NormalizedLandmark,
} from "@mediapipe/tasks-vision";
import type { HandTracker, TrackerResult } from "./handTracker";
import {
  HandCameraPipeline,
  unpackLandmarks,
  type CamState,
  type HandCameraPipelineOpts,
} from "./handPipeline";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  fireEnded: () => void;
}

function makeFakeStream(): { stream: MediaStream; track: FakeTrack } {
  const listeners = new Set<() => void>();
  const track: FakeTrack = {
    stop: vi.fn(),
    addEventListener: vi.fn((ev: string, fn: () => void) => {
      if (ev === "ended") listeners.add(fn);
    }),
    removeEventListener: vi.fn((ev: string, fn: () => void) => {
      if (ev === "ended") listeners.delete(fn);
    }),
    fireEnded: () => {
      for (const fn of [...listeners]) fn();
    },
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

interface FakeTracker extends HandTracker {
  emitResult: (r: TrackerResult) => void;
  emitError: () => void;
  startMock: ReturnType<typeof vi.fn>;
  submitMock: ReturnType<typeof vi.fn>;
  disposeMock: ReturnType<typeof vi.fn>;
}

function makeFakeTracker(
  startImpl: () => Promise<{ usedCpu: boolean }> = () =>
    Promise.resolve({ usedCpu: false }),
): FakeTracker {
  let resultCb: ((r: TrackerResult) => void) | null = null;
  let errorCb: (() => void) | null = null;
  const startMock = vi.fn(startImpl);
  const submitMock = vi.fn();
  const disposeMock = vi.fn();
  return {
    start: startMock,
    submit: submitMock,
    onResult: (cb) => {
      resultCb = cb;
    },
    onError: (cb) => {
      errorCb = cb;
    },
    dispose: disposeMock,
    emitResult: (r) => resultCb?.(r),
    emitError: () => errorCb?.(),
    startMock,
    submitMock,
    disposeMock,
  };
}

function makeFakeVideo(
  playImpl: () => Promise<void> = () => Promise.resolve(),
): HTMLVideoElement & { playMock: ReturnType<typeof vi.fn> } {
  const playMock = vi.fn(playImpl);
  return {
    srcObject: null,
    readyState: 4,
    currentTime: 0.1,
    videoWidth: 640,
    videoHeight: 480,
    play: playMock,
    playMock,
  } as unknown as HTMLVideoElement & { playMock: ReturnType<typeof vi.fn> };
}

function makeFakeBitmap(): ImageBitmap & {
  closeMock: ReturnType<typeof vi.fn>;
} {
  const closeMock = vi.fn();
  return {
    width: 640,
    height: 480,
    close: closeMock,
    closeMock,
  } as unknown as ImageBitmap & { closeMock: ReturnType<typeof vi.fn> };
}

function packedHand(seed = 0.2): Float32Array {
  const f = new Float32Array(21 * 3);
  for (let i = 0; i < 21; i++) {
    f[i * 3] = seed + i * 0.01;
    f[i * 3 + 1] = 0.5;
    f[i * 3 + 2] = -0.05;
  }
  return f;
}

const flush = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

describe("unpackLandmarks", () => {
  it("unpacks 21 x,y,z triplets with visibility 1 and clamps extra values", () => {
    const buf = new Float32Array(25 * 3);
    buf[0] = 0.25;
    buf[1] = 0.75;
    buf[2] = -0.125;
    buf[20 * 3] = 0.9;
    buf[20 * 3 + 1] = 0.1;
    buf[20 * 3 + 2] = 0.05;
    const pts = unpackLandmarks(buf);
    expect(pts).toHaveLength(21);
    expect(pts[0]).toEqual({ x: 0.25, y: 0.75, z: -0.125, visibility: 1 });
    expect(pts[20].x).toBeCloseTo(0.9);
    expect(pts[20].y).toBeCloseTo(0.1);
    expect(pts[20].z).toBeCloseTo(0.05);
    expect(pts[20].visibility).toBe(1);
  });
});

describe("HandCameraPipeline", () => {
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let cancelledRafs: number[];

  beforeEach(() => {
    rafQueue = new Map();
    nextRafId = 1;
    cancelledRafs = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      cancelledRafs.push(id);
      rafQueue.delete(id);
    });
    vi.stubGlobal("document", { hidden: false });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const stepRaf = (now: number): void => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(now);
  };

  function setup(overrides: Partial<HandCameraPipelineOpts> = {}) {
    const video = makeFakeVideo();
    const hud: Record<string, string> = {};
    const states: CamState[] = [];
    const toasts: string[] = [];
    const onHands = vi.fn();
    const onHandLost = vi.fn();
    const onCamLive = vi.fn();
    const onCamLost = vi.fn();
    const pipeline = new HandCameraPipeline({
      video,
      frameRate: { ideal: 30, max: 30 },
      inlineDelegate: "gpu-first",
      modelLiveLabel: (cpu) =>
        cpu ? "hand model: live (cpu)" : "hand model: live",
      liveToast: "webcam live — move your index finger",
      fpsSuffix: " fps",
      setHudText: (id, text) => {
        hud[id] = text;
      },
      emitCam: (s) => states.push(s),
      toast: (m) => toasts.push(m),
      onHands,
      onHandLost,
      onCamLive,
      onCamLost,
      gzAssetsAvailableFn: () => Promise.resolve(false),
      createBitmapFn: () => Promise.resolve(makeFakeBitmap()),
      ...overrides,
    });
    return {
      pipeline,
      video,
      hud,
      states,
      toasts,
      onHands,
      onHandLost,
      onCamLive,
      onCamLost,
    };
  }

  it("starts webcam and worker tracker in parallel, goes live, and invokes onCamLive", async () => {
    const { stream } = makeFakeStream();
    const tracker = makeFakeTracker(() => Promise.resolve({ usedCpu: true }));
    const acquireSpy = vi.fn(() => Promise.resolve(stream));
    const { pipeline, video, hud, states, toasts, onCamLive } = setup({
      trackerFactory: () => tracker,
      acquireCameraFn: acquireSpy,
      gzAssetsAvailableFn: () => Promise.resolve(true),
    });

    await pipeline.enableWebcam();

    expect(pipeline.isLive).toBe(true);
    expect(acquireSpy).toHaveBeenCalledTimes(1);
    expect(tracker.startMock).toHaveBeenCalledWith(
      "/wasm/gz",
      "/models/gz/hand_landmarker.task",
    );
    expect(video.srcObject).toBe(stream);
    expect(video.playMock).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["loading", "live"]);
    expect(hud["t-model"]).toBe("hand model: live (cpu)");
    expect(toasts).toContain("webcam live — move your index finger");
    expect(onCamLive).toHaveBeenCalledTimes(1);
    pipeline.dispose();
  });

  it("cancels a slow load before completion and disposes late resources", async () => {
    const camDef = deferred<MediaStream>();
    const modelDef = deferred<{ usedCpu: boolean }>();
    const tracker = makeFakeTracker(() => modelDef.promise);
    const { stream, track } = makeFakeStream();

    const { pipeline, hud, states, toasts, onCamLive } = setup({
      trackerFactory: () => tracker,
      acquireCameraFn: () => camDef.promise,
    });

    const run = pipeline.enableWebcam();
    await flush();
    expect(states).toEqual(["loading"]);

    pipeline.cancelWebcamLoad();
    expect(states).toEqual(["loading", "idle"]);
    expect(hud["t-model"]).toBe("camera unavailable — mouse fallback");
    expect(toasts).toContain("model load cancelled");

    // Late arrivals after cancellation must be cleaned up and never go live.
    modelDef.resolve({ usedCpu: false });
    camDef.resolve(stream);
    await run;

    expect(pipeline.isLive).toBe(false);
    expect(tracker.disposeMock).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(onCamLive).not.toHaveBeenCalled();
    pipeline.dispose();
  });

  it("releases swapped pipeline if cancelled while video.play() is pending", async () => {
    const playDef = deferred<void>();
    const video = makeFakeVideo(() => playDef.promise);
    const { stream, track } = makeFakeStream();
    const tracker = makeFakeTracker();

    const { pipeline, states, toasts, onHandLost } = setup({
      video,
      trackerFactory: () => tracker,
      acquireCameraFn: () => Promise.resolve(stream),
    });

    const run = pipeline.enableWebcam();
    await flush();
    expect(video.srcObject).toBe(stream);

    pipeline.cancelWebcamLoad();
    playDef.resolve();
    await run;

    expect(pipeline.isLive).toBe(false);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(tracker.disposeMock).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    expect(onHandLost).toHaveBeenCalledTimes(1);
    expect(states[states.length - 1]).toBe("idle");
    expect(toasts).toContain("model load cancelled");
    pipeline.dispose();
  });

  it("keeps the previous stream when a webcam restart fails before swap", async () => {
    const first = makeFakeStream();
    const firstTracker = makeFakeTracker();
    let call = 0;

    const { pipeline, video, states, toasts, onHandLost, onCamLost } = setup({
      trackerFactory: () => (call === 0 ? firstTracker : makeFakeTracker()),
      acquireCameraFn: () => {
        call++;
        if (call === 1) return Promise.resolve(first.stream);
        return Promise.reject(new Error("device busy"));
      },
    });

    await pipeline.enableWebcam();
    expect(pipeline.isLive).toBe(true);
    expect(video.srcObject).toBe(first.stream);

    // Attempt restart — fails before swap.
    await pipeline.enableWebcam();

    expect(pipeline.isLive).toBe(true);
    expect(video.srcObject).toBe(first.stream);
    expect(first.track.stop).not.toHaveBeenCalled();
    expect(firstTracker.disposeMock).not.toHaveBeenCalled();
    expect(onHandLost).not.toHaveBeenCalled();
    expect(onCamLost).not.toHaveBeenCalled();
    expect(states).toEqual(["loading", "live", "loading", "live"]);
    expect(toasts[toasts.length - 1]).toBe(
      "webcam restart failed, keeping previous stream: device busy",
    );
    pipeline.dispose();
  });

  it("falls back to idle and mouse when first start fails", async () => {
    const { pipeline, states, toasts, hud, onHandLost } = setup({
      trackerFactory: () => makeFakeTracker(),
      acquireCameraFn: () => Promise.reject(new Error("Permission denied")),
    });

    await pipeline.enableWebcam();

    expect(pipeline.isLive).toBe(false);
    expect(states).toEqual(["loading", "idle"]);
    expect(hud["t-model"]).toBe("camera unavailable — mouse fallback");
    expect(onHandLost).toHaveBeenCalledTimes(1);
    expect(toasts).toContain("camera/model failed: Permission denied");
    pipeline.dispose();
  });

  it("recovers cleanly when the active video track ends (unplugged camera)", async () => {
    const { stream, track } = makeFakeStream();
    const tracker = makeFakeTracker();
    const hudWrites: Array<[string, string]> = [];
    const { pipeline, video, states, toasts, hud, onHandLost, onCamLost } =
      setup({
        trackerFactory: () => tracker,
        acquireCameraFn: () => Promise.resolve(stream),
        setHudText: (id, text) => {
          hud[id] = text;
          hudWrites.push([id, text]);
        },
      });

    await pipeline.enableWebcam();
    await flush();
    expect(pipeline.isLive).toBe(true);

    // Populate live HUD telemetry before disconnect.
    tracker.emitResult({
      ts: 100,
      detectMs: 7.2,
      hands: [{ pts: packedHand(0.25), handed: "Right" }],
    });
    const baseNow = performance.now();
    video.currentTime = 0.2;
    stepRaf(baseNow + 1200);
    expect(hud["t-fps"]).toMatch(/^\d+ fps$/);
    expect(hud["t-detect"]).toBe("7.2 ms");

    expect(rafQueue.size).toBe(1);
    const [[activeRafId, staleRafCb]] = [...rafQueue.entries()];
    hudWrites.length = 0;

    track.fireEnded();

    expect(pipeline.isLive).toBe(false);
    expect(cancelledRafs).toContain(activeRafId);
    expect(rafQueue.size).toBe(0);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(tracker.disposeMock).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    expect(onHandLost).toHaveBeenCalledTimes(1);
    expect(onCamLost).toHaveBeenCalledTimes(1);
    expect(hud["t-model"]).toBe("camera unavailable — mouse fallback");
    expect(hud["t-fps"]).toBe("— fps");
    expect(hud["t-detect"]).toBe("— ms");
    expect(hudWrites).toEqual([
      ["t-model", "camera unavailable — mouse fallback"],
      ["t-fps", "— fps"],
      ["t-detect", "— ms"],
    ]);
    expect(states).toEqual(["loading", "live", "idle"]);
    expect(toasts).toContain("camera disconnected — click to restart");

    // Stepping frames (and even invoking a stale queued callback) must not
    // reschedule rAF or mutate HUD telemetry again.
    hudWrites.length = 0;
    stepRaf(baseNow + 2500);
    staleRafCb(baseNow + 3800);
    expect(rafQueue.size).toBe(0);
    expect(hudWrites).toEqual([]);
    pipeline.dispose();
  });

  it("handles cameraLost before loop start and cleanly restarts a single loop on reconnect", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);

    const first = makeFakeStream();
    const second = makeFakeStream();
    const firstTracker = makeFakeTracker();
    const secondTracker = makeFakeTracker();
    let streamCall = 0;
    let trackerCall = 0;
    const hudWrites: Array<[string, string]> = [];

    const { pipeline, video, hud } = setup({
      trackerFactory: () =>
        ++trackerCall === 1 ? firstTracker : secondTracker,
      acquireCameraFn: () =>
        Promise.resolve(++streamCall === 1 ? first.stream : second.stream),
      setHudText: (id, text) => {
        hud[id] = text;
        hudWrites.push([id, text]);
      },
    });

    // Calling cameraLost() before any loop has started must be a safe no-op for rAF.
    pipeline.cameraLost();
    expect(cancelledRafs).toEqual([]);
    expect(rafQueue.size).toBe(0);

    // First session starts and submits a frame at currentTime = 0.1.
    await pipeline.enableWebcam();
    await flush();
    expect(firstTracker.submitMock).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(1);

    // Disconnect camera mid-session.
    first.track.fireEnded();
    expect(rafQueue.size).toBe(0);
    expect(hud["t-fps"]).toBe("— fps");
    expect(hud["t-detect"]).toBe("— ms");

    // Advance time well past 1s before reconnecting with the same video.currentTime.
    now = 5000;
    video.currentTime = 0.1;
    hudWrites.length = 0;

    await pipeline.enableWebcam();
    await flush();

    // Exactly one rAF loop is active and the first frame was not skipped despite
    // matching the previous stream's lastVideoT.
    expect(pipeline.isLive).toBe(true);
    expect(rafQueue.size).toBe(1);
    expect(secondTracker.submitMock).toHaveBeenCalledTimes(1);
    // fT was refreshed at reconnect (now = 5000), so no premature FPS write happened.
    expect(
      hudWrites.filter(([id]) => id === "t-fps" || id === "t-detect"),
    ).toEqual([]);

    // Stepping less than 1s after reconnect still waits for a full second window.
    secondTracker.emitResult({
      ts: 5000,
      detectMs: 6.4,
      hands: [{ pts: packedHand(0.4), handed: "Left" }],
    });
    video.currentTime = 0.2;
    now = 5500;
    stepRaf(now);
    expect(hud["t-fps"]).toBe("— fps");

    // Once > 1s elapses after reconnect, HUD updates cleanly for the new window.
    video.currentTime = 0.3;
    now = 6100;
    stepRaf(now);
    expect(hud["t-fps"]).toBe("3 fps");
    expect(hud["t-detect"]).toBe("6.4 ms");
    expect(rafQueue.size).toBe(1);

    pipeline.dispose();
    expect(rafQueue.size).toBe(0);
  });

  it("removes ended listener from retired stream on restart so old track cannot kill new stream", async () => {
    const first = makeFakeStream();
    const second = makeFakeStream();
    let n = 0;

    const { pipeline, video, onHandLost } = setup({
      trackerFactory: () => makeFakeTracker(),
      acquireCameraFn: () =>
        Promise.resolve(++n === 1 ? first.stream : second.stream),
    });

    await pipeline.enableWebcam();
    await pipeline.enableWebcam();

    expect(first.track.removeEventListener).toHaveBeenCalledWith(
      "ended",
      expect.any(Function),
    );
    expect(first.track.stop).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBe(second.stream);

    // Firing ended on the retired track must not disturb the live stream.
    first.track.fireEnded();
    expect(pipeline.isLive).toBe(true);
    expect(onHandLost).not.toHaveBeenCalled();
    pipeline.dispose();
  });

  it("enforces single-in-flight ImageBitmap flow control and recovers on worker error", async () => {
    const { stream } = makeFakeStream();
    const tracker = makeFakeTracker();
    const bitmaps: ReturnType<typeof makeFakeBitmap>[] = [];
    const createBitmapFn = vi.fn(() => {
      const b = makeFakeBitmap();
      bitmaps.push(b);
      return Promise.resolve(b);
    });

    const { pipeline, video, hud, onHands } = setup({
      trackerFactory: () => tracker,
      acquireCameraFn: () => Promise.resolve(stream),
      createBitmapFn,
    });

    await pipeline.enableWebcam();
    await flush();

    // First frame was submitted by the initial handLoop call inside enableWebcam().
    expect(createBitmapFn).toHaveBeenCalledTimes(1);
    expect(tracker.submitMock).toHaveBeenCalledTimes(1);

    // Next frame while bmpInFlight is still true must be skipped.
    video.currentTime = 0.2;
    stepRaf(performance.now() + 100);
    await flush();
    expect(createBitmapFn).toHaveBeenCalledTimes(1);

    // Worker delivers a result -> bmpInFlight resets and onHands receives unpacked landmarks.
    tracker.emitResult({
      ts: 100,
      detectMs: 8.5,
      hands: [{ pts: packedHand(0.3), handed: "Right" }],
    });
    expect(onHands).toHaveBeenCalledTimes(1);
    const [handsArg, handedArg] = onHands.mock.calls[0] as [
      NormalizedLandmark[][],
      { categoryName?: string }[][],
    ];
    expect(handsArg).toHaveLength(1);
    expect(handsArg[0]).toHaveLength(21);
    expect(handsArg[0][0].x).toBeCloseTo(0.3);
    expect(handedArg).toEqual([[{ categoryName: "Right" }]]);

    // Now the next frame submits cleanly.
    video.currentTime = 0.3;
    stepRaf(performance.now() + 200);
    await flush();
    expect(createBitmapFn).toHaveBeenCalledTimes(2);
    expect(tracker.submitMock).toHaveBeenCalledTimes(2);

    // Worker error resets bmpInFlight instead of wedging.
    tracker.emitError();
    video.currentTime = 0.4;
    stepRaf(performance.now() + 1300);
    await flush();
    expect(createBitmapFn).toHaveBeenCalledTimes(3);
    expect(tracker.submitMock).toHaveBeenCalledTimes(3);
    // 1s HUD window updated fps and detect latency.
    expect(hud["t-fps"]).toMatch(/^\d+ fps$/);
    expect(hud["t-detect"]).toBe("8.5 ms");
    pipeline.dispose();
  });

  it("closes ImageBitmap and resets flow control when submit throws or pipeline disposes mid-decode", async () => {
    const { stream } = makeFakeStream();
    const tracker = makeFakeTracker();
    const bmp1 = makeFakeBitmap();
    const bmp2Def = deferred<ImageBitmap>();
    let call = 0;

    tracker.submitMock.mockImplementationOnce(() => {
      throw new Error("DataCloneError");
    });

    const { pipeline, video } = setup({
      trackerFactory: () => tracker,
      acquireCameraFn: () => Promise.resolve(stream),
      createBitmapFn: () =>
        ++call === 1 ? Promise.resolve(bmp1) : bmp2Def.promise,
    });

    await pipeline.enableWebcam();
    await flush();
    // submit() threw on bmp1 -> bmp1 must be closed and bmpInFlight reset.
    expect(bmp1.closeMock).toHaveBeenCalledTimes(1);

    // Second frame starts decoding, then pipeline is disposed before bitmap resolves.
    video.currentTime = 0.25;
    stepRaf(performance.now() + 100);
    pipeline.dispose();
    const bmp2 = makeFakeBitmap();
    bmp2Def.resolve(bmp2);
    await flush();
    expect(bmp2.closeMock).toHaveBeenCalledTimes(1);
    expect(tracker.submitMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to inline landmarker when worker fails to start and skips work when document.hidden", async () => {
    const { stream } = makeFakeStream();
    const badTracker = makeFakeTracker(() =>
      Promise.reject(new Error("worker init failed")),
    );
    const fakeLm: NormalizedLandmark[] = Array.from({ length: 21 }, (_, i) => ({
      x: i * 0.01,
      y: 0.5,
      z: 0,
      visibility: 1,
    }));
    const detectForVideo = vi.fn(() => ({
      landmarks: [fakeLm],
      handedness: [[{ categoryName: "Left" }]],
    }));
    const closeMock = vi.fn();
    const inlineLandmarker = {
      detectForVideo,
      close: closeMock,
    } as unknown as HandLandmarker;

    const { pipeline, video, onHands } = setup({
      trackerFactory: () => badTracker,
      acquireCameraFn: () => Promise.resolve(stream),
      loadInlineLandmarker: async () => ({
        landmarker: inlineLandmarker,
        usedCpu: true,
      }),
    });

    await pipeline.enableWebcam();
    expect(badTracker.disposeMock).toHaveBeenCalledTimes(1);
    expect(detectForVideo).toHaveBeenCalledTimes(1);
    expect(onHands).toHaveBeenCalledWith(
      [fakeLm],
      [[{ categoryName: "Left" }]],
    );

    // Hidden tab short-circuits handLoop without running inference.
    vi.stubGlobal("document", { hidden: true });
    video.currentTime = 0.5;
    stepRaf(performance.now() + 100);
    expect(detectForVideo).toHaveBeenCalledTimes(1);

    pipeline.dispose();
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(cancelledRafs.length).toBeGreaterThan(0);
  });

  it("stopWebcam() releases tracks, resets HUD to Camera off, invokes onHandLost and onCamLost, and allows clean re-enable", async () => {
    const first = makeFakeStream();
    const second = makeFakeStream();
    const tracker1 = makeFakeTracker();
    const tracker2 = makeFakeTracker();
    const streams = [first.stream, second.stream];
    const trackers = [tracker1, tracker2];
    const stages: string[] = [];

    const {
      pipeline,
      video,
      hud,
      states,
      toasts,
      onHandLost,
      onCamLost,
      onCamLive,
    } = setup({
      trackerFactory: () => trackers.shift() ?? null,
      acquireCameraFn: () => Promise.resolve(streams.shift()!),
      onCamStage: (s) => stages.push(s),
    });

    await pipeline.enableWebcam();
    expect(pipeline.isLive).toBe(true);
    expect(video.srcObject).toBe(first.stream);

    pipeline.stopWebcam();

    expect(pipeline.isLive).toBe(false);
    expect(first.track.stop).toHaveBeenCalledTimes(1);
    expect(first.track.removeEventListener).toHaveBeenCalledWith(
      "ended",
      expect.any(Function),
    );
    expect(video.srcObject).toBeNull();
    expect(tracker1.disposeMock).toHaveBeenCalledTimes(1);
    expect(onHandLost).toHaveBeenCalledTimes(1);
    expect(onCamLost).toHaveBeenCalledTimes(1);
    expect(hud["t-model"]).toBe("Camera off");
    expect(hud["t-model"]).not.toContain("mouse fallback");
    expect(hud["t-fps"]).toBe("— fps");
    expect(hud["t-detect"]).toBe("— ms");
    expect(stages.at(-1)).toBe("idle");
    expect(states).toEqual(["loading", "live", "idle"]);
    expect(toasts.at(-1)).toBe("Camera off — mouse mode");

    // Calling stopWebcam() again when already idle is a no-op.
    pipeline.stopWebcam();
    expect(onCamLost).toHaveBeenCalledTimes(1);

    // Re-enabling immediately starts cleanly on a new stream.
    await pipeline.enableWebcam();
    expect(pipeline.isLive).toBe(true);
    expect(video.srcObject).toBe(second.stream);
    expect(onCamLive).toHaveBeenCalledTimes(2);
    expect(states).toEqual(["loading", "live", "idle", "loading", "live"]);

    pipeline.dispose();
  });

  it("stopWebcam() during pending video.play() does not overwrite Camera off with mouse fallback", async () => {
    const playDef = deferred<void>();
    const video = makeFakeVideo(() => playDef.promise);
    const { stream, track } = makeFakeStream();
    const tracker = makeFakeTracker();

    const { pipeline, hud, states, toasts, onCamLost } = setup({
      video,
      trackerFactory: () => tracker,
      acquireCameraFn: () => Promise.resolve(stream),
    });

    const run = pipeline.enableWebcam();
    await flush();

    pipeline.stopWebcam();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    expect(hud["t-model"]).toBe("Camera off");
    expect(onCamLost).toHaveBeenCalledTimes(1);

    // Resolving video.play() after manual stop must not call cameraLost().
    playDef.resolve();
    await run;

    expect(pipeline.isLive).toBe(false);
    expect(hud["t-model"]).toBe("Camera off");
    expect(toasts).not.toContain("model load cancelled");
    expect(states).toEqual(["loading", "idle"]);
    pipeline.dispose();
  });
});
