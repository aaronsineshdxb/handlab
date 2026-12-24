import type { SceneData, SceneObjectData } from "../engine";
import type { CheckKind, Lesson, LessonStep, NumVal, VarSpec } from "./types";
import { isTemplateRef, templateName, usedVarNames } from "./vars";
import { isValidSceneData } from "../sceneStorage";

export const MAX_ID_LENGTH = 100;
export const MAX_TITLE_LENGTH = 200;
export const MAX_TEXT_LENGTH = 2_000;
export const MAX_OBJECTIVES = 20;
export const MAX_STEPS = 50;
export const MAX_CHECKS = 20;
export const MAX_QUIZ_OPTIONS = 10;
export const MAX_VARS = 12;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

const isText = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= maxLength;

const isSafeId = (value: unknown): value is string =>
  isText(value, MAX_ID_LENGTH) &&
  !CONTROL_CHAR_RE.test(value) &&
  !Object.hasOwn(Object.prototype, value);

const isOptionalText = (
  value: unknown,
  maxLength: number,
): value is string | undefined =>
  value === undefined || isText(value, maxLength);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isNonNegativeInteger = (value: unknown): value is number =>
  isFiniteNumber(value) && Number.isInteger(value) && value >= 0;

/** A numeric lesson field: a plain number, or a "{{var}}" reference to a
 *  variable the lesson defines. Template ordering constraints (e.g. angle
 *  min ≤ max) can't be checked until instantiation, so only the reference
 *  itself is verified here. */
const isNumField = (
  value: unknown,
  varNames: ReadonlySet<string>,
): value is NumVal =>
  isFiniteNumber(value) ||
  (typeof value === "string" &&
    isTemplateRef(value) &&
    varNames.has(templateName(value) ?? ""));

const copyNum3 = (
  v: readonly [number, number, number],
): [number, number, number] => [v[0], v[1], v[2]];

/** Validate and rebuild a SceneData object from an explicit field allow-list. */
const sanitizeSceneData = (value: unknown): SceneData | null => {
  if (
    !isValidSceneData(value, {
      isValidShape: (s) => isText(s, MAX_ID_LENGTH),
      requireHexColor: true,
      validateScale: true,
    })
  ) {
    return null;
  }
  const raw = value as {
    objects: Array<{
      s: SceneObjectData["s"];
      c: string;
      p: [number, number, number];
      r: [number, number, number];
      k?: [number, number, number];
    }>;
    chains: [number, number, number][][];
  };
  const objects: SceneObjectData[] = raw.objects.map((o) => {
    const clean: SceneObjectData = {
      s: o.s,
      c: o.c,
      p: copyNum3(o.p),
      r: copyNum3(o.r),
    };
    if (o.k !== undefined) {
      clean.k = copyNum3(o.k);
    }
    return clean;
  });
  const chains: [number, number, number][][] = raw.chains.map((ch) =>
    ch.map((pt) => copyNum3(pt)),
  );
  return {
    version: 1,
    objects,
    chains,
  };
};

/** A lesson step's optional solution ghost: the same SceneData JSON the
 *  scene export writes. Shape names are only structurally checked here;
 *  the engine rejects unknown shapes when the ghost actually renders. */
export const isSceneData = (value: unknown): boolean =>
  sanitizeSceneData(value) !== null;

const sanitizeVarSpec = (value: unknown): VarSpec | null => {
  if (
    !isRecord(value) ||
    !isFiniteNumber(value.min) ||
    !isFiniteNumber(value.max) ||
    value.min > value.max ||
    (value.step !== undefined &&
      !(isFiniteNumber(value.step) && value.step > 0)) ||
    (value.decimals !== undefined &&
      !(
        isFiniteNumber(value.decimals) &&
        Number.isInteger(value.decimals) &&
        value.decimals >= 0 &&
        value.decimals <= 3
      ))
  ) {
    return null;
  }
  const spec: VarSpec = { min: value.min, max: value.max };
  if (value.step !== undefined) spec.step = value.step;
  if (value.decimals !== undefined) spec.decimals = value.decimals;
  return spec;
};

const BLOCKED_VAR_NAMES = new Set(["__proto__", "constructor", "prototype"]);

const isSafeVarName = (name: string): boolean =>
  /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) &&
  !BLOCKED_VAR_NAMES.has(name) &&
  !Object.hasOwn(Object.prototype, name);

const sanitizeVars = (value: unknown): Record<string, VarSpec> | null => {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > MAX_VARS) return null;
  const vars: Record<string, VarSpec> = {};
  for (const [name, rawSpec] of entries) {
    if (!isSafeVarName(name)) return null;
    const spec = sanitizeVarSpec(rawSpec);
    if (!spec) return null;
    Object.defineProperty(vars, name, {
      value: spec,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return vars;
};

const sanitizeLessonCheck = (
  value: unknown,
  varNames: ReadonlySet<string> = new Set(),
): CheckKind | null => {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case "place-count":
      if (
        !isText(value.shape, MAX_ID_LENGTH) ||
        !(
          isNonNegativeInteger(value.count) ||
          (typeof value.count === "string" && isNumField(value.count, varNames))
        )
      ) {
        return null;
      }
      return { kind: "place-count", shape: value.shape, count: value.count };
    case "chain-closed":
      if (!(
        isNonNegativeInteger(value.minPoints) ||
        (typeof value.minPoints === "string" &&
          isNumField(value.minPoints, varNames))
      )) {
        return null;
      }
      return { kind: "chain-closed", minPoints: value.minPoints };
    case "area-gt":
      if (!isNumField(value.min, varNames)) return null;
      return { kind: "area-gt", min: value.min };
    case "angle-at":
      // Plain numbers keep the original range/ordering constraints; template
      // refs can only be checked for resolvability.
      if (typeof value.min === "number" && typeof value.max === "number") {
        if (
          !isFiniteNumber(value.min) ||
          !isFiniteNumber(value.max) ||
          value.min < 0 ||
          value.min > 180 ||
          value.max < 0 ||
          value.max > 180 ||
          value.min > value.max
        ) {
          return null;
        }
        return { kind: "angle-at", min: value.min, max: value.max };
      }
      if (
        !isNumField(value.min, varNames) ||
        !isNumField(value.max, varNames)
      ) {
        return null;
      }
      return { kind: "angle-at", min: value.min, max: value.max };
    case "length-range":
      if (typeof value.min === "number" && typeof value.max === "number") {
        if (
          !isFiniteNumber(value.min) ||
          !isFiniteNumber(value.max) ||
          value.min < 0 ||
          value.min > value.max
        ) {
          return null;
        }
        return { kind: "length-range", min: value.min, max: value.max };
      }
      if (
        !isNumField(value.min, varNames) ||
        !isNumField(value.max, varNames)
      ) {
        return null;
      }
      return { kind: "length-range", min: value.min, max: value.max };
    case "numeric": {
      const toleranceOk =
        typeof value.tolerance === "number"
          ? isFiniteNumber(value.tolerance) && value.tolerance >= 0
          : isNumField(value.tolerance, varNames);
      if (
        !isText(value.question, MAX_TEXT_LENGTH) ||
        !isNumField(value.answer, varNames) ||
        !toleranceOk
      ) {
        return null;
      }
      return {
        kind: "numeric",
        question: value.question,
        answer: value.answer,
        tolerance: value.tolerance as NumVal,
      };
    }
    case "quiz":
      if (
        !isText(value.question, MAX_TEXT_LENGTH) ||
        !Array.isArray(value.options) ||
        value.options.length < 2 ||
        value.options.length > MAX_QUIZ_OPTIONS ||
        !value.options.every((option) => isText(option, MAX_TITLE_LENGTH)) ||
        !isNonNegativeInteger(value.answer) ||
        value.answer >= value.options.length
      ) {
        return null;
      }
      return {
        kind: "quiz",
        question: value.question,
        options: [...value.options],
        answer: value.answer,
      };
    default:
      return null;
  }
};

export const isLessonCheck = (
  value: unknown,
  varNames: ReadonlySet<string> = new Set(),
): value is CheckKind => sanitizeLessonCheck(value, varNames) !== null;

const sanitizeLessonStep = (
  value: unknown,
  varNames: ReadonlySet<string> = new Set(),
): LessonStep | null => {
  if (
    !isRecord(value) ||
    !isSafeId(value.id) ||
    !isText(value.title, MAX_TITLE_LENGTH) ||
    !isText(value.prompt, MAX_TEXT_LENGTH) ||
    (value.level !== "intro" && value.level !== "advanced") ||
    !Array.isArray(value.checks) ||
    value.checks.length > MAX_CHECKS ||
    !isOptionalText(value.hint, MAX_TEXT_LENGTH)
  ) {
    return null;
  }
  const checks: CheckKind[] = [];
  for (const rawCheck of value.checks) {
    const cleanCheck = sanitizeLessonCheck(rawCheck, varNames);
    if (!cleanCheck) return null;
    checks.push(cleanCheck);
  }
  let solution: SceneData | undefined;
  if (value.solution !== undefined) {
    const cleanSolution = sanitizeSceneData(value.solution);
    if (!cleanSolution) return null;
    solution = cleanSolution;
  }
  const step: LessonStep = {
    id: value.id,
    title: value.title,
    prompt: value.prompt,
    level: value.level,
    checks,
  };
  if (value.hint !== undefined) step.hint = value.hint;
  if (solution !== undefined) step.solution = solution;
  return step;
};

/** Validate a lesson payload and rebuild it from an explicit field allow-list
 *  so unknown properties never persist to classroom storage or student clients. */
export const sanitizeLesson = (value: unknown): Lesson | null => {
  if (!isRecord(value)) return null;
  if (
    !isSafeId(value.id) ||
    !isText(value.title, MAX_TITLE_LENGTH) ||
    (value.level !== "intro" && value.level !== "advanced") ||
    (value.domain !== undefined &&
      value.domain !== "physics" &&
      value.domain !== "chemistry" &&
      value.domain !== "geometry") ||
    (value.topic !== undefined && !isText(value.topic, MAX_ID_LENGTH)) ||
    !Array.isArray(value.objectives) ||
    value.objectives.length > MAX_OBJECTIVES ||
    !value.objectives.every((objective) =>
      isText(objective, MAX_TEXT_LENGTH),
    ) ||
    !Array.isArray(value.steps) ||
    value.steps.length === 0 ||
    value.steps.length > MAX_STEPS
  ) {
    return null;
  }

  let vars: Record<string, VarSpec> | undefined;
  if (value.vars !== undefined) {
    const cleanVars = sanitizeVars(value.vars);
    if (!cleanVars) return null;
    vars = cleanVars;
  }
  const varNames = new Set(vars ? Object.keys(vars) : []);

  const steps: LessonStep[] = [];
  const stepIds = new Set<string>();
  for (const rawStep of value.steps) {
    const cleanStep = sanitizeLessonStep(rawStep, varNames);
    if (!cleanStep || stepIds.has(cleanStep.id)) return null;
    stepIds.add(cleanStep.id);
    steps.push(cleanStep);
  }

  const lesson: Lesson = {
    id: value.id,
    title: value.title,
    level: value.level,
    objectives: [...value.objectives],
    steps,
  };
  if (value.domain !== undefined) lesson.domain = value.domain;
  if (value.topic !== undefined) lesson.topic = value.topic;
  if (vars !== undefined) lesson.vars = vars;

  // Every {{reference}} in prose or check fields must name a variable the
  // lesson actually defines — otherwise checks would resolve to NaN.
  for (const used of usedVarNames(lesson)) {
    if (!varNames.has(used)) return null;
  }

  return lesson;
};

export const isLesson = (value: unknown): value is Lesson =>
  sanitizeLesson(value) !== null;

export function addImportedLesson(lessons: Lesson[], value: unknown): Lesson[] {
  const sanitized = sanitizeLesson(value);
  if (!sanitized || lessons.some(({ id }) => id === sanitized.id))
    return lessons;
  return [...lessons, sanitized];
}
