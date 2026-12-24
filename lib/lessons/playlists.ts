import type { Lesson, Progress, SubjectDomain } from "./types";

/** An ordered course: lessons unlock in sequence (a lesson becomes
 *  available when the previous one is done) and the playlist earns its
 *  badge when every lesson in it is done. */
export interface Playlist {
  id: string;
  title: string;
  domain?: SubjectDomain;
  lessonIds: string[];
}

export const PLAYLISTS: Playlist[] = [
  {
    id: "geometry-core",
    title: "Geometry Core",
    domain: "geometry",
    lessonIds: ["shapes-101", "measure-lines"],
  },
  {
    id: "geometry-advanced",
    title: "Geometry Advanced",
    domain: "geometry",
    lessonIds: ["volume-adv", "angles-adv", "estimate-1"],
  },
];

/**
 * Courses gate on the lessons actually present in `lessons`: a lesson id a
 * student hasn't imported is skipped for unlocking (treated as satisfied)
 * so an imported playlist referencing optional custom lessons never hard-
 * locks. Returns the index of the first locked lesson, or lessonIds.length
 * when everything is unlocked.
 */
export function firstLockedIndex(
  playlist: Playlist,
  lessons: readonly Lesson[],
  progress: Record<string, Progress>,
): number {
  const known = new Set(lessons.map(({ id }) => id));
  for (let i = 1; i < playlist.lessonIds.length; i++) {
    const prevId = playlist.lessonIds[i - 1]!;
    if (!known.has(prevId)) continue;
    if (!progress[prevId]?.done) return i;
  }
  return playlist.lessonIds.length;
}

export function isPlaylistComplete(
  playlist: Playlist,
  lessons: readonly Lesson[],
  progress: Record<string, Progress>,
): boolean {
  const known = new Set(lessons.map(({ id }) => id));
  return playlist.lessonIds.every(
    (id) => !known.has(id) || progress[id]?.done === true,
  );
}
