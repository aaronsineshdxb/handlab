import { describe, expect, it } from "vitest";
import { DEPTH_UNSUPPORTED_ERROR } from "./depth/runtime";
import {
  mapCameraError,
  mapClassroomError,
  mapDepthError,
  mapRuntimeError,
  mapWebGLError,
} from "./errorMessages";

describe("errorMessages", () => {
  it("maps camera DOMExceptions to plain-language guidance", () => {
    const denied = Object.assign(new Error("Permission denied"), {
      name: "NotAllowedError",
    });
    expect(mapCameraError(denied).message).toContain("permission");
    expect(mapCameraError(denied).recovery).toContain("Retry");

    const missing = Object.assign(new Error("Requested device not found"), {
      name: "NotFoundError",
    });
    expect(mapCameraError(missing).message).toContain("No webcam");

    const busy = Object.assign(new Error("Could not start video source"), {
      name: "NotReadableError",
    });
    expect(mapCameraError(busy).message).toContain("another app");

    const timeout = new Error("model load timed out after 30000ms");
    expect(mapCameraError(timeout).message).toContain("too long");

    const disconnected = mapCameraError(new Error("ended"), "disconnected");
    expect(disconnected.message).toContain("disconnected");
    expect(disconnected.recovery).toContain("Retry");
  });

  it("maps Depth AI and WebGL failures cleanly", () => {
    const depth = mapDepthError("worker crashed");
    expect(depth.message).toContain("palm-size depth");
    expect(depth.recovery).toContain("Retry");
    expect(depth.retryable).toBe(true);

    const unsupported = mapDepthError(DEPTH_UNSUPPORTED_ERROR);
    expect(unsupported.message).toContain("palm-size depth");
    expect(unsupported.retryable).toBe(false);

    const webgl = mapWebGLError("The GPU (WebGL) context was lost");
    expect(webgl.message).toContain("WebGL");
    expect(webgl.recovery).toContain("Retry");
  });

  it("marks HTTP 404 and 401 classroom errors as stopPolling", () => {
    const e404 = Object.assign(new Error("class not found"), { status: 404 });
    const m404 = mapClassroomError(e404);
    expect(m404.stopPolling).toBe(true);
    expect(m404.recovery).toContain("Start a new class");

    const e401 = Object.assign(new Error("unauthorized"), { status: 401 });
    const m401 = mapClassroomError(e401);
    expect(m401.stopPolling).toBe(true);

    const e500 = Object.assign(new Error("internal error"), { status: 500 });
    expect(mapClassroomError(e500).stopPolling).toBe(false);

    const net = new Error("Failed to fetch");
    expect(mapClassroomError(net).stopPolling).toBe(false);
  });

  it("maps runtime errors without leaking raw exception text", () => {
    const raw = new Error(
      "TypeError: Cannot read properties of undefined (reading 'foo')",
    );
    const mapped = mapRuntimeError(raw);
    expect(mapped.title).not.toContain("500");
    expect(mapped.message).not.toContain("Cannot read properties");
    expect(mapped.recovery).toContain("Try again");

    const chunk = Object.assign(new Error("Loading chunk 42 failed"), {
      name: "ChunkLoadError",
    });
    expect(mapRuntimeError(chunk).title).toBe("Workspace update needed");
  });
});
