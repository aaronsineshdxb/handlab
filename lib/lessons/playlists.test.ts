import { describe, expect, it } from "vitest";
import type { Lesson, Progress } from "./types";
import {
  firstLockedIndex,
  isPlaylistComplete,
  PLAYLISTS,
  type Playlist,
} from "./playlists";

const lessons: Lesson[] = [
  { id: "a", title: "A", level: "intro", objectives: [], steps: [] },
  { id: "b", title: "B", level: "intro", objectives: [], steps: [] },
  { id: "c", title: "C", level: "intro", objectives: [], steps: [] },
];

const playlist: Playlist = {
  id: "p",
  title: "Course P",
  lessonIds: ["a", "b", "c"],
};

function progress(id: string, done: boolean): Progress {
  return { lessonId: id, stepIdx: 2, done, score: 1, updatedAt: 1 };
}

describe("playlist unlock gating", () => {
  it("keeps the first lesson unlocked and locks the rest until predecessors are done", () => {
    const empty = {};
    expect(firstLockedIndex(playlist, lessons, empty)).toBe(1);
  });

  it("unlocks lesson i when all previous known lessons are done", () => {
    const progressMap = { a: progress("a", true) };
    expect(firstLockedIndex(playlist, lessons, progressMap)).toBe(2);
  });

  it("treats unknown (unimported) lesson ids as satisfied for gating", () => {
    const withMissing: Playlist = { ...playlist, lessonIds: ["ghost", "a"] };
    const empty = {};
    expect(firstLockedIndex(withMissing, lessons, empty)).toBe(2);
  });

  it("completes when every known lesson is done", () => {
    const all = {
      a: progress("a", true),
      b: progress("b", true),
      c: progress("c", true),
    };
    expect(isPlaylistComplete(playlist, lessons, all)).toBe(true);
    expect(
      isPlaylistComplete(playlist, lessons, { a: progress("a", true) }),
    ).toBe(false);
  });

  it("built-in playlists reference seeded lesson ids", () => {
    for (const p of PLAYLISTS) {
      expect(p.lessonIds.length).toBeGreaterThan(0);
    }
  });
});
