import {
  MIN_CONFIDENCE,
  MONO_GAIN,
  clampDepth,
  freshness,
  sampleTip,
  tipZ,
} from "./fusion";
import {
  DA_V2_MODEL_ID,
  DEPTH_BYTES,
  DEPTH_ENV_OVERRIDES,
  DEPTH_LOCAL_MODEL_GZ_PATH,
  DEPTH_LOCAL_MODEL_PATH,
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
  supportsWasmSimd,
} from "./config";
import { packDepth, type DepthEstimator } from "./inferFrame";
import {
  DEPTH_UNSUPPORTED_ERROR,
  hasWebGPU,
  loadDepthEstimator,
  type DepthWorkerOutMsg,
} from "./runtime";
import type { DepthProvider, DepthSample } from "./types";
import {
  isConstrainedDevice,
  pickDepthDtype,
  readDeviceSignals,
  type DepthDtype,
} from "../caps";

export {
  DA_V2_MODEL_ID,
  DEPTH_ENV_OVERRIDES,
  DEPTH_LOCAL_MODEL_GZ_PATH,
  DEPTH_LOCAL_MODEL_PATH,
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
  supportsWasmSimd,
};

/**
 * Depth Anything V2 monocular depth provider (Transformers.js, in-browser).
 *
 * - Model: onnx-community/depth-anything-v2-small, WebGPU/q4f16 (~19MB) or
 *   WASM/q8 (~27MB) chosen by lib/caps.ts — vendored under /public/models.
 * - Runs on a compact 192px-wide crop in a dedicated Web Worker with
 *   backpressure-driven scheduling (up to ~8fps on WebGPU, back-to-back on
 *   WASM without queuing stale ImageBitmaps).
 * - Output is RELATIVE depth (bigger predicted_depth = nearer). sample()
 *   reports a scale-invariant fingertip z-score delta vs an adaptively
 *   stabilized anchor, mapped to palm-equivalent cursor units.
 */

const INFER_W = 192;
const MIN_INTERVAL_MS = 120; // ~8.3fps cap on fast WebGPU; 0ms idle gap on slower WASM
const IDLE_RETRY_MS = 120; // retry cadence while waiting for video frames or after transient errors
// Consecutive failed inferences tolerated before depth reports "error". A
// persistent failure used to retry at IDLE_RETRY_MS forever behind a "live"
// status, so a worker whose every inference threw looked healthy.
const MAX_INFER_ERRORS = 3;

export type DepthStatus = "off" | "loading" | "live" | "error";

interface DepthMap {
  data: Float32Array;
  w: number;
  h: number;
  t: number;
  median: number;
  std: number;
}

export class DepthAnythingV2Provider implements DepthProvider {
  readonly id = "monocular" as const;
  readonly kind = "estimated" as const;
  readonly label = "Depth Anything V2 (monocular)";

  status: DepthStatus = "off";
  detail = "";
  fps = 0;

  private video: HTMLVideoElement | null = null;
  private estimator: DepthEstimator | null = null;
  private map: DepthMap | null = null;
  private anchorZ: number | null = null;
  private anchorSamples = 0;
  private lastSampledMapT = 0;
  private running = false;
  private paused = false;
  private inFlight = false;
  private lastInferStart = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private scratch: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;
  private directBitmapResize = true;
  private infers = 0;
  private inferErrors = 0;
  private fpsT0 = 0;
  private onStatus: ((s: DepthStatus, detail: string) => void) | null = null;
  private worker: Worker | null = null;
  private pendingWorker: Worker | null = null;

  setStatusListener(fn: (s: DepthStatus, detail: string) => void): void {
    this.onStatus = fn;
  }

  private setStatus(s: DepthStatus, detail = ""): void {
    this.status = s;
    this.detail = detail;
    this.onStatus?.(s, detail);
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running || this.paused) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(this.loop, Math.max(0, delayMs));
  }

  /** Spawn the worker and wait for pipeline load. false → inline fallback. */
  private tryWorker(webgpu: boolean, dtype: DepthDtype): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let w: Worker;
      try {
        w = new Worker(
          new URL("../../workers/depth.worker.ts", import.meta.url),
        );
      } catch {
        resolve(false);
        return;
      }
      this.pendingWorker = w;
      let settled = false;
      const done = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        if (this.pendingWorker === w) this.pendingWorker = null;
        resolve(ok);
      };
      const bail = (err: unknown): void => {
        w.terminate();
        done(false);
        console.warn("depth worker failed, using main thread:", err);
      };
      const timeout = setTimeout(
        () => bail(new Error("depth worker init timed out")),
        120000,
      );
      w.onmessage = (e: MessageEvent) => {
        const m = e.data as DepthWorkerOutMsg;
        if (m.type === "ready") {
          clearTimeout(timeout);
          if (!this.running) {
            w.terminate();
            done(false);
            return;
          }
          this.worker = w;
          w.onmessage = (e2: MessageEvent) => this.onWorkerMsg(e2);
          w.onerror = () => {
            this.inFlight = false;
            this.worker = null;
            w.terminate();
            if (this.running) {
              this.running = false;
              this.setStatus("error", "depth worker crashed");
            }
          };
          done(true);
        } else if (m.type === "error") {
          clearTimeout(timeout);
          bail(new Error(m.msg));
        }
      };
      w.onerror = () => {
        clearTimeout(timeout);
        w.terminate();
        done(false);
      };
      w.postMessage({ type: "init", webgpu, dtype });
    });
  }

  /**
   * One inference failed. Returns false once the failures are persistent: the
   * provider then stops and reports "error" with the reason, and the cursor
   * falls back to the palm-size depth baseline (sample() returns null).
   */
  private onInferFailed(err: unknown): boolean {
    if (++this.inferErrors < MAX_INFER_ERRORS) return true;
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.worker?.terminate();
    this.worker = null;
    this.estimator = null;
    this.map = null;
    this.resetAnchor();
    const msg = err instanceof Error ? err.message : String(err);
    this.setStatus("error", `inference failed: ${msg}`.slice(0, 120));
    return false;
  }

  private onWorkerMsg(e: MessageEvent): void {
    const m = e.data as DepthWorkerOutMsg;
    if (m.type === "inferError") {
      this.inFlight = false;
      if (this.onInferFailed(new Error(m.msg)) && !this.paused) {
        this.scheduleNext(IDLE_RETRY_MS);
      }
      return;
    }
    if (m.type !== "map") return;
    this.inFlight = false;
    this.inferErrors = 0;
    const now = performance.now();
    this.map = {
      data: m.data,
      w: m.w,
      h: m.h,
      t: now,
      median: m.median,
      std: m.std,
    };
    this.infers++;
    if (this.infers % 8 === 1) this.fpsT0 = now;
    else if (this.infers % 8 === 0 && this.fpsT0 > 0)
      this.fps = 8000 / Math.max(1, now - this.fpsT0);
    if (!this.paused) {
      const elapsed = now - this.lastInferStart;
      this.scheduleNext(Math.max(0, MIN_INTERVAL_MS - elapsed));
    }
  }

  async start(video: HTMLVideoElement): Promise<void> {
    if (this.running) return;
    if (isConstrainedDevice(readDeviceSignals())) {
      return;
    }
    this.running = true;
    this.video = video;
    const webgpu = await hasWebGPU();
    if (!this.running) return;
    if (!webgpu && !supportsWasmSimd()) {
      this.running = false;
      this.setStatus("error", DEPTH_UNSUPPORTED_ERROR);
      return;
    }
    const dtype = pickDepthDtype({
      hasWebGPU: webgpu,
      constrained: isConstrainedDevice(readDeviceSignals()),
    });
    this.setStatus("loading", `loading depth model (${DEPTH_BYTES[dtype]})…`);
    if (await this.tryWorker(webgpu, dtype)) {
      if (!this.running) {
        this.worker?.terminate();
        this.worker = null;
        return;
      }
      this.setStatus("live", "depth v2 live");
      if (!this.paused) void this.loop();
      return;
    }
    if (!this.running) return;
    try {
      const { estimator: est } = await loadDepthEstimator({
        webgpu,
        dtype,
        onFallbackToWasm: () => {
          if (this.running) {
            this.setStatus(
              "loading",
              `loading depth model (${DEPTH_BYTES.q8})…`,
            );
          }
        },
      });
      if (!this.running) return;
      this.estimator = est;
      this.setStatus("live", "depth v2 live");
      if (!this.paused) void this.loop();
    } catch (err) {
      this.running = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus("error", msg.slice(0, 120));
    }
  }

  private loop = async (): Promise<void> => {
    this.timer = undefined;
    if (!this.running || this.paused || this.inFlight) return;
    let dispatchedToWorker = false;
    try {
      dispatchedToWorker = await this.inferOnce();
    } catch (err) {
      this.inFlight = false;
      if (!this.onInferFailed(err)) return;
    }
    if (!this.running || this.paused) return;
    if (!dispatchedToWorker) {
      const elapsed = performance.now() - this.lastInferStart;
      this.scheduleNext(
        this.lastInferStart > 0
          ? Math.max(0, MIN_INTERVAL_MS - elapsed)
          : IDLE_RETRY_MS,
      );
    }
  };

  setPaused(paused: boolean): void {
    const wasPaused = this.paused;
    this.paused = paused;
    if (paused) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
      return;
    }
    if (
      wasPaused &&
      this.running &&
      this.status === "live" &&
      !this.inFlight &&
      !this.timer
    ) {
      this.scheduleNext(0);
    }
  }

  private drawToScratch(
    video: HTMLVideoElement,
    w: number,
    h: number,
  ): HTMLCanvasElement | null {
    if (!this.scratch) {
      this.scratch = document.createElement("canvas");
      this.scratchCtx = this.scratch.getContext("2d", {
        willReadFrequently: true,
      });
      if (!this.scratchCtx) {
        this.scratch = null;
        return null;
      }
    }
    if (this.scratch.width !== w || this.scratch.height !== h) {
      this.scratch.width = w;
      this.scratch.height = h;
    }
    const g = this.scratchCtx;
    if (!g) return null;
    g.drawImage(video, 0, 0, w, h);
    return this.scratch;
  }

  /** Returns true when a frame was posted to the worker (reply reschedules). */
  private async inferOnce(): Promise<boolean> {
    const video = this.video;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return false;
    const scale = INFER_W / video.videoWidth;
    const w = INFER_W;
    const h = Math.max(16, Math.round(video.videoHeight * scale));
    this.lastInferStart = performance.now();
    if (this.worker) {
      this.inFlight = true;
      let bmp: ImageBitmap;
      if (this.directBitmapResize) {
        try {
          bmp = await createImageBitmap(video, {
            resizeWidth: w,
            resizeHeight: h,
            resizeQuality: "low",
          });
        } catch {
          if (!this.worker || !this.running || this.paused) {
            this.inFlight = false;
            return false;
          }
          // Older browsers may reject resize options; fall back to scratch
          // canvas for the remainder of the session.
          this.directBitmapResize = false;
          const scratch = this.drawToScratch(video, w, h);
          if (!scratch) {
            this.inFlight = false;
            return false;
          }
          bmp = await createImageBitmap(scratch);
        }
      } else {
        const scratch = this.drawToScratch(video, w, h);
        if (!scratch) {
          this.inFlight = false;
          return false;
        }
        bmp = await createImageBitmap(scratch);
      }
      if (!this.worker || !this.running || this.paused) {
        bmp.close();
        this.inFlight = false;
        return false;
      }
      this.worker.postMessage({ type: "infer", bitmap: bmp }, [bmp]);
      return true;
    }
    const est = this.estimator;
    if (!est) return false;
    const scratch = this.drawToScratch(video, w, h);
    if (!scratch) return false;
    this.inFlight = true;
    try {
      this.map = { ...packDepth(await est(scratch)), t: performance.now() };
      this.inferErrors = 0;
      this.infers++;
      if (this.infers % 8 === 1) this.fpsT0 = this.map.t;
      else if (this.infers % 8 === 0 && this.fpsT0 > 0)
        this.fps = 8000 / Math.max(1, this.map.t - this.fpsT0);
    } finally {
      this.inFlight = false;
    }
    return false;
  }

  resetAnchor(clearMap = false): void {
    this.anchorZ = null;
    this.anchorSamples = 0;
    this.lastSampledMapT = 0;
    if (clearMap) this.map = null;
  }

  sample(u: number, v: number): DepthSample | null {
    const map = this.map;
    if (!map || this.status !== "live") return null;
    if (!(map.std > 1e-9)) return null; // degenerate flat map
    const conf = freshness(performance.now(), map.t);
    if (conf < MIN_CONFIDENCE) {
      this.map = null;
      return null;
    }
    const tip = sampleTip(map.data, map.w, map.h, u, v, map.median);
    const z = tipZ(tip, map.median, map.std);
    if (this.anchorZ === null) {
      this.anchorZ = z; // auto-anchor on first sample
      this.anchorSamples = 1;
      this.lastSampledMapT = map.t;
      return { dzMeters: 0, confidence: conf, source: "monocular" };
    }
    // Fast initial anchor stabilization over the first 3 depth maps,
    // followed by a very gentle drift so resting depth stays centered.
    if (map.t !== this.lastSampledMapT) {
      this.lastSampledMapT = map.t;
      this.anchorSamples++;
      const alpha = this.anchorSamples <= 3 ? 0.45 : 0.006;
      this.anchorZ += (z - this.anchorZ) * alpha;
    }
    return {
      dzMeters: clampDepth((z - this.anchorZ) * MONO_GAIN),
      confidence: conf,
      source: "monocular",
    };
  }

  stop(): void {
    this.running = false;
    this.inFlight = false;
    this.inferErrors = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.estimator = null;
    this.pendingWorker?.terminate();
    this.pendingWorker = null;
    this.worker?.terminate();
    this.worker = null;
    this.map = null;
    this.anchorZ = null;
    this.anchorSamples = 0;
    this.lastSampledMapT = 0;
    this.video = null;
    this.scratch = null;
    this.scratchCtx = null;
    this.directBitmapResize = true;
    this.setStatus("off", "");
  }
}
