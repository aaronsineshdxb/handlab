import type { ClassState } from "./types";

/**
 * Roster export as CSV.
 *
 * Student names are attacker-controlled (anyone with the class code can
 * join), so every cell is escaped: quotes/commas/newlines for CSV, and a
 * leading apostrophe for cells that a spreadsheet would evaluate as a
 * formula ("=HYPERLINK(...)", "+cmd", "-2+3", "@SUM"). Without that, opening
 * the export in Excel / Numbers / Sheets executes the student's payload.
 */
export function rosterCsv(state: ClassState): string {
  const esc = (v: string | number | boolean): string => {
    let s = String(v);
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    s = s.replace(/([\r\n]+)([=+\-@\t])/g, "$1'$2");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lessonId = state.lesson?.id ?? "";
  const header = "name,lesson,step,done,score,hints,updated";
  const rows = state.students.map((st) => {
    const p = Object.hasOwn(st.progress, lessonId)
      ? st.progress[lessonId]
      : undefined;
    return [
      st.name,
      lessonId,
      p ? p.stepIdx + 1 : 0,
      p ? p.done : false,
      p ? p.score : 0,
      p?.hintsUsed ?? 0,
      new Date(p?.updatedAt ?? st.updatedAt).toISOString(),
    ]
      .map(esc)
      .join(",");
  });
  return [header, ...rows].join("\n");
}
