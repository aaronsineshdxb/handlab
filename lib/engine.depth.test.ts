import { describe, expect, it, vi } from "vitest";
import { HandLabEngine } from "./engine";

type StatusListener = (
  status: "off" | "loading" | "live" | "error",
  detail?: string,
) => void;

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
