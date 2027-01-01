import type { ShowcaseShapeId } from "./math";

export const UNFOLDABLE_NETS = new Set<ShowcaseShapeId>([
  "cube",
  "prism",
  "cylinder",
  "cone",
  "pyramid",
  "sphere",
  "tetra",
  "octa",
  "triPrism",
  "hexPrism",
]);

export function hasUnfoldableNet(shape: ShowcaseShapeId | "knot"): boolean {
  return shape !== "knot" && UNFOLDABLE_NETS.has(shape);
}
