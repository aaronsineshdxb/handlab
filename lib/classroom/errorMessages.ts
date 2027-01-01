export interface MappedClassroomError {
  message: string;
  recovery?: string;
  /** True when polling should stop permanently (e.g. HTTP 404 or 401). */
  stopPolling: boolean;
}

function readErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === "object" && "status" in err) {
    const s = (err as { status?: unknown }).status;
    if (typeof s === "number" && Number.isFinite(s)) return s;
  }
  return undefined;
}

/** Map classroom HTTP/network errors for `/teacher`. */
export function mapClassroomError(err: unknown): MappedClassroomError {
  const status = readErrorStatus(err);
  if (status === 404) {
    return {
      message: "This class session is no longer active on the server.",
      recovery: "Start a new class to get a fresh code.",
      stopPolling: true,
    };
  }
  if (status === 401) {
    return {
      message: "This teacher desk is no longer authorized for that class.",
      recovery: "Start a new class to reconnect.",
      stopPolling: true,
    };
  }
  if (status === 403) {
    return {
      message: "The host passcode wasn't accepted.",
      recovery: "Check the server terminal or HANDLAB_HOST_SECRET and retry.",
      stopPolling: false,
    };
  }
  if (status === 429) {
    return {
      message: "Too many requests — wait a moment and try again.",
      stopPolling: false,
    };
  }
  if (status !== undefined && status >= 500) {
    return {
      message: "The classroom server hit an error.",
      recovery: "Keep this page open to retry automatically.",
      stopPolling: false,
    };
  }
  // Any other refusal (e.g. a lesson that failed validation) explains itself.
  if (status !== undefined && err instanceof Error) {
    return {
      message: err.message,
      stopPolling: false,
    };
  }
  return {
    message: "Couldn't reach the classroom server.",
    recovery: "Check that the server is running; it will retry automatically.",
    stopPolling: false,
  };
}
