/**
 * Unified lazy runtime factory for opt-in webcam hand tracking, skeleton
 * preview, two-hand pinch scaling, palm/monocular depth estimation, and
 * worker-backed MediaPipe inference.
 *
 * Loaded on demand by HandLabEngine.enableWebcam() so mouse and touch visitors
 * never download or parse webcam/depth code during initial page startup.
 */
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { fuseDepth } from "./depth/fusion";
import { DepthAnythingV2Provider } from "./depth/monocular";
import { PalmDepthProvider } from "./depth/palm";
import {
  HandCameraPipeline,
  type CamErrorContext,
  type CamStage,
  type CamState,
} from "./handPipeline";
import { HandSkeletonRenderer } from "./handSkeleton";
import { createWorkerTracker, type TrackerFactory } from "./handTracker";
import {
  TwoHandScaleController,
  clampedUniformScale,
  nextPinchState,
} from "./twoHandScale";

export {
  DepthAnythingV2Provider,
  HandCameraPipeline,
  HandSkeletonRenderer,
  PalmDepthProvider,
  TwoHandScaleController,
  clampedUniformScale,
  createWorkerTracker,
  fuseDepth,
  nextPinchState,
};

export interface HandTrackingRuntimeHooks<TTarget> {
  video: HTMLVideoElement;
  skel: HTMLCanvasElement;
  isIPad: boolean;
  trackerFactory?: TrackerFactory;
  getAccentColor: () => number;
  setHudText: (id: "t-model" | "t-fps" | "t-detect", text: string) => void;
  emitCam: (state: CamState) => void;
  onCamStage: (stage: CamStage) => void;
  onCamError: (error: unknown, context: CamErrorContext) => void;
  toast: (msg: string) => void;
  onAnnounce?: (msg: string, politeness?: "polite" | "assertive") => void;
  onHands: (
    hands: NormalizedLandmark[][],
    handednesses?: { categoryName?: string }[][],
  ) => void;
  onHandLost: () => void;
  onCamLive: () => void;
  onCamLost: () => void;
  scale: {
    pickTarget: () => TTarget | null;
    isTargetAlive: (target: TTarget) => boolean;
    captureStart: (target: TTarget) => [number, number, number];
    applyScale: (target: TTarget, scaled: [number, number, number]) => void;
    onStart: () => void;
    onEnd: (factor: number, target: TTarget) => void;
  };
}

export interface HandTrackingRuntimeInstance<TTarget> {
  palm: PalmDepthProvider;
  mono: DepthAnythingV2Provider;
  scaleCtrl: TwoHandScaleController<TTarget, [number, number, number]>;
  skelRenderer: HandSkeletonRenderer;
  pipeline: HandCameraPipeline;
  fuseDepth: typeof fuseDepth;
  nextPinchState: typeof nextPinchState;
}

export function createHandTrackingRuntime<TTarget>(
  hooks: HandTrackingRuntimeHooks<TTarget>,
): HandTrackingRuntimeInstance<TTarget> {
  const palm = new PalmDepthProvider();
  const mono = new DepthAnythingV2Provider();
  const scaleCtrl = new TwoHandScaleController<
    TTarget,
    [number, number, number]
  >({
    pickTarget: hooks.scale.pickTarget,
    isTargetAlive: hooks.scale.isTargetAlive,
    captureStart: hooks.scale.captureStart,
    applyScale: (t, start, factor) => {
      hooks.scale.applyScale(t, clampedUniformScale(start, factor));
    },
    onStart: () => {
      hooks.scale.onStart();
      hooks.toast("scaling — spread to enlarge, close to shrink");
      hooks.onAnnounce?.("Scaling started", "polite");
    },
    onEnd: (t, factor) => {
      hooks.scale.onEnd(factor, t);
      hooks.toast(`scaled x${factor.toFixed(2)}`);
      hooks.onAnnounce?.(`Scaled ${factor.toFixed(2)} times`, "polite");
    },
  });
  const skelRenderer = new HandSkeletonRenderer({
    canvas: hooks.skel,
    video: hooks.video,
    observeResize: true,
    hashSkip: true,
    defer: true,
    getAccentColor: hooks.getAccentColor,
  });
  const trackerFactory =
    hooks.trackerFactory !== undefined
      ? hooks.trackerFactory
      : () => createWorkerTracker();
  const pipeline = new HandCameraPipeline({
    video: hooks.video,
    trackerFactory,
    frameRate: { ideal: hooks.isIPad ? 20 : 30, max: hooks.isIPad ? 24 : 30 },
    inlineDelegate: "gpu-first",
    modelLiveLabel: (usedCpu) =>
      usedCpu ? "hand model: live (cpu)" : "hand model: live",
    liveToast: "webcam live — move your index finger",
    fpsSuffix: " fps",
    setHudText: hooks.setHudText,
    emitCam: hooks.emitCam,
    onCamStage: hooks.onCamStage,
    onCamError: hooks.onCamError,
    toast: hooks.toast,
    onHands: hooks.onHands,
    onHandLost: hooks.onHandLost,
    onCamLive: hooks.onCamLive,
    onCamLost: hooks.onCamLost,
  });

  return {
    palm,
    mono,
    scaleCtrl,
    skelRenderer,
    pipeline,
    fuseDepth,
    nextPinchState,
  };
}

export type HandTrackingRuntimeModule = typeof import("./handTrackingRuntime");
