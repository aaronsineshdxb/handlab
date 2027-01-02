import { existsSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Ceilings for the eager client JS of each route, in gzip bytes.
 *
 * History:
 *   baseline 2026-09-30  /page 324.7 KB, /vr/page 321.5 KB (Three.js eager)
 *   after code splitting  /page 102.0 KB, /vr/page 102.0 KB
 *
 * Numbers below are the post-split measurements plus ~5% headroom. Do not raise
 * one to make a build pass — if a legitimate change needs more weight, say so
 * in review instead.
 *
 * Note: LazyMotion was tried and reverted. Deferring Motion's features put the
 * `m` runtime in both the layout and the lazy HandLab chunk, taking the route
 * to 348KB to interactive versus 321KB without it.
 */
const BUDGET_GZ: Record<string, number> = {
  "/page": 108 * 1024,
  "/vr/page": 108 * 1024,
  "/teacher/page": 108 * 1024,
};

const manifestPath = join(process.cwd(), ".next/app-build-manifest.json");
// No .next build means nothing to measure; skip rather than fail. CI and the
// Task 30 verification run build first.
const hasBuild = existsSync(manifestPath);

if (hasBuild) {
  describe("bundle budget", () => {
    const { pages } = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      pages: Record<string, string[]>;
    };

    const gzipOf = (files: string[]): number =>
      files
        .filter((f) => f.endsWith(".js"))
        .reduce(
          (sum, f) =>
            sum +
            gzipSync(readFileSync(join(process.cwd(), ".next", f))).length,
          0,
        );

    for (const [route, budget] of Object.entries(BUDGET_GZ)) {
      it(`${route} stays under ${(budget / 1024).toFixed(0)}KB gzip`, () => {
        const files = pages[route];
        expect(
          files,
          `route ${route} missing from build manifest`,
        ).toBeDefined();
        const gz = gzipOf(files);
        expect(
          gz,
          `${route} is ${(gz / 1024).toFixed(1)}KB gzip, budget ${(budget / 1024).toFixed(0)}KB`,
        ).toBeLessThanOrEqual(budget);
      });
    }

    it("keeps three.js out of the / route's eager chunks", () => {
      // Phase 4 splits the lab out, so the renderer loads after first paint.
      // This is the single biggest bundle win, so it gets its own assertion
      // rather than relying on the gzip ceiling alone.
      const heavy = pages["/page"].filter((f) => {
        if (!f.endsWith(".js")) return false;
        const src = readFileSync(join(process.cwd(), ".next", f), "utf8");
        return (
          src.includes("WebGLRenderer") || src.includes("PerspectiveCamera")
        );
      });
      expect(
        heavy,
        `three.js found in eager chunks: ${heavy.join(", ")}`,
      ).toHaveLength(0);
    });

    it("keeps NetSvg, SceneController, LessonPanel, ClassCard, and sanitizeLesson out of ShowcaseLab initial chunks", () => {
      const loadablePath = join(
        process.cwd(),
        ".next/react-loadable-manifest.json",
      );
      expect(
        existsSync(loadablePath),
        "react-loadable-manifest.json missing from .next build",
      ).toBe(true);

      const loadable = JSON.parse(readFileSync(loadablePath, "utf8")) as Record<
        string,
        { files?: string[] }
      >;
      const showcaseEntry = Object.entries(loadable).find(
        ([key]) => key.includes("LabEntry") && key.includes("ShowcaseLab"),
      );
      expect(
        showcaseEntry,
        "ShowcaseLab dynamic chunk group missing from react-loadable-manifest.json",
      ).toBeDefined();

      const jsFiles = (showcaseEntry![1].files ?? []).filter((f) =>
        f.endsWith(".js"),
      );
      expect(jsFiles.length).toBeGreaterThan(0);

      const forbiddenMarkers: Array<{ name: string; marker: string }> = [
        { name: "NetSvg", marker: "net-svg__accent" },
        { name: "SceneController", marker: "scene-ctrl__section" },
        { name: "LessonPanel", marker: "lesson-panel__blocked" },
        {
          name: "ClassCard",
          marker: "class ended — ask your teacher for a new code",
        },
        { name: "sanitizeLesson", marker: "sanitizeLesson" },
        {
          name: "HandCameraPipeline",
          marker: "requesting camera & loading hand model…",
        },
        { name: "HandSkeletonRenderer", marker: "rgba(61,220,132,.95)" },
        { name: "PalmDepthProvider", marker: "Palm size (baseline)" },
        {
          name: "DepthAnythingV2Provider",
          marker: "Depth Anything V2 (monocular)",
        },
        {
          name: "DepthAnythingV2Config",
          marker: "onnx-community/depth-anything-v2-small",
        },
        { name: "WorkerHandTracker", marker: "worker script failed to load" },
      ];

      const violations: string[] = [];
      for (const file of jsFiles) {
        const src = readFileSync(join(process.cwd(), ".next", file), "utf8");
        for (const { name, marker } of forbiddenMarkers) {
          if (src.includes(marker)) {
            violations.push(`${name} (${file})`);
          }
        }
      }

      expect(
        violations,
        `Lazy-only modules found in ShowcaseLab initial chunks: ${violations.join(", ")}`,
      ).toHaveLength(0);
    });

    it("keeps LiveClassDesk and classroom errorMessages out of /teacher/page eager chunks", () => {
      const jsFiles = pages["/teacher/page"].filter((f) => f.endsWith(".js"));
      expect(jsFiles.length).toBeGreaterThan(0);

      const forbiddenMarkers: Array<{ name: string; marker: string }> = [
        {
          name: "mapClassroomError (404)",
          marker: "This class session is no longer active on the server.",
        },
        {
          name: "mapClassroomError (401)",
          marker: "This teacher desk is no longer authorized for that class.",
        },
        {
          name: "mapClassroomError (network)",
          marker: "Couldn't reach the classroom server.",
        },
        {
          name: "LiveClassDesk roster table",
          marker: "Student progress roster",
        },
        {
          name: "LiveClassDesk empty roster copy",
          marker: "No students yet — share the code.",
        },
        {
          name: "LiveClassDesk close confirmation",
          marker: "Close this live class?",
        },
      ];

      const violations: string[] = [];
      for (const file of jsFiles) {
        const src = readFileSync(join(process.cwd(), ".next", file), "utf8");
        for (const { name, marker } of forbiddenMarkers) {
          if (src.includes(marker)) {
            violations.push(`${name} (${file})`);
          }
        }
      }

      expect(
        violations,
        `Live-only modules found in /teacher/page eager chunks: ${violations.join(", ")}`,
      ).toHaveLength(0);
    });

    it("keeps SceneController out of HandLabVR initial chunks", () => {
      const loadablePath = join(
        process.cwd(),
        ".next/react-loadable-manifest.json",
      );
      expect(
        existsSync(loadablePath),
        "react-loadable-manifest.json missing from .next build",
      ).toBe(true);

      const loadable = JSON.parse(readFileSync(loadablePath, "utf8")) as Record<
        string,
        { files?: string[] }
      >;
      const vrEntry = Object.entries(loadable).find(
        ([key]) => key.includes("VrEntry") && key.includes("HandLabVR"),
      );
      expect(
        vrEntry,
        "HandLabVR dynamic chunk group missing from react-loadable-manifest.json",
      ).toBeDefined();

      const jsFiles = (vrEntry![1].files ?? []).filter((f) =>
        f.endsWith(".js"),
      );
      expect(jsFiles.length).toBeGreaterThan(0);

      const violations: string[] = [];
      for (const file of jsFiles) {
        const src = readFileSync(join(process.cwd(), ".next", file), "utf8");
        if (src.includes("scene-ctrl__section")) {
          violations.push(`SceneController (${file})`);
        }
      }

      expect(
        violations,
        `Lazy-only modules found in HandLabVR initial chunks: ${violations.join(", ")}`,
      ).toHaveLength(0);
    });
  });
} else {
  describe.skip("bundle budget (requires a production build)", () => {
    it("requires a production build", () => {});
  });
}
