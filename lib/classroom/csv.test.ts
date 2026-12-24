import { describe, expect, it } from "vitest";
import { rosterCsv } from "./csv";
import type { ClassState } from "./types";

const state = (name: string): ClassState => ({
  code: "ABCDE",
  closed: false,
  createdAt: 0,
  lesson: { id: "math-1", title: "Math 1" },
  students: [
    {
      id: "abcd1234abcd",
      name,
      joinedAt: 0,
      updatedAt: 0,
      progress: {},
    },
  ],
});

describe("roster CSV export", () => {
  it("keeps a formula cell as text", () => {
    // Student names are attacker-controlled: a name starting with = is
    // evaluated as a formula when the teacher opens the export.
    const csv = rosterCsv(state('=HYPERLINK("http://x","click")'));
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/^name,.*\n=/m);
  });

  it("neutralises the other formula starters", () => {
    for (const name of ["+1+1", "-2+3", "@SUM(A1)"]) {
      expect(rosterCsv(state(name))).toContain(`'${name}`);
    }
  });

  it("quotes names that contain separators", () => {
    const csv = rosterCsv(state('Ada, "Countess"'));
    expect(csv).toContain('"Ada, ""Countess"""');
  });

  it("leaves ordinary names alone", () => {
    // The name is the first column, so it starts the data row.
    expect(rosterCsv(state("Ada"))).toContain("\nAda,math-1,");
  });

  it("produces identical CSV output for unfiltered vs assigned-lesson projected state", () => {
    const ts = 1700000000000;
    const assignedProgress = {
      lessonId: "math-1",
      stepIdx: 2,
      done: true,
      score: 0.95,
      updatedAt: ts + 5000,
      hintsUsed: 1,
    };
    const unfiltered: ClassState = {
      code: "ABCDE",
      closed: false,
      createdAt: ts,
      lesson: { id: "math-1", title: "Math 1" },
      students: [
        {
          id: "stu00000001",
          name: "Ada",
          joinedAt: ts,
          updatedAt: ts + 5000,
          progress: {
            "math-1": assignedProgress,
            "old-lesson-1": {
              lessonId: "old-lesson-1",
              stepIdx: 4,
              done: true,
              score: 1,
              updatedAt: ts - 1000,
              hintsUsed: 3,
            },
            "old-lesson-2": {
              lessonId: "old-lesson-2",
              stepIdx: 1,
              done: false,
              score: 0.25,
              updatedAt: ts - 2000,
            },
          },
        },
        {
          id: "stu00000002",
          name: '=SUM(A1),"Grace"',
          joinedAt: ts,
          updatedAt: ts + 1000,
          progress: {
            "old-lesson-1": {
              lessonId: "old-lesson-1",
              stepIdx: 2,
              done: true,
              score: 0.8,
              updatedAt: ts - 500,
            },
          },
        },
      ],
    };
    const projected: ClassState = {
      ...unfiltered,
      students: unfiltered.students.map((st) => {
        const progress: ClassState["students"][number]["progress"] = st
          .progress["math-1"]
          ? { "math-1": st.progress["math-1"] }
          : {};
        return { ...st, progress };
      }),
    };
    expect(rosterCsv(projected)).toBe(rosterCsv(unfiltered));
  });

  it("quotes cells with embedded carriage returns and neutralizes formula starters after line breaks", () => {
    const crLessonState: ClassState = {
      ...state("Ada"),
      lesson: { id: "a\r=INERT_MARKER", title: "Test" },
    };
    const csv = rosterCsv(crLessonState);
    expect(csv).not.toContain(",a\r=INERT_MARKER,");
    expect(csv).toContain(',"a\r\'=INERT_MARKER",');

    for (const starter of ["=", "+", "-", "@", "\t"]) {
      const crCsv = rosterCsv(state(`a\r${starter}PAYLOAD`));
      expect(crCsv).toContain(`"a\r'${starter}PAYLOAD"`);

      const lfCsv = rosterCsv(state(`a\n${starter}PAYLOAD`));
      expect(lfCsv).toContain(`"a\n'${starter}PAYLOAD"`);

      const crlfCsv = rosterCsv(state(`a\r\n${starter}PAYLOAD`));
      expect(crlfCsv).toContain(`"a\r\n'${starter}PAYLOAD"`);
    }

    // Embedded carriage return without a formula starter must still be RFC 4180 quoted.
    expect(rosterCsv(state("line1\rline2"))).toContain('"line1\rline2"');
  });

  it("guards st.progress lookups against Object.prototype keys", () => {
    for (const protoKey of ["toString", "constructor", "__proto__"]) {
      const protoState: ClassState = {
        ...state("Ada"),
        lesson: { id: protoKey, title: "Proto" },
      };
      const csv = rosterCsv(protoState);
      expect(csv).toContain(`,${protoKey},0,false,0,`);
      expect(csv).not.toContain("NaN");
      expect(csv).not.toContain("undefined");
    }
  });
});
