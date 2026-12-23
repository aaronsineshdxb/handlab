import { afterEach, describe, expect, it, vi } from "vitest";
import type { HandLandmarker } from "@mediapipe/tasks-vision";
import { MODEL_URL } from "./handAssets";
import { createLandmarker, withTimeout } from "./landmarker";

describe("createLandmarker", () => {
  const fakeFiles = { wasmLoaderPath: "/wasm/loader.js" };
  const fakeLandmarker = { close: vi.fn() } as unknown as HandLandmarker;

  it("uses GPU delegate first and returns usedCpu: false on success", async () => {
    const createFromOptions = vi.fn().mockResolvedValue(fakeLandmarker);

    const res = await createLandmarker(fakeFiles, { createFromOptions });

    expect(res).toEqual({ landmarker: fakeLandmarker, usedCpu: false });
    expect(createFromOptions).toHaveBeenCalledTimes(1);
    expect(createFromOptions).toHaveBeenCalledWith(fakeFiles, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  });

  it("uses custom modelUrl and tries GPU first when forceCpu is false", async () => {
    const createFromOptions = vi.fn().mockResolvedValue(fakeLandmarker);

    const res = await createLandmarker(
      fakeFiles,
      { createFromOptions },
      "/models/gz/hand_landmarker.task",
      { forceCpu: false },
    );

    expect(res).toEqual({ landmarker: fakeLandmarker, usedCpu: false });
    expect(createFromOptions).toHaveBeenCalledTimes(1);
    expect(createFromOptions).toHaveBeenCalledWith(fakeFiles, {
      baseOptions: {
        modelAssetPath: "/models/gz/hand_landmarker.task",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  });

  it("falls back to CPU delegate when GPU creation fails", async () => {
    const createFromOptions = vi
      .fn()
      .mockRejectedValueOnce(new Error("WebGL context lost"))
      .mockResolvedValueOnce(fakeLandmarker);

    const res = await createLandmarker(
      fakeFiles,
      { createFromOptions },
      "/custom/model.task",
    );

    expect(res).toEqual({ landmarker: fakeLandmarker, usedCpu: true });
    expect(createFromOptions).toHaveBeenCalledTimes(2);
    expect(createFromOptions).toHaveBeenNthCalledWith(1, fakeFiles, {
      baseOptions: { modelAssetPath: "/custom/model.task", delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    expect(createFromOptions).toHaveBeenNthCalledWith(2, fakeFiles, {
      baseOptions: { modelAssetPath: "/custom/model.task", delegate: "CPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  });

  it("calls CPU delegate once when forceCpu is true", async () => {
    const createFromOptions = vi.fn().mockResolvedValue(fakeLandmarker);

    const res = await createLandmarker(
      fakeFiles,
      { createFromOptions },
      "/custom/model.task",
      { forceCpu: true },
    );

    expect(res).toEqual({ landmarker: fakeLandmarker, usedCpu: true });
    expect(createFromOptions).toHaveBeenCalledTimes(1);
    expect(createFromOptions).toHaveBeenCalledWith(fakeFiles, {
      baseOptions: { modelAssetPath: "/custom/model.task", delegate: "CPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  });

  it("propagates CPU failure when forceCpu is true without retrying", async () => {
    const createFromOptions = vi
      .fn()
      .mockRejectedValue(new Error("CPU init failed"));

    await expect(
      createLandmarker(fakeFiles, { createFromOptions }, MODEL_URL, {
        forceCpu: true,
      }),
    ).rejects.toThrow("CPU init failed");
    expect(createFromOptions).toHaveBeenCalledTimes(1);
  });

  it("propagates CPU failure when both GPU and CPU fallback fail", async () => {
    const createFromOptions = vi
      .fn()
      .mockRejectedValueOnce(new Error("GPU init failed"))
      .mockRejectedValueOnce(new Error("CPU fallback failed"));

    await expect(
      createLandmarker(fakeFiles, { createFromOptions }),
    ).rejects.toThrow("CPU fallback failed");
    expect(createFromOptions).toHaveBeenCalledTimes(2);
  });
});

describe("withTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves with the inner value when settled before timeout", async () => {
    vi.useFakeTimers();
    const p = new Promise<string>((resolve) => {
      setTimeout(() => resolve("ok"), 500);
    });
    const wrapped = withTimeout(p, 2000, "model load");

    await vi.advanceTimersByTimeAsync(500);
    await expect(wrapped).resolves.toBe("ok");
  });

  it("rejects with a formatted timeout error when the deadline elapses", async () => {
    vi.useFakeTimers();
    const never = new Promise<string>(() => {});
    const wrapped = withTimeout(never, 30000, "model load");
    const assertion = expect(wrapped).rejects.toThrow(
      "model load timed out after 30s",
    );

    await vi.advanceTimersByTimeAsync(30000);
    await assertion;
  });

  it("propagates inner rejections before the deadline", async () => {
    vi.useFakeTimers();
    const p = Promise.reject(new Error("network error"));

    await expect(withTimeout(p, 5000, "wasm backend")).rejects.toThrow(
      "network error",
    );
  });
});
