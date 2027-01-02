// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { HandLabEngine } from "./engine";
import type { HandTrackingRuntimeModule } from "./handTrackingRuntime";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFakeRuntime() {
  const enableWebcam = vi.fn(async () => {});
  const cancelWebcamLoad = vi.fn();
  const pipelineDispose = vi.fn();
  const skelDispose = vi.fn();
  const monoStop = vi.fn();

  const createHandTrackingRuntime = vi.fn(() => ({
    palm: {
      observe: vi.fn(),
      sample: vi.fn(() => null),
      reset: vi.fn(),
    },
    mono: {
      start: vi.fn(),
      stop: monoStop,
      setPaused: vi.fn(),
      setStatusListener: vi.fn(),
      sample: vi.fn(() => null),
      resetAnchor: vi.fn(),
    },
    scaleCtrl: {
      active: false,
      target: null,
      factor: 1,
      update: vi.fn(() => false),
      end: vi.fn(),
    },
    skelRenderer: {
      queue: vi.fn(),
      dispose: skelDispose,
    },
    pipeline: {
      isLive: false,
      enableWebcam,
      cancelWebcamLoad,
      dispose: pipelineDispose,
    },
    fuseDepth: vi.fn((palmDz: number) => palmDz),
    nextPinchState: vi.fn(() => false),
  }));

  const mod = {
    createHandTrackingRuntime,
  } as unknown as HandTrackingRuntimeModule;

  return {
    mod,
    spies: {
      createHandTrackingRuntime,
      enableWebcam,
      cancelWebcamLoad,
      pipelineDispose,
      skelDispose,
      monoStop,
    },
  };
}

function makeEngineStub(
  loader: () => Promise<HandTrackingRuntimeModule>,
  overrides: Record<string, unknown> = {},
) {
  const emitCalls: unknown[] = [];
  const onError = vi.fn();
  const fake = {
    disposed: false,
    isIPad: false,
    handRuntime: null as unknown,
    runtimeLoadPromise: null as Promise<HandTrackingRuntimeModule> | null,
    runtimeStarting: false,
    webcamLoadCancelled: false,
    pipeline: null,
    skelRenderer: null,
    scaleCtrl: null,
    palm: null,
    mono: null,
    _cam: "idle" as "idle" | "loading" | "live",
    _camStage: "idle" as string,
    _depthEnabled: true,
    _depthStatus: "off",
    _depthDetail: "",
    depthStarted: false,
    cursorRest: 0x2563eb,
    anchor: null,
    smoothZ: 0,
    opts: {
      video: {} as HTMLVideoElement,
      skel: {} as HTMLCanvasElement,
      toast: document.createElement("div"),
      emit: vi.fn((s: unknown) => emitCalls.push(s)),
      onError,
    },
    loadHandRuntime: vi.fn(function (this: {
      runtimeLoadPromise: Promise<HandTrackingRuntimeModule> | null;
    }) {
      if (!this.runtimeLoadPromise) {
        this.runtimeLoadPromise = loader();
      }
      return this.runtimeLoadPromise;
    }),
    initHandRuntime: HandLabEngine.prototype["initHandRuntime"],
    enableWebcam: HandLabEngine.prototype.enableWebcam,
    cancelWebcamLoad: HandLabEngine.prototype.cancelWebcamLoad,
    setDepthEnabled: HandLabEngine.prototype.setDepthEnabled,
    recenter: HandLabEngine.prototype.recenter,
    emitCam: HandLabEngine.prototype["emitCam"],
    emit: vi.fn(function (this: {
      _cam: string;
      _camStage: string;
      opts: { emit: (s: unknown) => void };
    }) {
      this.opts.emit({ cam: this._cam, camStage: this._camStage });
    }),
    toast: vi.fn(),
    setText: vi.fn(),
    ...overrides,
  };
  return { fake, emitCalls, onError };
}

describe("HandLabEngine lazy webcam & depth runtime", () => {
  it("shares one in-flight runtime load across concurrent enableWebcam() calls", async () => {
    const def = deferred<HandTrackingRuntimeModule>();
    const loader = vi.fn(() => def.promise);
    const { fake } = makeEngineStub(loader);
    const { mod, spies } = makeFakeRuntime();

    const p1 = fake.enableWebcam();
    const p2 = fake.enableWebcam();

    expect(loader).toHaveBeenCalledTimes(1);
    expect(fake._cam).toBe("loading");

    def.resolve(mod);
    await Promise.all([p1, p2]);

    expect(spies.createHandTrackingRuntime).toHaveBeenCalledTimes(1);
    expect(spies.enableWebcam).toHaveBeenCalled();
  });

  it("cancels cleanly when cancelWebcamLoad() is called while the runtime chunk is pending", async () => {
    const def = deferred<HandTrackingRuntimeModule>();
    const loader = vi.fn(() => def.promise);
    const { fake } = makeEngineStub(loader);
    const { mod, spies } = makeFakeRuntime();

    const loadPromise = fake.enableWebcam();
    expect(fake._cam).toBe("loading");
    expect(fake._camStage).toBe("loading-model");

    fake.cancelWebcamLoad();
    expect(fake._cam).toBe("idle");
    expect(fake._camStage).toBe("idle");

    def.resolve(mod);
    await loadPromise;

    expect(spies.createHandTrackingRuntime).not.toHaveBeenCalled();
    expect(spies.enableWebcam).not.toHaveBeenCalled();
    expect(fake.pipeline).toBeNull();
  });

  it("does not start the camera or instantiate runtime if disposed while the runtime chunk is pending", async () => {
    const def = deferred<HandTrackingRuntimeModule>();
    const loader = vi.fn(() => def.promise);
    const { fake } = makeEngineStub(loader);
    const { mod, spies } = makeFakeRuntime();

    const loadPromise = fake.enableWebcam();
    fake.disposed = true;
    fake.webcamLoadCancelled = true;

    def.resolve(mod);
    await loadPromise;

    expect(spies.createHandTrackingRuntime).not.toHaveBeenCalled();
    expect(spies.enableWebcam).not.toHaveBeenCalled();
    expect(fake.pipeline).toBeNull();
  });

  it("routes runtime chunk-load errors through opts.onError with source 'camera' and allows retry", async () => {
    const networkErr = new Error("Loading chunk failed");
    const { mod, spies } = makeFakeRuntime();
    let attempt = 0;
    const loader = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(networkErr);
      return Promise.resolve(mod);
    });
    const { fake, onError } = makeEngineStub(loader);

    await fake.enableWebcam();

    expect(fake._cam).toBe("idle");
    expect(fake._camStage).toBe("idle");
    expect(fake.runtimeLoadPromise).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({
      source: "camera",
      error: networkErr,
      context: "start",
    });

    await fake.enableWebcam();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(spies.createHandTrackingRuntime).toHaveBeenCalledTimes(1);
    expect(spies.enableWebcam).toHaveBeenCalledTimes(1);
  });

  it("guards setDepthEnabled, recenter, and cancelWebcamLoad before the runtime loads", () => {
    const { fake } = makeEngineStub(() =>
      Promise.resolve(makeFakeRuntime().mod),
    );

    expect(() => fake.setDepthEnabled(false)).not.toThrow();
    expect(fake._depthEnabled).toBe(false);
    expect(() => fake.setDepthEnabled(true)).not.toThrow();
    expect(fake._depthEnabled).toBe(true);
    expect(() => fake.recenter()).not.toThrow();
    expect(() => fake.cancelWebcamLoad()).not.toThrow();
  });
});
