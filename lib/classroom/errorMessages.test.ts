import { describe, expect, it } from "vitest";
import { mapClassroomError } from "./errorMessages";

describe("mapClassroomError", () => {
  it("keeps the server's reason when it refuses a request", () => {
    const err = Object.assign(new Error("lesson too large"), { status: 413 });
    expect(mapClassroomError(err)).toMatchObject({
      message: "lesson too large",
      stopPolling: false,
    });
    expect(mapClassroomError(new TypeError("fetch failed")).message).toBe(
      "Couldn't reach the classroom server.",
    );
  });
});
