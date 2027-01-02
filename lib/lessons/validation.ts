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

export interface LessonValidationIssue {
  /** Machine-readable field path (e.g. "steps[1].title", "steps[1].checks[0].min"). */
  path: string;
  /** Human-readable location label (e.g. "Step 2 title", "Step 2 check 1"). */
  label: string;
  /** Plain-language explanation of what failed and how to fix it. */
  reason: string;
}

export type LessonValidationResult =
  | { ok: true; lesson: Lesson; issues: [] }
  | { ok: false; lesson: null; issues: LessonValidationIssue[] };

const PROSE_TEMPLATE_RE = /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g;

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

const describeIdIssue = (value: unknown, subject: string): string => {
  if (typeof value !== "string" || value.trim().length === 0) {
    return `Add a short ${subject}.`;
  }
  if (value.length > MAX_ID_LENGTH) {
    return `Keep the ${subject} under ${MAX_ID_LENGTH} characters.`;
  }
  return `Use plain text characters for the ${subject} and avoid reserved names.`;
};

const describeNumFieldIssue = (
  value: unknown,
  varNames: ReadonlySet<string>,
  fallback: string,
): string => {
  if (typeof value === "string" && isTemplateRef(value)) {
    const refName = templateName(value);
    if (refName && !varNames.has(refName)) {
      return `Template variable "{{${refName}}}" is not defined in vars.`;
    }
  }
  return fallback;
};

const checkProseTemplateRefs = (
  text: string,
  varNames: ReadonlySet<string>,
  path: string,
  label: string,
  issues: LessonValidationIssue[],
): void => {
  const reported = new Set<string>();
  for (const match of text.matchAll(PROSE_TEMPLATE_RE)) {
    const refName = match[1];
    if (refName && !varNames.has(refName) && !reported.has(refName)) {
      reported.add(refName);
      issues.push({
        path,
        label,
        reason: `Template variable "{{${refName}}}" is not defined in vars.`,
      });
    }
  }
};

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

const validateVarSpec = (
  name: string,
  value: unknown,
  issues: LessonValidationIssue[],
): VarSpec | null => {
  const basePath = `vars.${name}`;
  const baseLabel = `Variable "${name}"`;
  if (!isRecord(value)) {
    issues.push({
      path: basePath,
      label: baseLabel,
      reason: "Define min and max numbers for this variable.",
    });
    return null;
  }
  const startCount = issues.length;
  const minVal = isFiniteNumber(value.min) ? value.min : null;
  const maxVal = isFiniteNumber(value.max) ? value.max : null;
  if (minVal === null) {
    issues.push({
      path: `${basePath}.min`,
      label: baseLabel,
      reason: "Minimum must be a finite number.",
    });
  }
  if (maxVal === null) {
    issues.push({
      path: `${basePath}.max`,
      label: baseLabel,
      reason: "Maximum must be a finite number.",
    });
  }
  if (minVal !== null && maxVal !== null && minVal > maxVal) {
    issues.push({
      path: basePath,
      label: baseLabel,
      reason: "Minimum cannot be greater than maximum.",
    });
  }
  if (
    value.step !== undefined &&
    !(isFiniteNumber(value.step) && value.step > 0)
  ) {
    issues.push({
      path: `${basePath}.step`,
      label: baseLabel,
      reason: "Step must be a number greater than 0.",
    });
  }
  if (
    value.decimals !== undefined &&
    !(
      isFiniteNumber(value.decimals) &&
      Number.isInteger(value.decimals) &&
      value.decimals >= 0 &&
      value.decimals <= 3
    )
  ) {
    issues.push({
      path: `${basePath}.decimals`,
      label: baseLabel,
      reason: "Decimals must be a whole number between 0 and 3.",
    });
  }
  if (issues.length > startCount) return null;
  const spec: VarSpec = { min: value.min as number, max: value.max as number };
  if (value.step !== undefined) spec.step = value.step as number;
  if (value.decimals !== undefined) spec.decimals = value.decimals as number;
  return spec;
};

const BLOCKED_VAR_NAMES = new Set(["__proto__", "constructor", "prototype"]);

const isSafeVarName = (name: string): boolean =>
  /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) &&
  !BLOCKED_VAR_NAMES.has(name) &&
  !Object.hasOwn(Object.prototype, name);

const validateVars = (
  value: unknown,
  issues: LessonValidationIssue[],
): { vars: Record<string, VarSpec> | null; declaredNames: Set<string> } => {
  const declaredNames = new Set<string>();
  if (!isRecord(value)) {
    issues.push({
      path: "vars",
      label: "Variables",
      reason: "Define variables as an object mapping names to ranges.",
    });
    return { vars: null, declaredNames };
  }
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > MAX_VARS) {
    issues.push({
      path: "vars",
      label: "Variables",
      reason: `Define between 1 and ${MAX_VARS} variables.`,
    });
    return { vars: null, declaredNames };
  }
  const startCount = issues.length;
  const vars: Record<string, VarSpec> = {};
  for (const [name, rawSpec] of entries) {
    if (!isSafeVarName(name)) {
      issues.push({
        path: `vars.${name}`,
        label: `Variable "${name}"`,
        reason:
          "Use letters, numbers, and underscores (starting with a letter or underscore) and avoid reserved names.",
      });
      continue;
    }
    declaredNames.add(name);
    const spec = validateVarSpec(name, rawSpec, issues);
    if (!spec) continue;
    Object.defineProperty(vars, name, {
      value: spec,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return {
    vars: issues.length === startCount ? vars : null,
    declaredNames,
  };
};

const validateLessonCheck = (
  value: unknown,
  varNames: ReadonlySet<string>,
  checkPath: string,
  checkLabel: string,
  issues: LessonValidationIssue[],
): CheckKind | null => {
  if (!isRecord(value)) {
    issues.push({
      path: checkPath,
      label: checkLabel,
      reason: "Each check must be an object.",
    });
    return null;
  }
  const startCount = issues.length;
  switch (value.kind) {
    case "place-count": {
      if (!isText(value.shape, MAX_ID_LENGTH)) {
        issues.push({
          path: `${checkPath}.shape`,
          label: checkLabel,
          reason: "Specify a valid shape name.",
        });
      }
      const countOk =
        isNonNegativeInteger(value.count) ||
        (typeof value.count === "string" && isNumField(value.count, varNames));
      if (!countOk) {
        issues.push({
          path: `${checkPath}.count`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.count,
            varNames,
            "Count must be a whole number of 0 or more.",
          ),
        });
      }
      if (issues.length > startCount) return null;
      return {
        kind: "place-count",
        shape: value.shape as string,
        count: value.count as NumVal,
      };
    }
    case "chain-closed": {
      const minPointsOk =
        isNonNegativeInteger(value.minPoints) ||
        (typeof value.minPoints === "string" &&
          isNumField(value.minPoints, varNames));
      if (!minPointsOk) {
        issues.push({
          path: `${checkPath}.minPoints`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.minPoints,
            varNames,
            "Minimum points must be a whole number of 0 or more.",
          ),
        });
        return null;
      }
      return { kind: "chain-closed", minPoints: value.minPoints as NumVal };
    }
    case "area-gt":
      if (!isNumField(value.min, varNames)) {
        issues.push({
          path: `${checkPath}.min`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.min,
            varNames,
            "Minimum area must be a finite number.",
          ),
        });
        return null;
      }
      return { kind: "area-gt", min: value.min };
    case "angle-at":
      // Plain numbers keep the original range/ordering constraints; template
      // refs can only be checked for resolvability.
      if (typeof value.min === "number" && typeof value.max === "number") {
        const minValid =
          isFiniteNumber(value.min) && value.min >= 0 && value.min <= 180;
        const maxValid =
          isFiniteNumber(value.max) && value.max >= 0 && value.max <= 180;
        if (!minValid) {
          issues.push({
            path: `${checkPath}.min`,
            label: checkLabel,
            reason: "Angle minimum must be between 0 and 180.",
          });
        }
        if (!maxValid) {
          issues.push({
            path: `${checkPath}.max`,
            label: checkLabel,
            reason: "Angle maximum must be between 0 and 180.",
          });
        }
        if (minValid && maxValid && value.min > value.max) {
          issues.push({
            path: checkPath,
            label: checkLabel,
            reason: "Angle minimum cannot be greater than maximum.",
          });
        }
        if (issues.length > startCount) return null;
        return { kind: "angle-at", min: value.min, max: value.max };
      }
      if (!isNumField(value.min, varNames)) {
        issues.push({
          path: `${checkPath}.min`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.min,
            varNames,
            "Angle minimum must be between 0 and 180.",
          ),
        });
      }
      if (!isNumField(value.max, varNames)) {
        issues.push({
          path: `${checkPath}.max`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.max,
            varNames,
            "Angle maximum must be between 0 and 180.",
          ),
        });
      }
      if (issues.length > startCount) return null;
      return {
        kind: "angle-at",
        min: value.min as NumVal,
        max: value.max as NumVal,
      };
    case "length-range":
      if (typeof value.min === "number" && typeof value.max === "number") {
        const minValid = isFiniteNumber(value.min) && value.min >= 0;
        const maxValid = isFiniteNumber(value.max);
        if (!minValid) {
          issues.push({
            path: `${checkPath}.min`,
            label: checkLabel,
            reason: "Length minimum must be 0 or greater.",
          });
        }
        if (!maxValid) {
          issues.push({
            path: `${checkPath}.max`,
            label: checkLabel,
            reason: "Length maximum must be a finite number.",
          });
        }
        if (minValid && maxValid && value.min > value.max) {
          issues.push({
            path: checkPath,
            label: checkLabel,
            reason: "Length minimum cannot be greater than maximum.",
          });
        }
        if (issues.length > startCount) return null;
        return { kind: "length-range", min: value.min, max: value.max };
      }
      if (!isNumField(value.min, varNames)) {
        issues.push({
          path: `${checkPath}.min`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.min,
            varNames,
            "Length minimum must be 0 or greater.",
          ),
        });
      }
      if (!isNumField(value.max, varNames)) {
        issues.push({
          path: `${checkPath}.max`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.max,
            varNames,
            "Length maximum must be a finite number.",
          ),
        });
      }
      if (issues.length > startCount) return null;
      return {
        kind: "length-range",
        min: value.min as NumVal,
        max: value.max as NumVal,
      };
    case "numeric": {
      if (!isText(value.question, MAX_TEXT_LENGTH)) {
        issues.push({
          path: `${checkPath}.question`,
          label: checkLabel,
          reason: "Add a question for this numeric check.",
        });
      } else {
        checkProseTemplateRefs(
          value.question,
          varNames,
          `${checkPath}.question`,
          checkLabel,
          issues,
        );
      }
      if (!isNumField(value.answer, varNames)) {
        issues.push({
          path: `${checkPath}.answer`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.answer,
            varNames,
            "Answer must be a finite number.",
          ),
        });
      }
      const toleranceOk =
        typeof value.tolerance === "number"
          ? isFiniteNumber(value.tolerance) && value.tolerance >= 0
          : isNumField(value.tolerance, varNames);
      if (!toleranceOk) {
        issues.push({
          path: `${checkPath}.tolerance`,
          label: checkLabel,
          reason: describeNumFieldIssue(
            value.tolerance,
            varNames,
            "Tolerance must be 0 or greater.",
          ),
        });
      }
      if (issues.length > startCount) return null;
      return {
        kind: "numeric",
        question: value.question as string,
        answer: value.answer as NumVal,
        tolerance: value.tolerance as NumVal,
      };
    }
    case "quiz": {
      if (!isText(value.question, MAX_TEXT_LENGTH)) {
        issues.push({
          path: `${checkPath}.question`,
          label: checkLabel,
          reason: "Add a question for this quiz check.",
        });
      } else {
        checkProseTemplateRefs(
          value.question,
          varNames,
          `${checkPath}.question`,
          checkLabel,
          issues,
        );
      }
      if (
        !Array.isArray(value.options) ||
        value.options.length < 2 ||
        value.options.length > MAX_QUIZ_OPTIONS
      ) {
        issues.push({
          path: `${checkPath}.options`,
          label: checkLabel,
          reason: `Provide between 2 and ${MAX_QUIZ_OPTIONS} answer options.`,
        });
      } else {
        value.options.forEach((option, optionIdx) => {
          if (!isText(option, MAX_TITLE_LENGTH)) {
            issues.push({
              path: `${checkPath}.options[${optionIdx}]`,
              label: checkLabel,
              reason: `Option ${optionIdx + 1} must be non-empty text (under ${MAX_TITLE_LENGTH} characters).`,
            });
          } else {
            checkProseTemplateRefs(
              option,
              varNames,
              `${checkPath}.options[${optionIdx}]`,
              checkLabel,
              issues,
            );
          }
        });
      }
      if (
        !isNonNegativeInteger(value.answer) ||
        (Array.isArray(value.options) && value.answer >= value.options.length)
      ) {
        issues.push({
          path: `${checkPath}.answer`,
          label: checkLabel,
          reason: "Answer index must point to one of the quiz options.",
        });
      }
      if (issues.length > startCount) return null;
      return {
        kind: "quiz",
        question: value.question as string,
        options: [...(value.options as string[])],
        answer: value.answer as number,
      };
    }
    default:
      issues.push({
        path: `${checkPath}.kind`,
        label: checkLabel,
        reason:
          typeof value.kind === "string" && value.kind.trim().length > 0
            ? `Unknown check type "${value.kind}".`
            : "Specify a valid check type.",
      });
      return null;
  }
};

export const isLessonCheck = (
  value: unknown,
  varNames: ReadonlySet<string> = new Set(),
): value is CheckKind =>
  validateLessonCheck(value, varNames, "check", "Check", []) !== null;

const validateLessonStep = (
  value: unknown,
  stepIndex: number,
  varNames: ReadonlySet<string>,
  stepIds: Set<string>,
  issues: LessonValidationIssue[],
): LessonStep | null => {
  const stepPath = `steps[${stepIndex}]`;
  const stepLabel = `Step ${stepIndex + 1}`;
  if (!isRecord(value)) {
    issues.push({
      path: stepPath,
      label: stepLabel,
      reason: "Each step must be an object.",
    });
    return null;
  }
  const startCount = issues.length;

  if (!isSafeId(value.id)) {
    issues.push({
      path: `${stepPath}.id`,
      label: `${stepLabel} ID`,
      reason: describeIdIssue(value.id, "step ID"),
    });
  } else if (stepIds.has(value.id)) {
    issues.push({
      path: `${stepPath}.id`,
      label: `${stepLabel} ID`,
      reason: `Duplicate step ID "${value.id}". Each step needs a unique ID.`,
    });
  } else {
    stepIds.add(value.id);
  }

  if (!isText(value.title, MAX_TITLE_LENGTH)) {
    issues.push({
      path: `${stepPath}.title`,
      label: `${stepLabel} title`,
      reason:
        typeof value.title === "string" && value.title.length > MAX_TITLE_LENGTH
          ? `Keep the step title under ${MAX_TITLE_LENGTH} characters.`
          : "Add a short title for this step.",
    });
  } else {
    checkProseTemplateRefs(
      value.title,
      varNames,
      `${stepPath}.title`,
      `${stepLabel} title`,
      issues,
    );
  }

  if (!isText(value.prompt, MAX_TEXT_LENGTH)) {
    issues.push({
      path: `${stepPath}.prompt`,
      label: `${stepLabel} prompt`,
      reason:
        typeof value.prompt === "string" &&
        value.prompt.length > MAX_TEXT_LENGTH
          ? `Keep the step prompt under ${MAX_TEXT_LENGTH} characters.`
          : "Add instructions for what students should do.",
    });
  } else {
    checkProseTemplateRefs(
      value.prompt,
      varNames,
      `${stepPath}.prompt`,
      `${stepLabel} prompt`,
      issues,
    );
  }

  if (value.level !== "intro" && value.level !== "advanced") {
    issues.push({
      path: `${stepPath}.level`,
      label: `${stepLabel} level`,
      reason: 'Choose "intro" (Easy) or "advanced" (Advanced).',
    });
  }

  if (!isOptionalText(value.hint, MAX_TEXT_LENGTH)) {
    issues.push({
      path: `${stepPath}.hint`,
      label: `${stepLabel} hint`,
      reason: `Hint must be non-empty text under ${MAX_TEXT_LENGTH} characters.`,
    });
  } else if (typeof value.hint === "string") {
    checkProseTemplateRefs(
      value.hint,
      varNames,
      `${stepPath}.hint`,
      `${stepLabel} hint`,
      issues,
    );
  }

  const checks: CheckKind[] = [];
  if (!Array.isArray(value.checks)) {
    issues.push({
      path: `${stepPath}.checks`,
      label: `${stepLabel} checks`,
      reason: "Provide a list of checks for this step.",
    });
  } else if (value.checks.length > MAX_CHECKS) {
    issues.push({
      path: `${stepPath}.checks`,
      label: `${stepLabel} checks`,
      reason: `Include at most ${MAX_CHECKS} checks per step.`,
    });
  } else {
    value.checks.forEach((rawCheck, checkIndex) => {
      const cleanCheck = validateLessonCheck(
        rawCheck,
        varNames,
        `${stepPath}.checks[${checkIndex}]`,
        `${stepLabel} check ${checkIndex + 1}`,
        issues,
      );
      if (cleanCheck) checks.push(cleanCheck);
    });
  }

  let solution: SceneData | undefined;
  if (value.solution !== undefined) {
    const cleanSolution = sanitizeSceneData(value.solution);
    if (!cleanSolution) {
      issues.push({
        path: `${stepPath}.solution`,
        label: `${stepLabel} solution`,
        reason: "Solution guide must be a valid exported scene (version 1).",
      });
    } else {
      solution = cleanSolution;
    }
  }

  if (issues.length > startCount) return null;

  const step: LessonStep = {
    id: value.id as string,
    title: value.title as string,
    prompt: value.prompt as string,
    level: value.level as LessonStep["level"],
    checks,
  };
  if (value.hint !== undefined) step.hint = value.hint as string;
  if (solution !== undefined) step.solution = solution;
  return step;
};

/** Validate a lesson payload, returning either the allow-list-rebuilt Lesson
 *  or a structured list of field-level issues with plain-language reasons. */
export const validateLesson = (value: unknown): LessonValidationResult => {
  const issues: LessonValidationIssue[] = [];
  if (!isRecord(value)) {
    issues.push({
      path: "",
      label: "Lesson file",
      reason: "Must be a JSON object.",
    });
    return { ok: false, lesson: null, issues };
  }

  if (!isSafeId(value.id)) {
    issues.push({
      path: "id",
      label: "Lesson ID",
      reason: describeIdIssue(value.id, "lesson ID"),
    });
  }

  if (!isText(value.title, MAX_TITLE_LENGTH)) {
    issues.push({
      path: "title",
      label: "Lesson title",
      reason:
        typeof value.title === "string" && value.title.length > MAX_TITLE_LENGTH
          ? `Keep the lesson title under ${MAX_TITLE_LENGTH} characters.`
          : "Add a short title for this lesson.",
    });
  }

  if (value.level !== "intro" && value.level !== "advanced") {
    issues.push({
      path: "level",
      label: "Lesson level",
      reason: 'Choose "intro" (Easy) or "advanced" (Advanced).',
    });
  }

  if (
    value.domain !== undefined &&
    value.domain !== "physics" &&
    value.domain !== "chemistry" &&
    value.domain !== "geometry"
  ) {
    issues.push({
      path: "domain",
      label: "Lesson domain",
      reason: 'Choose "geometry", "physics", or "chemistry".',
    });
  }

  if (value.topic !== undefined && !isText(value.topic, MAX_ID_LENGTH)) {
    issues.push({
      path: "topic",
      label: "Lesson topic",
      reason: `Use a non-empty topic name under ${MAX_ID_LENGTH} characters.`,
    });
  }

  let vars: Record<string, VarSpec> | undefined;
  let varNames = new Set<string>();
  if (value.vars !== undefined) {
    const validatedVars = validateVars(value.vars, issues);
    if (validatedVars.vars) vars = validatedVars.vars;
    varNames = validatedVars.declaredNames;
  }

  if (
    typeof value.title === "string" &&
    isText(value.title, MAX_TITLE_LENGTH)
  ) {
    checkProseTemplateRefs(
      value.title,
      varNames,
      "title",
      "Lesson title",
      issues,
    );
  }

  if (!Array.isArray(value.objectives)) {
    issues.push({
      path: "objectives",
      label: "Objectives",
      reason: "Provide a list of learning objectives.",
    });
  } else if (value.objectives.length > MAX_OBJECTIVES) {
    issues.push({
      path: "objectives",
      label: "Objectives",
      reason: `Include at most ${MAX_OBJECTIVES} objectives.`,
    });
  } else {
    value.objectives.forEach((objective, idx) => {
      if (!isText(objective, MAX_TEXT_LENGTH)) {
        issues.push({
          path: `objectives[${idx}]`,
          label: `Objective ${idx + 1}`,
          reason: `Add a non-empty objective under ${MAX_TEXT_LENGTH} characters.`,
        });
      } else {
        checkProseTemplateRefs(
          objective,
          varNames,
          `objectives[${idx}]`,
          `Objective ${idx + 1}`,
          issues,
        );
      }
    });
  }

  const steps: LessonStep[] = [];
  if (!Array.isArray(value.steps) || value.steps.length === 0) {
    issues.push({
      path: "steps",
      label: "Steps",
      reason: "Add at least one step to the lesson.",
    });
  } else if (value.steps.length > MAX_STEPS) {
    issues.push({
      path: "steps",
      label: "Steps",
      reason: `Include at most ${MAX_STEPS} steps.`,
    });
  } else {
    const stepIds = new Set<string>();
    value.steps.forEach((rawStep, stepIndex) => {
      const cleanStep = validateLessonStep(
        rawStep,
        stepIndex,
        varNames,
        stepIds,
        issues,
      );
      if (cleanStep) steps.push(cleanStep);
    });
  }

  if (issues.length > 0) {
    return { ok: false, lesson: null, issues };
  }

  const lesson: Lesson = {
    id: value.id as string,
    title: value.title as string,
    level: value.level as Lesson["level"],
    objectives: [...(value.objectives as string[])],
    steps,
  };
  if (value.domain !== undefined)
    lesson.domain = value.domain as Lesson["domain"];
  if (value.topic !== undefined) lesson.topic = value.topic as string;
  if (vars !== undefined) lesson.vars = vars;

  // Belt-and-suspenders guard: every {{reference}} in prose or check fields
  // must name a variable the lesson actually defines.
  const definedVarNames = new Set(vars ? Object.keys(vars) : []);
  for (const used of usedVarNames(lesson)) {
    if (!definedVarNames.has(used)) {
      issues.push({
        path: "vars",
        label: "Variables",
        reason: `Template variable "{{${used}}}" is not defined in vars.`,
      });
    }
  }
  if (issues.length > 0) {
    return { ok: false, lesson: null, issues };
  }

  return { ok: true, lesson, issues: [] };
};

/** Validate a lesson payload and rebuild it from an explicit field allow-list
 *  so unknown properties never persist to classroom storage or student clients. */
export const sanitizeLesson = (value: unknown): Lesson | null => {
  const result = validateLesson(value);
  return result.ok ? result.lesson : null;
};

export const isLesson = (value: unknown): value is Lesson =>
  validateLesson(value).ok;

export function addImportedLesson(lessons: Lesson[], value: unknown): Lesson[] {
  const sanitized = sanitizeLesson(value);
  if (!sanitized || lessons.some(({ id }) => id === sanitized.id))
    return lessons;
  return [...lessons, sanitized];
}
