/**
 * Centralized plain-language error mapper for all HandLab routes (`/`, `/vr`,
 * `/teacher`, and `app/error.tsx`). Translates raw browser DOMExceptions,
 * WebGL context loss, classroom HTTP errors, and unhandled runtime crashes
 * into consistent, actionable user guidance.
 */

export {
  mapClassroomError,
  type MappedClassroomError,
} from "./classroom/errorMessages";

export interface MappedError {
  title: string;
  message: string;
  recovery?: string;
  retryable?: boolean;
}

function readErrorName(err: unknown): string {
  if (err && typeof err === "object" && "name" in err) {
    return String((err as { name?: unknown }).name ?? "");
  }
  return "";
}

function readErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message?: unknown }).message ?? "");
  }
  if (typeof err === "string") return err;
  return "";
}

/**
 * Map browser webcam DOMExceptions, MediaPipe startup timeouts, and camera
 * disconnect events to plain-language guidance.
 */
export function mapCameraError(
  err: unknown,
  context: "start" | "restart" | "disconnected" = "start",
): MappedError {
  if (context === "disconnected") {
    return {
      title: "Camera disconnected",
      message: "Your camera disconnected and input switched back to mouse.",
      recovery:
        "Reconnect your webcam and click Retry, or keep using mouse and keyboard.",
    };
  }

  const name = readErrorName(err);
  const raw = readErrorMessage(err).toLowerCase();
  const restartPrefix =
    context === "restart"
      ? "Couldn't restart the camera; keeping your previous stream active. "
      : "";

  if (
    name === "NotAllowedError" ||
    name === "PermissionDeniedError" ||
    raw.includes("permission denied") ||
    raw.includes("permission dismissed") ||
    raw.includes("not allowed")
  ) {
    return {
      title: "Camera access blocked",
      message: `${restartPrefix}Camera permission was denied.`,
      recovery:
        "Allow camera access in your browser's address bar, then click Retry.",
    };
  }

  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    raw.includes("requested device not found") ||
    raw.includes("no camera")
  ) {
    return {
      title: "No camera detected",
      message: `${restartPrefix}No webcam was found on this device.`,
      recovery:
        "Connect a camera and click Retry, or continue with mouse and keyboard.",
    };
  }

  if (
    name === "NotReadableError" ||
    name === "TrackStartError" ||
    raw.includes("could not start video source") ||
    raw.includes("in use")
  ) {
    return {
      title: "Camera busy",
      message: `${restartPrefix}Your camera is currently in use by another app.`,
      recovery:
        "Close other video apps or browser tabs using the camera, then click Retry.",
    };
  }

  if (
    name === "OverconstrainedError" ||
    name === "ConstraintNotSatisfiedError"
  ) {
    return {
      title: "Camera settings unsupported",
      message: `${restartPrefix}Your camera couldn't match the requested video settings.`,
      recovery: "Click Retry or continue using mouse and keyboard controls.",
    };
  }

  if (
    name === "SecurityError" ||
    raw.includes("https") ||
    raw.includes("secure context") ||
    raw.includes("getusermedia")
  ) {
    return {
      title: "Secure connection required",
      message: `${restartPrefix}Camera access requires HTTPS or localhost.`,
      recovery: "Open HandLab over a secure HTTPS URL, then click Retry.",
    };
  }

  if (name === "AbortError" || raw.includes("timed out")) {
    return {
      title: "Hand tracking timed out",
      message: `${restartPrefix}Loading the camera or hand-tracking model took too long.`,
      recovery:
        "Check your connection and click Retry, or continue with mouse and keyboard.",
    };
  }

  return {
    title: "Hand tracking unavailable",
    message: `${restartPrefix}Hand tracking couldn't start right now.`,
    recovery:
      "Check your camera and connection, then click Retry. Mouse and keyboard still work.",
  };
}

/** Map Depth Anything V2 worker/model failures to plain-language guidance. */
export function mapDepthError(detail?: unknown): MappedError {
  const raw = readErrorMessage(detail).toLowerCase();
  if (raw.includes("unsupported") || raw.includes("simd")) {
    return {
      title: "Depth AI unavailable",
      message:
        "Depth AI isn't supported on this browser. Using palm-size depth instead.",
      recovery: "You can keep tracking with palm-size depth.",
      retryable: false,
    };
  }
  return {
    title: "Depth AI couldn't start",
    message:
      "Depth AI failed to load. Using palm-size depth estimation instead.",
    recovery: "Click Retry to try loading Depth AI again.",
    retryable: true,
  };
}

/** Map WebGL context loss or initialization failures. */
export function mapWebGLError(err?: unknown): MappedError {
  const raw = readErrorMessage(err).toLowerCase();
  if (raw.includes("context") && raw.includes("lost")) {
    return {
      title: "3D graphics paused",
      message: "The 3D graphics (WebGL) context was lost.",
      recovery:
        "Click Retry to reload the workspace with a fresh graphics context.",
    };
  }
  return {
    title: "3D graphics unavailable",
    message: "The 3D workspace couldn't initialize WebGL graphics.",
    recovery: "Click Retry to reload, or return to the desktop lab.",
  };
}

/**
 * Map unhandled runtime errors for `app/error.tsx`. Never exposes raw
 * `error.message` or stack traces to end users.
 */
export function mapRuntimeError(err: unknown): MappedError {
  const name = readErrorName(err);
  const raw = readErrorMessage(err).toLowerCase();

  if (
    name === "ChunkLoadError" ||
    raw.includes("loading chunk") ||
    raw.includes("failed to fetch dynamically imported module")
  ) {
    return {
      title: "Workspace update needed",
      message: "A required workspace file couldn't be loaded.",
      recovery:
        "Click Try again to reload the latest version, or head back to the lab.",
    };
  }

  if (raw.includes("webgl") || raw.includes("context lost")) {
    return {
      title: "Graphics context interrupted",
      message: "The 3D graphics engine lost its connection to your GPU.",
      recovery:
        "Click Try again to restart the workspace, or head back to the lab.",
    };
  }

  return {
    title: "Workspace paused",
    message: "Something unexpected interrupted this page.",
    recovery:
      "Click Try again to recover your workspace, or return to the main lab.",
  };
}
