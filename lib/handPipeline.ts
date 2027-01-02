/**
 * Shared webcam and MediaPipe hand-tracking pipeline controller for both
 * HandLabEngine (WebGL) and HandLabFallbackEngine (2D canvas).
 *
 * Owns camera acquisition, stale-request cancellation, parallel worker/inline
 * model startup, stream swapping, previous-stream rollback on failed restart,
 * track-ended disconnect recovery, and the rAF detection loop with
 * single-in-flight ImageBitmap worker flow control.
 *
 * Lives outside lib/engine.ts so the 2D fallback engine and unit tests stay
 * completely decoupled from Three.js.
 */
import type {
  HandLandmarker,
  HandLandmarkerResult,
  NormalizedLandmark,
} from "@mediapipe/tasks-vision";
import { acquireCamera } from "./camera";
import {
  MODEL_GZ_URL,
  MODEL_URL,
  WASM_GZ_URL,
  WASM_URL,
  gzAssetsAvailable,
} from "./handAssets";
import { shouldDetect } from "./handRate";
import type { HandTracker, TrackerFactory, TrackerResult } from "./handTracker";
import { createLandmarker, withTimeout } from "./landmarker";
import { perf } from "./perf/recorder";

export type CamState = "idle" | "loading" | "live";

export type CamStage =
  "idle" | "requesting-camera" | "loading-model" | "starting-video" | "live";

export type CamErrorContext = "start" | "restart" | "disconnected";

/**
 * Unpack a worker landmark buffer (21 x,y,z triplets) back into the
 * NormalizedLandmark shape the gesture math (drive) and skeleton preview
 * read. Fresh objects per result: gesture code holds no references across
 * frames, but the deferred skeleton draw does — a shared pool would tear.
 */
export function unpackLandmarks(pts: Float32Array): NormalizedLandmark[] {
  const n = Math.min(21, Math.floor(pts.length / 3));
  const out: NormalizedLandmark[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = {
      x: pts[i * 3],
      y: pts[i * 3 + 1],
      z: pts[i * 3 + 2],
      visibility: 1,
    };
  }
  return out;
}

export type InlineLandmarkerLoader = (
  wasmUrl: string,
  modelUrl: string,
  stale: () => boolean,
) => Promise<{ landmarker: HandLandmarker; usedCpu: boolean } | null>;

export interface HandCameraPipelineOpts {
  video: HTMLVideoElement;
  trackerFactory?: TrackerFactory | null;
  frameRate: { ideal: number; max: number };
  /** WebGL engine tries GPU first with CPU retry; 2D fallback uses CPU only. */
  inlineDelegate: "gpu-first" | "cpu-only";
  /** HUD label written to "t-model" once tracking goes live. */
  modelLiveLabel: (usedCpu: boolean) => string;
  /** Toast shown when the webcam goes live. */
  liveToast: string;
  /** Suffix appended to the 1-second FPS HUD readout (e.g. " fps" or " fps (2D)"). */
  fpsSuffix: string;
  setHudText: (id: "t-model" | "t-fps" | "t-detect", text: string) => void;
  emitCam: (state: CamState) => void;
  onCamStage?: (stage: CamStage) => void;
  onCamError?: (err: unknown, context: CamErrorContext) => void;
  toast: (msg: string) => void;
  onHands: (
    hands: NormalizedLandmark[][],
    handednesses?: { categoryName?: string }[][],
  ) => void;
  onHandLost: () => void;
  /** Optional post-live hook (used by WebGL engine for visibilitychange + Depth AI). */
  onCamLive?: () => void;
  /** Optional camera-lost hook (used by WebGL engine to stop Depth AI). */
  onCamLost?: () => void;
  /** Optional test/dependency overrides (production defaults used when omitted). */
  acquireCameraFn?: typeof acquireCamera;
  gzAssetsAvailableFn?: typeof gzAssetsAvailable;
  loadInlineLandmarker?: InlineLandmarkerLoader;
  createBitmapFn?: (video: HTMLVideoElement) => Promise<ImageBitmap>;
  timeoutMs?: number;
}

export class HandCameraPipeline {
  private opts: HandCameraPipelineOpts;
  private landmarker: HandLandmarker | null = null;
  private tracker: HandTracker | null = null;
  private trackerUsedCpu = false;
  private landmarkerUsedCpu = false;
  private bmpInFlight = false;
  private stream: MediaStream | null = null;
  private camStarting = false;
  private camRequest = 0;
  private _camLive = false;
  private handRaf = 0;
  private loopStarted = false;
  private lastVideoT = -1;
  private lastDetectAt = -Infinity;
  private frames = 0;
  private fT = typeof performance !== "undefined" ? performance.now() : 0;
  // 1s-window detect-cost accumulator feeding the "t-detect" HUD readout.
  private detectAccum = 0;
  private detectN = 0;
  private disposed = false;

  constructor(opts: HandCameraPipelineOpts) {
    this.opts = opts;
  }

  get isLive(): boolean {
    return this._camLive;
  }

  private defaultLoadInlineLandmarker: InlineLandmarkerLoader = async (
    wasmUrl,
    modelUrl,
    stale,
  ) => {
    const timeoutMs = this.opts.timeoutMs ?? 30000;
    const { FilesetResolver, HandLandmarker } = await withTimeout(
      import("@mediapipe/tasks-vision"),
      timeoutMs,
      "vision module",
    );
    if (stale() || this.disposed) return null;
    const files = await withTimeout(
      FilesetResolver.forVisionTasks(wasmUrl),
      timeoutMs,
      "wasm backend",
    );
    if (stale() || this.disposed) return null;
    return withTimeout(
      createLandmarker(files, HandLandmarker, modelUrl, {
        forceCpu: this.opts.inlineDelegate === "cpu-only",
      }),
      timeoutMs,
      "model load",
    );
  };

  async enableWebcam(): Promise<void> {
    if (this.camStarting || this.disposed) return;
    this.camStarting = true;
    const req = ++this.camRequest;
    const stale = (): boolean => req !== this.camRequest;
    // The pipeline being replaced. Nothing touches it until the swap below,
    // so a restart that fails before then keeps tracking on it.
    const prevStream = this.stream;
    this.opts.setHudText("t-model", "requesting camera & loading hand model…");
    this.opts.onCamStage?.("requesting-camera");
    this.opts.emitCam("loading");
    const timeoutMs = this.opts.timeoutMs ?? 30000;
    const acquire = this.opts.acquireCameraFn ?? acquireCamera;
    const checkGz = this.opts.gzAssetsAvailableFn ?? gzAssetsAvailable;
    const loadInline =
      this.opts.loadInlineLandmarker ?? this.defaultLoadInlineLandmarker;
    try {
      let modelSettled = false;
      // Start webcam permission/hardware warm-up in parallel with MediaPipe WASM/model load.
      // acquireCamera stops a stream that arrives after this request was
      // cancelled, disposed or timed out — one nobody would consume.
      const streamPromise = acquire(
        {
          video: {
            width: 640,
            height: 480,
            facingMode: "user",
            frameRate: this.opts.frameRate,
          },
        },
        () => !stale() && !this.disposed,
      );
      void streamPromise.then(
        () => {
          if (!stale() && !this.disposed && !modelSettled) {
            this.opts.setHudText("t-model", "loading hand model…");
            this.opts.onCamStage?.("loading-model");
          }
        },
        () => undefined,
      );
      // Preferred path: the detector worker owns MediaPipe entirely, so
      // inference never blocks the render loop. Created synchronously here so
      // the model promise below can race it against the camera warm-up; any
      // failure degrades silently to the inline main-thread path.
      let nextTracker = this.opts.trackerFactory?.() ?? null;
      // Precompressed vendored payload when present (~13MB less cold).
      const gz = await checkGz();
      if (stale() || this.disposed) {
        nextTracker?.dispose();
        return;
      }
      const wasmUrl = gz ? WASM_GZ_URL : WASM_URL;
      const modelUrl = gz ? MODEL_GZ_URL : MODEL_URL;
      const modelPromise = (async () => {
        try {
          if (nextTracker) {
            try {
              const started = await withTimeout(
                nextTracker.start(wasmUrl, modelUrl),
                timeoutMs,
                "model load",
              );
              if (stale() || this.disposed) {
                nextTracker.dispose();
                nextTracker = null;
                return null;
              }
              this.trackerUsedCpu = started.usedCpu;
              return null;
            } catch {
              // the stale branch above may already have disposed + nulled it
              nextTracker?.dispose();
              nextTracker = null;
              // fall through to the inline path
            }
          }
          return await loadInline(wasmUrl, modelUrl, stale);
        } finally {
          modelSettled = true;
        }
      })();
      let nextLandmarker: HandLandmarker | null = null;
      let usedCpu = false;
      let stream: MediaStream | null = null;
      const [modelRes, streamRes] = await Promise.allSettled([
        modelPromise,
        streamPromise,
      ]);
      if (modelRes.status === "fulfilled" && modelRes.value) {
        nextLandmarker = modelRes.value.landmarker;
        usedCpu = modelRes.value.usedCpu;
      } else if (nextTracker) {
        usedCpu = this.trackerUsedCpu;
      }
      if (streamRes.status === "fulfilled") stream = streamRes.value;
      if (modelRes.status === "rejected" || streamRes.status === "rejected") {
        stream?.getTracks().forEach((t) => t.stop());
        try {
          nextLandmarker?.close();
        } catch {
          /* noop */
        }
        nextTracker?.dispose();
        throw modelRes.status === "rejected"
          ? modelRes.reason
          : (streamRes as PromiseRejectedResult).reason;
      }
      // At least one model path (worker or inline) must have succeeded.
      const modelReady = !!(nextLandmarker || nextTracker);
      if (!modelReady) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      if (!stream) {
        nextLandmarker?.close();
        nextTracker?.dispose();
        return;
      }
      this.landmarkerUsedCpu = usedCpu;
      if (stale() || this.disposed) {
        stream.getTracks().forEach((t) => t.stop());
        nextLandmarker?.close();
        nextTracker?.dispose();
        return;
      }
      // swap: tear down the previous pipeline before going live on the new one
      try {
        this.landmarker?.close();
      } catch {
        /* noop */
      }
      this.tracker?.dispose();
      this.tracker = nextTracker;
      if (this.tracker) {
        this.tracker.onResult(this.onTrackerResult);
        this.tracker.onError(this.onTrackerError);
      }
      this.bmpInFlight = false;
      this.landmarker = nextLandmarker;
      this.stream = stream;
      // Retire the previous stream only now that the new one is installed.
      prevStream
        ?.getVideoTracks?.()[0]
        ?.removeEventListener("ended", this.onTrackEnded);
      prevStream?.getTracks().forEach((t) => t.stop());
      this.opts.onCamStage?.("starting-video");
      const video = this.opts.video;
      video.srcObject = stream;
      await video.play();
      if (stale() || this.disposed) {
        // Superseded while the video was starting. The swap above already
        // retired the previous pipeline, so there is nothing to keep: release
        // this one too and hand input to the mouse (dispose() has already
        // done so if the engine is gone).
        if (
          !this.disposed &&
          req + 1 === this.camRequest &&
          this.stream === stream
        ) {
          this.cameraLost();
          this.opts.toast("model load cancelled");
        }
        return;
      }
      this._camLive = true;
      stream
        .getVideoTracks?.()[0]
        ?.addEventListener("ended", this.onTrackEnded);
      this.opts.setHudText(
        "t-model",
        this.opts.modelLiveLabel(this.landmarkerUsedCpu),
      );
      this.opts.onCamStage?.("live");
      this.opts.emitCam("live");
      this.opts.toast(this.opts.liveToast);
      this.opts.onCamLive?.();
      if (!this.loopStarted && !this.disposed) {
        // handLoop reschedules itself: a second call per restart stacked
        // another loop on top (and multiplied the HUD fps readout).
        this.loopStarted = true;
        const now = performance.now();
        this.fT = now;
        this.handLoop(now);
      }
    } catch (err) {
      if (stale()) return;
      console.error(err);
      const msg = err instanceof Error ? err.message : String(err);
      if (prevStream && this.stream === prevStream) {
        // Restart failed before the swap: the previous stream and model were
        // never touched, so tracking simply continues on them.
        if (this.opts.onCamError) {
          this.opts.onCamError(err, "restart");
        } else {
          this.opts.toast(
            "webcam restart failed, keeping previous stream: " + msg,
          );
        }
        this.opts.onCamStage?.("live");
        this.opts.emitCam("live");
        return;
      }
      // First start, or the swap already replaced the previous pipeline.
      this.cameraLost();
      if (this.opts.onCamError) {
        this.opts.onCamError(err, "start");
      } else {
        this.opts.toast("camera/model failed: " + msg);
      }
    } finally {
      if (req === this.camRequest) this.camStarting = false;
    }
  }

  cancelWebcamLoad(): void {
    if (!this.camStarting) return;
    this.camRequest++;
    this.camStarting = false;
    if (!this._camLive) {
      this.opts.setHudText("t-model", "camera unavailable — mouse fallback");
      this.opts.onCamStage?.("idle");
      this.opts.emitCam("idle");
      this.opts.toast("model load cancelled");
    } else {
      this.opts.onCamStage?.("live");
      this.opts.emitCam("live");
    }
  }

  /**
   * User-initiated camera shutoff: stop all MediaStream tracks, tear down the
   * detector and Depth AI, and return cleanly to mouse mode without showing
   * hardware-disconnect error copy.
   */
  stopWebcam(): void {
    if (this.disposed) return;
    if (!this._camLive && !this.camStarting && !this.stream) return;
    this.camRequest++;
    this.camStarting = false;
    this.releaseResources();
    this._camLive = false;
    this.opts.onHandLost();
    this.opts.onCamLost?.();
    this.opts.setHudText("t-model", "Camera off");
    this.opts.onCamStage?.("idle");
    this.opts.setHudText("t-fps", "—" + this.opts.fpsSuffix);
    this.opts.setHudText("t-detect", "— ms");
    this.opts.emitCam("idle");
    this.opts.toast("Camera off — mouse mode");
  }

  private releaseResources(): void {
    if (this.handRaf !== 0) {
      cancelAnimationFrame(this.handRaf);
      this.handRaf = 0;
    }
    this.loopStarted = false;
    this.frames = 0;
    this.detectAccum = 0;
    this.detectN = 0;
    this.lastVideoT = -1;
    this.lastDetectAt = -Infinity;
    try {
      this.landmarker?.close();
    } catch {
      /* noop */
    }
    this.landmarker = null;
    this.tracker?.dispose();
    this.tracker = null;
    this.bmpInFlight = false;
    const stream = this.stream;
    this.stream = null;
    stream
      ?.getVideoTracks?.()[0]
      ?.removeEventListener("ended", this.onTrackEnded);
    stream?.getTracks().forEach((t) => t.stop());
    if (this.opts.video.srcObject) this.opts.video.srcObject = null;
  }

  /**
   * The camera is gone and nothing replaced it — a failed first start, a
   * restart that could not finish, or the track ending mid-session. Release
   * whatever is installed and hand input back to the mouse.
   */
  cameraLost(): void {
    this.releaseResources();
    this._camLive = false;
    this.opts.onHandLost();
    this.opts.onCamLost?.();
    this.opts.setHudText("t-model", "camera unavailable — mouse fallback");
    this.opts.onCamStage?.("idle");
    this.opts.setHudText("t-fps", "—" + this.opts.fpsSuffix);
    this.opts.setHudText("t-detect", "— ms");
    this.opts.emitCam("idle");
  }

  /**
   * A live track ends on its own when the camera is unplugged, its hardware
   * privacy switch closes, or another app takes it. Nothing else polls for
   * that: without this the engine stays "live" on a frozen frame with the
   * last hand state latched — mouse input ignored, grabs never released.
   */
  private onTrackEnded = (): void => {
    if (this.disposed || !this.stream) return;
    this.cameraLost();
    if (this.opts.onCamError) {
      this.opts.onCamError(new Error("camera disconnected"), "disconnected");
    } else {
      this.opts.toast("camera disconnected — click to restart");
    }
  };

  /**
   * Consume a packed detection from the worker. Runs on the main thread but
   * never during inference: by the time results arrive, the frame that paid
   * for the model has long been rendered.
   */
  private onTrackerResult = (r: TrackerResult): void => {
    this.bmpInFlight = false;
    if (this.disposed) return;
    perf.detect.push(r.detectMs);
    this.detectAccum += r.detectMs;
    this.detectN++;
    const hands = r.hands.map((h) => unpackLandmarks(h.pts));
    const handednesses = r.hands.map((h) => [{ categoryName: h.handed }]);
    this.opts.onHands(hands, handednesses);
  };

  private onTrackerError = (): void => {
    this.bmpInFlight = false;
  };

  private handLoop = (now: number): void => {
    if (this.disposed || !this.loopStarted) return;
    this.handRaf = requestAnimationFrame(this.handLoop);
    // Browsers throttle rAF to ~1Hz rather than suspending it, and MediaPipe
    // inference is by far the most expensive thing we do per frame.
    if (typeof document !== "undefined" && document.hidden) return;
    this.frames++;
    if (now - this.fT > 1000) {
      this.opts.setHudText("t-fps", this.frames + this.opts.fpsSuffix);
      this.opts.setHudText(
        "t-detect",
        this.detectN
          ? (this.detectAccum / this.detectN).toFixed(1) + " ms"
          : "— ms",
      );
      this.frames = 0;
      this.fT = now;
      this.detectAccum = 0;
      this.detectN = 0;
    }
    const video = this.opts.video;
    if (
      (!this.landmarker && !this.tracker) ||
      video.readyState < 2 ||
      video.currentTime === this.lastVideoT ||
      !shouldDetect(now, this.lastDetectAt)
    )
      return;
    if (this.tracker) {
      // Worker path: inference runs off the main thread. Submit the newest
      // frame as a transferable ImageBitmap; results land in onTrackerResult.
      // One bitmap in flight = a slow worker skips frames instead of lagging.
      if (this.bmpInFlight) return;
      // Stamp the rate limiter only when a frame is really submitted: a frame
      // skipped because the worker is still busy must not consume the detection
      // window, or every skipped frame postpones the next detection and the
      // effective detect rate roughly halves.
      this.lastVideoT = video.currentTime;
      this.lastDetectAt = now;
      this.bmpInFlight = true;
      let bmp: ImageBitmap | null = null;
      const makeBitmap =
        this.opts.createBitmapFn ??
        ((v: HTMLVideoElement) => createImageBitmap(v));
      void makeBitmap(video)
        .then((b) => {
          bmp = b;
          // The tracker can be disposed/swapped while the bitmap decodes;
          // submitting to a dead tracker (or leaking the bitmap) would wedge
          // bmpInFlight forever.
          if (this.disposed || !this.tracker) {
            b.close();
            this.bmpInFlight = false;
            return;
          }
          this.tracker.submit(b, now);
        })
        .catch(() => {
          // submit() itself can throw (e.g. DataCloneError) — the bitmap has
          // to be released or every failure leaks GPU memory.
          bmp?.close();
          this.bmpInFlight = false;
        });
      return;
    }
    // Inline path: the landmarker runs on this thread, so this frame is
    // detected right away — stamp the rate limiter here.
    this.lastVideoT = video.currentTime;
    this.lastDetectAt = now;
    let res: HandLandmarkerResult;
    const inferT0 = performance.now();
    try {
      res = this.landmarker!.detectForVideo(video, now);
    } catch {
      return;
    }
    const inferMs = performance.now() - inferT0;
    perf.detect.push(inferMs);
    this.detectAccum += inferMs;
    this.detectN++;
    this.opts.onHands(res.landmarks ?? [], res.handedness);
  };

  dispose(): void {
    this.disposed = true;
    this.camRequest++; // invalidate any in-flight enableWebcam()
    this.camStarting = false;
    this._camLive = false;
    this.releaseResources();
  }
}
