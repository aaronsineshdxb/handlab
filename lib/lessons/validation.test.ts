import { describe, expect, it } from "vitest";
import type { SceneData } from "../engine";
import type { Lesson } from "./types";
import {
  addImportedLesson,
  isLesson,
  isLessonCheck,
  MAX_CHECKS,
  MAX_OBJECTIVES,
  MAX_QUIZ_OPTIONS,
  MAX_STEPS,
  sanitizeLesson,
  validateLesson,
} from "./validation";

const lesson: Lesson = {
  id: "counting-cubes",
  title: "Counting Cubes",
  level: "intro",
  objectives: ["Count placed objects"],
  steps: [
    {
      id: "count-three",
      title: "Count three cubes",
      prompt: "Place three cubes and count them.",
      level: "intro",
      checks: [{ kind: "place-count", shape: "cube", count: 3 }],
    },
  ],
};

function mutate(change: (draft: Lesson) => void): unknown {
  const draft = structuredClone(lesson);
  change(draft);
  return draft;
}

describe("lesson import validation", () => {
  it("accepts the required lesson contract and seed-shaped checks", () => {
    expect(isLesson(lesson)).toBe(true);
    expect(
      isLesson(
        mutate((draft) => {
          draft.steps[0].checks = [
            {
              kind: "quiz",
              question: "2 + 2?",
              options: ["3", "4"],
              answer: 1,
            },
          ];
        }),
      ),
    ).toBe(true);
  });

  it.each(["", "   "])("rejects blank lesson id %j", (id) => {
    expect(isLesson(mutate((draft) => void (draft.id = id)))).toBe(false);
  });

  it.each([
    "a\r=INERT_MARKER",
    "a\n=1+1",
    "a\tb",
    "a\u0000b",
    "a\u007fb",
    "a\u0085b",
    "toString",
    "constructor",
    "__proto__",
    "valueOf",
    "hasOwnProperty",
  ])(
    "rejects control characters and Object.prototype keys in lesson id %j",
    (id) => {
      expect(isLesson(mutate((draft) => void (draft.id = id)))).toBe(false);
    },
  );

  it.each([
    "a\r=INERT_MARKER",
    "step\n1",
    "step\u00001",
    "step\u009f1",
    "toString",
    "constructor",
    "__proto__",
  ])(
    "rejects control characters and Object.prototype keys in step id %j",
    (id) => {
      expect(isLesson(mutate((draft) => void (draft.steps[0]!.id = id)))).toBe(
        false,
      );
    },
  );

  it.each(["shapes-101", "custom_lesson 2", "Unit 3 - Intro"])(
    "accepts printable non-prototype lesson id %j",
    (id) => {
      expect(isLesson(mutate((draft) => void (draft.id = id)))).toBe(true);
    },
  );

  it.each(["", "   "])("rejects blank lesson title %j", (title) => {
    expect(isLesson(mutate((draft) => void (draft.title = title)))).toBe(false);
  });

  it("rejects empty and duplicate-id step lists", () => {
    expect(isLesson(mutate((draft) => void (draft.steps = [])))).toBe(false);
    expect(
      isLesson(
        mutate((draft) => {
          draft.steps.push(structuredClone(draft.steps[0]));
        }),
      ),
    ).toBe(false);
  });

  it.each(["id", "title", "prompt"] as const)(
    "rejects blank or malformed step %s",
    (field) => {
      expect(
        isLesson(mutate((draft) => void (draft.steps[0][field] = ""))),
      ).toBe(false);
      expect(
        isLesson(mutate((draft) => void (draft.steps[0][field] = "  "))),
      ).toBe(false);
      expect(
        isLesson(
          mutate((draft) => {
            (draft.steps[0] as unknown as Record<string, unknown>)[field] = 42;
          }),
        ),
      ).toBe(false);
    },
  );

  it("rejects malformed checks and quiz content", () => {
    expect(
      isLesson(mutate((draft) => void (draft.steps[0].checks = {} as never))),
    ).toBe(false);
    expect(
      isLesson(
        mutate((draft) => {
          draft.steps[0].checks = [
            { kind: "quiz", question: " ", options: ["4", " "], answer: 0 },
          ];
        }),
      ),
    ).toBe(false);
    expect(
      isLesson(
        mutate((draft) => {
          draft.steps[0].checks = [
            { kind: "quiz", question: "Faces?", options: ["4"], answer: 1 },
          ];
        }),
      ),
    ).toBe(false);
  });

  it("bounds objectives, steps, checks, and quiz options", () => {
    expect(
      isLesson(
        mutate((draft) => {
          draft.objectives = Array.from(
            { length: MAX_OBJECTIVES + 1 },
            (_, index) => `Objective ${index}`,
          );
        }),
      ),
    ).toBe(false);
    expect(
      isLesson(
        mutate((draft) => {
          const step = draft.steps[0];
          draft.steps = Array.from({ length: MAX_STEPS + 1 }, (_, index) => ({
            ...structuredClone(step),
            id: `step-${index}`,
          }));
        }),
      ),
    ).toBe(false);
    expect(
      isLesson(
        mutate((draft) => {
          const check = draft.steps[0].checks[0];
          draft.steps[0].checks = Array.from({ length: MAX_CHECKS + 1 }, () =>
            structuredClone(check),
          );
        }),
      ),
    ).toBe(false);
    expect(
      isLesson(
        mutate((draft) => {
          draft.steps[0].checks = [
            {
              kind: "quiz",
              question: "Choose",
              options: Array.from(
                { length: MAX_QUIZ_OPTIONS + 1 },
                (_, index) => String(index),
              ),
              answer: 0,
            },
          ];
        }),
      ),
    ).toBe(false);
  });

  it("returns the current lessons unchanged for invalid or duplicate imports", () => {
    const current = [lesson];
    const invalid = mutate((draft) => void (draft.id = " "));
    const duplicate = structuredClone(lesson);

    expect(addImportedLesson(current, invalid)).toBe(current);
    expect(addImportedLesson(current, duplicate)).toBe(current);
  });

  it("appends a valid non-duplicate lesson", () => {
    const imported = mutate(
      (draft) => void (draft.id = "another-lesson"),
    ) as Lesson;
    const current = [lesson];

    expect(addImportedLesson(current, imported)).toEqual([lesson, imported]);
  });
});

describe("angle-at + length-range checks", () => {
  it("accepts valid angle-at", () => {
    expect(isLessonCheck({ kind: "angle-at", min: 30, max: 90 })).toBe(true);
  });
  it("rejects angle-at with min > max or out-of-range degrees", () => {
    expect(isLessonCheck({ kind: "angle-at", min: 90, max: 30 })).toBe(false);
    expect(isLessonCheck({ kind: "angle-at", min: -10, max: 30 })).toBe(false);
    expect(isLessonCheck({ kind: "angle-at", min: 30, max: 190 })).toBe(false);
  });
  it("accepts valid length-range and rejects min > max / negative", () => {
    expect(isLessonCheck({ kind: "length-range", min: 1, max: 2 })).toBe(true);
    expect(isLessonCheck({ kind: "length-range", min: 2, max: 1 })).toBe(false);
    expect(isLessonCheck({ kind: "length-range", min: -1, max: 2 })).toBe(
      false,
    );
  });
});

describe("numeric checks", () => {
  it("accepts a finite answer + non-negative tolerance", () => {
    expect(
      isLessonCheck({
        kind: "numeric",
        question: "v?",
        answer: 5,
        tolerance: 0,
      }),
    ).toBe(true);
  });
  it("rejects negative tolerance or non-finite answer", () => {
    expect(
      isLessonCheck({
        kind: "numeric",
        question: "v?",
        answer: 5,
        tolerance: -1,
      }),
    ).toBe(false);
    expect(
      isLessonCheck({
        kind: "numeric",
        question: "v?",
        answer: Number.NaN,
        tolerance: 1,
      }),
    ).toBe(false);
    expect(
      isLessonCheck({ kind: "numeric", question: "", answer: 5, tolerance: 1 }),
    ).toBe(false);
  });
});

describe("lesson template vars", () => {
  const varLesson = mutate((draft) => {
    draft.vars = {
      h: { min: 3, max: 5, step: 1 },
      tol: { min: 0.05, max: 0.2, decimals: 2 },
    };
    draft.steps[0]!.prompt = "Build a prism {{h}} m tall.";
    draft.steps[0]!.checks = [
      { kind: "place-count", shape: "prism", count: "{{h}}" },
      {
        kind: "numeric",
        question: "Volume?",
        answer: "{{h}}",
        tolerance: "{{tol}}",
      },
    ];
  });

  it("accepts vars with template references that resolve", () => {
    expect(isLesson(varLesson)).toBe(true);
    expect(
      isLessonCheck({ kind: "area-gt", min: "{{h}}" }, new Set(["h"])),
    ).toBe(true);
  });

  it("rejects references to undefined vars and malformed specs", () => {
    const dangling = mutate((draft) => {
      draft.steps[0]!.prompt = "Build a prism {{missing}} m tall.";
    });
    expect(isLesson(dangling)).toBe(false);

    // NaN min fails isFiniteNumber, standing in for a missing field while
    // keeping the draft type-correct.
    const badSpec = mutate((draft) => {
      draft.vars = { h: { min: NaN, max: 5 } };
    });
    expect(isLesson(badSpec)).toBe(false);

    const inverted = mutate((draft) => {
      draft.vars = { h: { min: 5, max: 3 } };
    });
    expect(isLesson(inverted)).toBe(false);

    expect(
      isLessonCheck({ kind: "area-gt", min: "{{nope}}" }, new Set(["h"])),
    ).toBe(false);
    expect(
      isLessonCheck({ kind: "area-gt", min: "~{{h}}" }, new Set(["h"])),
    ).toBe(false);
  });

  it.each(["__proto__", "constructor", "prototype", "toString"])(
    "rejects prototype key %j in vars",
    (key) => {
      const crafted = mutate((draft) => {
        draft.vars = JSON.parse(
          `{"${key}":{"min":1,"max":5,"step":1,"decimals":0}}`,
        );
        draft.steps[0]!.prompt = `Value is {{${key}}}`;
      });
      expect(isLesson(crafted)).toBe(false);
    },
  );
});

describe("solution scene ghosts", () => {
  const scene: SceneData = {
    version: 1,
    objects: [
      { s: "cube", c: "#0D9488", p: [0, 0, 0], r: [0, 0, 0], k: [1, 1, 1] },
    ],
    chains: [
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
      ],
    ],
  };

  it("accepts a well-formed solution scene on a step", () => {
    const withSolution = mutate((draft) => {
      draft.steps[0]!.solution = scene;
    });
    expect(isLesson(withSolution)).toBe(true);
  });

  it("rejects malformed solution scenes", () => {
    const badVersion = mutate((draft) => {
      draft.steps[0]!.solution = {
        ...scene,
        version: 2,
      } as unknown as SceneData;
    });
    expect(isLesson(badVersion)).toBe(false);

    const badCoord = mutate((draft) => {
      draft.steps[0]!.solution = {
        version: 1,
        objects: [{ s: "cube", c: "#0D9488", p: [1e300, 0, 0], r: [0, 0, 0] }],
        chains: [],
      };
    });
    expect(isLesson(badCoord)).toBe(false);

    const badScale = mutate((draft) => {
      draft.steps[0]!.solution = {
        version: 1,
        objects: [
          {
            s: "cube",
            c: "#0D9488",
            p: [0, 0, 0],
            r: [0, 0, 0],
            k: [1e300, 1, 1],
          },
        ],
        chains: [],
      };
    });
    expect(isLesson(badScale)).toBe(false);
    expect(sanitizeLesson(badScale)).toBeNull();
  });
});

describe("sanitizeLesson", () => {
  it("strips unknown keys across lesson, vars, steps, checks, and solution while preserving valid optional fields", () => {
    const raw = {
      id: "sanitized-lesson",
      title: "Sanitized {{n}}",
      level: "advanced",
      domain: "geometry",
      topic: "solids",
      extraMarker: "drop-me",
      vars: {
        n: { min: 1, max: 5, step: 1, decimals: 0, varMarker: "drop-me" },
      },
      objectives: ["Objective {{n}}"],
      steps: [
        {
          id: "s1",
          title: "Step 1",
          prompt: "Place {{n}} cubes.",
          level: "advanced",
          hint: "Try placing {{n}}.",
          stepMarker: "drop-me",
          solution: {
            version: 1,
            sceneMarker: "drop-me",
            objects: [
              {
                s: "cube",
                c: "#0D9488",
                p: [0, 0, 0],
                r: [0, 0, 0],
                k: [1, 2, 3],
                objMarker: "drop-me",
              },
              {
                s: "sphere",
                c: "#112233",
                p: [1, 0, 0],
                r: [0, 1, 0],
              },
            ],
            chains: [
              [
                [0, 0, 0],
                [1, 0, 0],
              ],
            ],
          },
          checks: [
            {
              kind: "place-count",
              shape: "cube",
              count: "{{n}}",
              checkMarker: "drop-me",
            },
            { kind: "chain-closed", minPoints: 3, checkMarker: "drop-me" },
            { kind: "area-gt", min: 2, checkMarker: "drop-me" },
            { kind: "angle-at", min: 45, max: 90, checkMarker: "drop-me" },
            { kind: "length-range", min: 1, max: 4, checkMarker: "drop-me" },
            {
              kind: "numeric",
              question: "How many?",
              answer: "{{n}}",
              tolerance: 0.1,
              checkMarker: "drop-me",
            },
            {
              kind: "quiz",
              question: "Pick one",
              options: ["A", "B"],
              answer: 0,
              checkMarker: "drop-me",
            },
          ],
        },
      ],
    };

    const clean = sanitizeLesson(raw);
    expect(clean).toEqual({
      id: "sanitized-lesson",
      title: "Sanitized {{n}}",
      level: "advanced",
      domain: "geometry",
      topic: "solids",
      vars: {
        n: { min: 1, max: 5, step: 1, decimals: 0 },
      },
      objectives: ["Objective {{n}}"],
      steps: [
        {
          id: "s1",
          title: "Step 1",
          prompt: "Place {{n}} cubes.",
          level: "advanced",
          hint: "Try placing {{n}}.",
          solution: {
            version: 1,
            objects: [
              {
                s: "cube",
                c: "#0D9488",
                p: [0, 0, 0],
                r: [0, 0, 0],
                k: [1, 2, 3],
              },
              { s: "sphere", c: "#112233", p: [1, 0, 0], r: [0, 1, 0] },
            ],
            chains: [
              [
                [0, 0, 0],
                [1, 0, 0],
              ],
            ],
          },
          checks: [
            { kind: "place-count", shape: "cube", count: "{{n}}" },
            { kind: "chain-closed", minPoints: 3 },
            { kind: "area-gt", min: 2 },
            { kind: "angle-at", min: 45, max: 90 },
            { kind: "length-range", min: 1, max: 4 },
            {
              kind: "numeric",
              question: "How many?",
              answer: "{{n}}",
              tolerance: 0.1,
            },
            {
              kind: "quiz",
              question: "Pick one",
              options: ["A", "B"],
              answer: 0,
            },
          ],
        },
      ],
    });
    expect("extraMarker" in (clean as unknown as Record<string, unknown>)).toBe(
      false,
    );
    expect("k" in clean!.steps[0]!.solution!.objects[1]!).toBe(false);
    expect(clean).not.toBe(raw);
  });

  it("strips unknown keys when importing via addImportedLesson", () => {
    const imported = {
      ...structuredClone(lesson),
      id: "imported-with-extra",
      extraMarker: "drop-me",
      steps: [
        {
          ...structuredClone(lesson.steps[0]!),
          stepMarker: "drop-me",
          checks: [
            {
              kind: "place-count",
              shape: "cube",
              count: 3,
              checkMarker: "drop-me",
            },
          ],
        },
      ],
    };
    const next = addImportedLesson([lesson], imported);
    expect(next).toHaveLength(2);
    const added = next[1]!;
    expect("extraMarker" in (added as unknown as Record<string, unknown>)).toBe(
      false,
    );
    expect(
      "stepMarker" in (added.steps[0] as unknown as Record<string, unknown>),
    ).toBe(false);
    expect(
      "checkMarker" in
        (added.steps[0]!.checks[0] as unknown as Record<string, unknown>),
    ).toBe(false);
  });
});

describe("validateLesson structured diagnostics", () => {
  it("returns ok with sanitized lesson and empty issues for valid lessons", () => {
    const result = validateLesson(lesson);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.issues).toEqual([]);
    expect(result.lesson).toEqual(lesson);
  });

  it("reports specific field paths and plain-language reasons for missing titles and invalid angles", () => {
    const broken = mutate((draft) => {
      draft.steps.push({
        id: "step-2",
        title: "   ",
        prompt: "Measure an angle.",
        level: "intro",
        checks: [{ kind: "angle-at", min: -10, max: 90 }],
      });
    });

    const result = validateLesson(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.lesson).toBeNull();
    expect(result.issues).toEqual([
      {
        path: "steps[1].title",
        label: "Step 2 title",
        reason: "Add a short title for this step.",
      },
      {
        path: "steps[1].checks[0].min",
        label: "Step 2 check 1",
        reason: "Angle minimum must be between 0 and 180.",
      },
    ]);
  });

  it("reports undefined template variables in prose and numeric check fields", () => {
    const broken = mutate((draft) => {
      draft.steps[0]!.prompt = "Build {{height}} cubes.";
      draft.steps[0]!.checks = [
        { kind: "place-count", shape: "cube", count: "{{missingCount}}" },
      ];
    });

    const result = validateLesson(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "steps[0].prompt",
          label: "Step 1 prompt",
          reason: expect.stringContaining("{{height}}"),
        }),
        expect.objectContaining({
          path: "steps[0].checks[0].count",
          label: "Step 1 check 1",
          reason: expect.stringContaining("{{missingCount}}"),
        }),
      ]),
    );
  });

  it("collects multiple simultaneous issues across top-level fields, vars, and steps", () => {
    const broken = {
      id: "",
      title: "",
      level: "expert",
      objectives: [""],
      vars: { h: { min: 10, max: 2 } },
      steps: [
        {
          id: "dup",
          title: "First",
          prompt: "Do it.",
          level: "intro",
          checks: [{ kind: "angle-at", min: 100, max: 45 }],
        },
        {
          id: "dup",
          title: "Second",
          prompt: "",
          level: "intro",
          checks: [
            { kind: "quiz", question: "Q?", options: ["Only one"], answer: 2 },
          ],
        },
      ],
    };

    const result = validateLesson(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const paths = result.issues.map((i) => i.path);
    expect(paths).toContain("id");
    expect(paths).toContain("title");
    expect(paths).toContain("level");
    expect(paths).toContain("vars.h");
    expect(paths).toContain("objectives[0]");
    expect(paths).toContain("steps[0].checks[0]");
    expect(paths).toContain("steps[1].id");
    expect(paths).toContain("steps[1].prompt");
    expect(paths).toContain("steps[1].checks[0].options");
    expect(paths).toContain("steps[1].checks[0].answer");
  });

  it("rejects non-object payloads with a clear root-level issue", () => {
    const result = validateLesson(["not-an-object"]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([
      {
        path: "",
        label: "Lesson file",
        reason: "Must be a JSON object.",
      },
    ]);
  });
});
