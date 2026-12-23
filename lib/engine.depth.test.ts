import { describe, expect, it, vi } from "vitest";
import { HandLabEngine } from "./engine";

type StatusListener = (
  status: "idle" | "loading" | "live" | "error",
  detail?: string,
) => void;

describe("HandLabEngine.attachDepthListener", () => {
  it("fires live and error toasts without calling emit()", () => {
    let captured: StatusListener | null = null;
    const setStatusListener = vi.fn((cb: StatusListener) => {
      captured = cb;
    });
    const toast = vi.fn();
    const emit = vi.fn();

    const fake = {
      depthListenerAttached: false,
      disposed: false,
      mono: { setStatusListener },
      toast,
      emit,
    };

    HandLabEngine.prototype["attachDepthListener"].call(fake);
    // Calling a second time is a no-op.
    HandLabEngine.prototype["attachDepthListener"].call(fake);
    expect(setStatusListener).toHaveBeenCalledTimes(1);
    expect(captured).not.toBeNull();

    captured!("loading", "fetching weights");
    expect(toast).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();

    captured!("live");
    expect(toast).toHaveBeenCalledWith("depth AI live — push hand in/out");
    expect(emit).not.toHaveBeenCalled();

    captured!("error", "WebGPU unavailable");
    expect(toast).toHaveBeenCalledWith("depth AI failed: WebGPU unavailable");
    expect(emit).not.toHaveBeenCalled();

    fake.disposed = true;
    captured!("live");
    captured!("error", "ignored");
    expect(toast).toHaveBeenCalledTimes(2);
    expect(emit).not.toHaveBeenCalled();
  });
});
