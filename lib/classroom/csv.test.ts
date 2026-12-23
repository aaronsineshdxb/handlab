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
});
