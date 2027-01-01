"use client";

import { useId } from "react";
import {
  SHAPE_DEFS,
  withDims,
  type ShapeDims,
  type ShowcaseShapeId,
} from "../lib/geometry/math";

const UNFOLDABLE_NETS = new Set<ShowcaseShapeId>([
  "cube",
  "prism",
  "cylinder",
  "cone",
  "pyramid",
  "tetra",
  "octa",
  "triPrism",
  "hexPrism",
]);

export function hasUnfoldableNet(shape: ShowcaseShapeId | "knot"): boolean {
  return shape !== "knot" && UNFOLDABLE_NETS.has(shape);
}

export interface NetSvgProps {
  shape: ShowcaseShapeId;
  dims?: ShapeDims;
  /** Face separation factor in [0, 1]. 0 joins faces flush along fold creases. */
  spacing?: number;
  /** @deprecated Use `spacing` instead. */
  unfold?: number;
}

const fmt = (n: number): string => n.toFixed(2);
const pos = (v: number, fallback: number): number =>
  Number.isFinite(v) && v > 0 ? v : fallback;
const n1 = (v: number): number => Number(v.toFixed(1));

/** Flat-top / flat-bottom regular hexagon of circumradius `r` (edge length = `r`,
 *  apothem = `r * sqrt(3) / 2`) so top and bottom edges hinge flush along horizontal lines. */
function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pts.push(
      `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`,
    );
  }
  return pts.join(" ");
}

/** 2D net previews (SVG, proportional to live dims with configurable face spacing). */
export default function NetSvg({ shape, dims, spacing, unfold }: NetSvgProps) {
  const titleId = useId();
  const descId = useId();
  const rawSpacing = spacing ?? unfold ?? 0;
  const sFactor = Number.isFinite(rawSpacing)
    ? Math.max(0, Math.min(1, rawSpacing))
    : 0;
  const d = withDims(shape, dims ?? {});
  const defaults = SHAPE_DEFS[shape].defaults;

  const ink = "var(--color-ink)";
  const muted = "var(--color-muted)";
  const fill = "var(--color-paper-2)";
  const acc = "var(--color-accent)";
  const mono = "var(--font-mono, ui-monospace, monospace)";
  const style = { stroke: ink, strokeWidth: 1.4, fill };
  const accStyle = {
    stroke: acc,
    strokeWidth: 1.4,
    className: "net-svg__accent",
  };
  const foldStyle = {
    stroke: sFactor === 0 ? acc : muted,
    strokeWidth: 1.15,
    strokeDasharray: "3 2.5",
    fill: "none",
  };
  const labelStyle = {
    fontFamily: mono,
    fontSize: 8.5,
    fill: ink,
    "aria-hidden": true as const,
  };
  const gap = sFactor * 10;
  const cornerR = gap > 0 ? 3 : 0;

  if (shape === "cube") {
    const a = pos(d.a, defaults.a);
    const vbW = 240;
    const vbH = 264;
    const padX = 16;
    const padTop = 12;
    const padBottom = 26;
    const availW = Math.max(20, vbW - 2 * padX - 2 * gap);
    const availH = Math.max(20, vbH - padTop - padBottom - 3 * gap);
    const scale = Math.min(availW / (3 * a), availH / (4 * a));
    const s = a * scale;
    const cells: [number, number][] = [
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [1, 2],
      [1, 3],
    ];
    const totalW = 3 * s + 2 * gap;
    const totalH = 4 * s + 3 * gap;
    const ox = (vbW - totalW) / 2;
    const oy = padTop + (vbH - padTop - padBottom - totalH) / 2;
    const inset = Math.min(5, s * 0.14);

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Cube net</title>
        <desc id={descId}>
          Unfolded cube net showing 6 square faces of edge a = {fmt(a)} cm
          connected along dashed fold lines.
        </desc>
        {cells.map(([cx, cy], i) => (
          <rect
            key={i}
            x={n1(ox + cx * (s + gap))}
            y={n1(oy + cy * (s + gap))}
            width={n1(s)}
            height={n1(s)}
            {...(cx === 1 && cy === 1 ? accStyle : style)}
            rx={cornerR}
          />
        ))}
        {/* dashed hinge guides along central spine */}
        <line
          x1={n1(ox + s + gap + inset)}
          y1={n1(oy + s + gap / 2)}
          x2={n1(ox + 2 * s + gap - inset)}
          y2={n1(oy + s + gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(ox + s + gap + inset)}
          y1={n1(oy + 2 * s + 1.5 * gap)}
          x2={n1(ox + 2 * s + gap - inset)}
          y2={n1(oy + 2 * s + 1.5 * gap)}
          {...foldStyle}
        />
        <line
          x1={n1(ox + s + gap + inset)}
          y1={n1(oy + 3 * s + 2.5 * gap)}
          x2={n1(ox + 2 * s + gap - inset)}
          y2={n1(oy + 3 * s + 2.5 * gap)}
          {...foldStyle}
        />
        <line
          x1={n1(ox + s + gap / 2)}
          y1={n1(oy + s + gap + inset)}
          x2={n1(ox + s + gap / 2)}
          y2={n1(oy + 2 * s + gap - inset)}
          {...foldStyle}
        />
        <line
          x1={n1(ox + 2 * s + 1.5 * gap)}
          y1={n1(oy + s + gap + inset)}
          x2={n1(ox + 2 * s + 1.5 * gap)}
          y2={n1(oy + 2 * s + gap - inset)}
          {...foldStyle}
        />
        {s >= 28 && (
          <text
            x={n1(ox + 1.5 * s + gap)}
            y={n1(oy + 1.5 * s + gap + 3)}
            textAnchor="middle"
            {...labelStyle}
          >
            a
          </text>
        )}
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          a = {fmt(a)} cm
        </text>
      </svg>
    );
  }

  if (shape === "cylinder") {
    const r = pos(d.r, defaults.r);
    const h = pos(d.h, defaults.h);
    const circ = 2 * Math.PI * r;
    const vbW = 260;
    const vbH = 200;
    const padLeft = 12;
    const padRight = 68;
    const padTop = 10;
    const padBottom = 22;
    const availW = Math.max(20, vbW - padLeft - padRight);
    const availH = Math.max(20, vbH - padTop - padBottom - 2 * gap);
    const scale = Math.min(availW / circ, availH / (h + 4 * r));

    const bw = circ * scale;
    const bh = h * scale;
    const rPx = r * scale;
    const totalH = bh + 4 * rPx + 2 * gap;
    const cx = padLeft + availW / 2;
    const bx = cx - bw / 2;
    const topY = padTop + (vbH - padTop - padBottom - totalH) / 2;
    const topCy = topY + rPx;
    const by = topY + 2 * rPx + gap;
    const botCy = by + bh + gap + rPx;
    const labelInside = bh >= 16 && bw >= 86;

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Cylinder net</title>
        <desc id={descId}>
          Unfolded cylinder net showing two circular bases of radius r ={" "}
          {fmt(r)} cm and a rectangular lateral surface of width 2πr ={" "}
          {fmt(circ)} cm and height h = {fmt(h)} cm.
        </desc>
        <rect
          x={n1(bx)}
          y={n1(by)}
          width={n1(bw)}
          height={n1(bh)}
          {...style}
          rx={cornerR}
        />
        <circle cx={n1(cx)} cy={n1(topCy)} r={n1(rPx)} {...accStyle} />
        <circle cx={n1(cx)} cy={n1(botCy)} r={n1(rPx)} {...accStyle} />
        {/* Dashed fold creases */}
        <line
          x1={n1(bx)}
          y1={n1(by - gap / 2)}
          x2={n1(bx + bw)}
          y2={n1(by - gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(bx)}
          y1={n1(by + bh + gap / 2)}
          x2={n1(bx + bw)}
          y2={n1(by + bh + gap / 2)}
          {...foldStyle}
        />
        {/* Radius guide on top cap */}
        <line
          x1={n1(cx)}
          y1={n1(topCy)}
          x2={n1(cx + rPx)}
          y2={n1(topCy)}
          stroke={acc}
          strokeWidth={1}
          strokeDasharray="2 2"
        />
        <text x={n1(cx + rPx + 5)} y={n1(topCy + 3)} {...labelStyle}>
          r = {fmt(r)} cm
        </text>
        {/* Height callout beside right vertical edge */}
        <text x={n1(bx + bw + 5)} y={n1(by + bh / 2 + 3)} {...labelStyle}>
          h = {fmt(h)} cm
        </text>
        {/* Circumference callout inside lateral band or centered below */}
        <text
          x={n1(cx)}
          y={labelInside ? n1(by + bh / 2 + 3) : vbH - 6}
          textAnchor="middle"
          {...labelStyle}
        >
          2πr = {fmt(circ)} cm
        </text>
      </svg>
    );
  }

  if (shape === "cone") {
    const r = pos(d.r, defaults.r);
    const h = pos(d.h, defaults.h);
    const slant = Math.hypot(r, h);
    const theta = (2 * Math.PI * r) / slant;
    const halfAng = theta / 2;
    const deg = Math.round((theta * 180) / Math.PI);
    const largeArc = theta > Math.PI ? 1 : 0;

    // Exact bounding box in model coordinates with apex at (0, 0)
    const sectorMinY = halfAng > Math.PI / 2 ? slant * Math.cos(halfAng) : 0;
    const sectorHalfW =
      halfAng > Math.PI / 2 ? slant : slant * Math.sin(halfAng);
    const rawW = 2 * Math.max(sectorHalfW, r);
    const rawH = slant - sectorMinY + 2 * r;

    const vbW = 260;
    const vbH = 220;
    const padX = 16;
    const padTop = 12;
    const padBottom = 26;
    const availW = Math.max(20, vbW - 2 * padX);
    const availH = Math.max(20, vbH - padTop - padBottom - gap);
    const scale = Math.min(availW / rawW, availH / rawH);

    const R = slant * scale;
    const baseR = r * scale;
    const totalH = rawH * scale + gap;
    const ax = vbW / 2;
    const ay =
      padTop + (vbH - padTop - padBottom - totalH) / 2 - sectorMinY * scale;
    const lx = ax - R * Math.sin(halfAng);
    const ly = ay + R * Math.cos(halfAng);
    const rx = ax + R * Math.sin(halfAng);
    const ry = ly;
    const baseCy = ay + R + gap + baseR;
    const hingeHalf = Math.min(14, Math.max(6, baseR * 0.6));

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Cone net</title>
        <desc id={descId}>
          Unfolded cone net showing a circular sector of slant height ℓ ={" "}
          {fmt(slant)} cm and angle {deg}° with a circular base of radius r ={" "}
          {fmt(r)} cm.
        </desc>
        <path
          d={`M ${lx.toFixed(1)} ${ly.toFixed(1)} L ${ax.toFixed(1)} ${ay.toFixed(1)} L ${rx.toFixed(1)} ${ry.toFixed(1)} A ${R.toFixed(1)} ${R.toFixed(1)} 0 ${largeArc} 1 ${lx.toFixed(1)} ${ly.toFixed(1)} Z`}
          {...style}
        />
        <circle cx={n1(ax)} cy={n1(baseCy)} r={n1(baseR)} {...accStyle} />
        <line
          x1={n1(ax - hingeHalf)}
          y1={n1(ay + R + gap / 2)}
          x2={n1(ax + hingeHalf)}
          y2={n1(ay + R + gap / 2)}
          {...foldStyle}
        />
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          r = {fmt(r)} cm · ℓ = {fmt(slant)} cm · {deg}°
        </text>
      </svg>
    );
  }

  if (shape === "pyramid") {
    const a = pos(d.a, defaults.a);
    const h = pos(d.h, defaults.h);
    const slant = Math.hypot(a / 2, h);
    const rawSize = a + 2 * slant;

    const vbW = 260;
    const vbH = 224;
    const padX = 16;
    const padTop = 12;
    const padBottom = 26;
    const availW = Math.max(20, vbW - 2 * padX - 2 * gap);
    const availH = Math.max(20, vbH - padTop - padBottom - 2 * gap);
    const scale = Math.min(availW / rawSize, availH / rawSize);

    const s = a * scale;
    const alt = slant * scale;
    const half = s / 2;
    const cx = vbW / 2;
    const cy = padTop + (vbH - padTop - padBottom) / 2;
    const inset = Math.min(5, s * 0.14);

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Pyramid net</title>
        <desc id={descId}>
          Unfolded square pyramid net showing 1 square base of side a = {fmt(a)}{" "}
          cm and 4 triangular lateral faces of slant height ℓ = {fmt(slant)} cm.
        </desc>
        <rect
          x={n1(cx - half)}
          y={n1(cy - half)}
          width={n1(s)}
          height={n1(s)}
          {...style}
          rx={cornerR}
        />
        <polygon
          points={`${n1(cx - half)},${n1(cy - half - gap)} ${n1(cx + half)},${n1(cy - half - gap)} ${n1(cx)},${n1(cy - half - gap - alt)}`}
          {...accStyle}
        />
        <polygon
          points={`${n1(cx - half)},${n1(cy + half + gap)} ${n1(cx + half)},${n1(cy + half + gap)} ${n1(cx)},${n1(cy + half + gap + alt)}`}
          {...accStyle}
        />
        <polygon
          points={`${n1(cx - half - gap)},${n1(cy - half)} ${n1(cx - half - gap)},${n1(cy + half)} ${n1(cx - half - gap - alt)},${n1(cy)}`}
          {...accStyle}
        />
        <polygon
          points={`${n1(cx + half + gap)},${n1(cy - half)} ${n1(cx + half + gap)},${n1(cy + half)} ${n1(cx + half + gap + alt)},${n1(cy)}`}
          {...accStyle}
        />
        <line
          x1={n1(cx - half + inset)}
          y1={n1(cy - half - gap / 2)}
          x2={n1(cx + half - inset)}
          y2={n1(cy - half - gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(cx - half + inset)}
          y1={n1(cy + half + gap / 2)}
          x2={n1(cx + half - inset)}
          y2={n1(cy + half + gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(cx - half - gap / 2)}
          y1={n1(cy - half + inset)}
          x2={n1(cx - half - gap / 2)}
          y2={n1(cy + half - inset)}
          {...foldStyle}
        />
        <line
          x1={n1(cx + half + gap / 2)}
          y1={n1(cy - half + inset)}
          x2={n1(cx + half + gap / 2)}
          y2={n1(cy + half - inset)}
          {...foldStyle}
        />
        {s >= 28 && (
          <text x={n1(cx)} y={n1(cy + 3)} textAnchor="middle" {...labelStyle}>
            a
          </text>
        )}
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          a = {fmt(a)} cm · ℓ = {fmt(slant)} cm
        </text>
      </svg>
    );
  }

  if (shape === "prism") {
    const w = pos(d.w, defaults.w);
    const h = pos(d.h, defaults.h);
    const depth = pos(d.d, defaults.d);
    const rawW = 2 * w + 2 * depth;
    const rawH = h + 2 * depth;

    const vbW = 280;
    const vbH = 216;
    const padX = 14;
    const padTop = 12;
    const padBottom = 26;
    const availW = Math.max(20, vbW - 2 * padX - 3 * gap);
    const availH = Math.max(20, vbH - padTop - padBottom - 2 * gap);
    const scale = Math.min(availW / rawW, availH / rawH);

    const widths = [w * scale, depth * scale, w * scale, depth * scale];
    const hPx = h * scale;
    const capH = depth * scale;
    const totalW = widths.reduce((sum, val) => sum + val, 0) + 3 * gap;
    const totalH = hPx + 2 * capH + 2 * gap;
    const ox = (vbW - totalW) / 2;
    const topY = padTop + (vbH - padTop - padBottom - totalH) / 2;
    const by = topY + capH + gap;
    const xs: number[] = [];
    let curX = ox;
    for (const fw of widths) {
      xs.push(curX);
      curX += fw + gap;
    }
    const vInset = Math.min(5, hPx * 0.14);
    const hInset = Math.min(5, widths[0] * 0.14);

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Rectangular prism net</title>
        <desc id={descId}>
          Unfolded rectangular prism net showing 4 rectangular lateral faces and
          2 caps for width w = {fmt(w)} cm, height h = {fmt(h)} cm, and depth d
          = {fmt(depth)} cm.
        </desc>
        {widths.map((fw, i) => (
          <rect
            key={i}
            x={n1(xs[i])}
            y={n1(by)}
            width={n1(fw)}
            height={n1(hPx)}
            {...style}
            rx={cornerR}
          />
        ))}
        <rect
          x={n1(xs[0])}
          y={n1(by - gap - capH)}
          width={n1(widths[0])}
          height={n1(capH)}
          {...accStyle}
          rx={cornerR}
        />
        <rect
          x={n1(xs[0])}
          y={n1(by + hPx + gap)}
          width={n1(widths[0])}
          height={n1(capH)}
          {...accStyle}
          rx={cornerR}
        />
        {[0, 1, 2].map((i) => (
          <line
            key={`f-${i}`}
            x1={n1(xs[i] + widths[i] + gap / 2)}
            y1={n1(by + vInset)}
            x2={n1(xs[i] + widths[i] + gap / 2)}
            y2={n1(by + hPx - vInset)}
            {...foldStyle}
          />
        ))}
        <line
          x1={n1(xs[0] + hInset)}
          y1={n1(by - gap / 2)}
          x2={n1(xs[0] + widths[0] - hInset)}
          y2={n1(by - gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(xs[0] + hInset)}
          y1={n1(by + hPx + gap / 2)}
          x2={n1(xs[0] + widths[0] - hInset)}
          y2={n1(by + hPx + gap / 2)}
          {...foldStyle}
        />
        {widths[0] >= 22 && hPx >= 18 && (
          <text
            x={n1(xs[0] + widths[0] / 2)}
            y={n1(by + hPx / 2 + 3)}
            textAnchor="middle"
            {...labelStyle}
          >
            w
          </text>
        )}
        {widths[1] >= 18 && hPx >= 18 && (
          <text
            x={n1(xs[1] + widths[1] / 2)}
            y={n1(by + hPx / 2 + 3)}
            textAnchor="middle"
            {...labelStyle}
          >
            d
          </text>
        )}
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          w = {fmt(w)} · h = {fmt(h)} · d = {fmt(depth)} cm
        </text>
      </svg>
    );
  }

  if (shape === "tetra") {
    const a = pos(d.a, defaults.a);
    const vbW = 260;
    const vbH = 216;
    const padX = 16;
    const padTop = 12;
    const padBottom = 26;
    const sqrt3 = Math.sqrt(3);
    const availW = Math.max(20, vbW - 2 * padX - 2 * gap);
    const availH = Math.max(20, vbH - padTop - padBottom - 1.5 * gap);
    const scale = Math.min(availW / (2 * a), availH / (a * sqrt3));
    const s = a * scale;
    const triH = (s * sqrt3) / 2;

    const cx = vbW / 2;
    // Overall vertical span at gap=0 is 2*triH: top apex at topY, bottom edge at topY + 2*triH
    const topY = padTop + (vbH - padTop - padBottom - 2 * triH) / 2;
    const ay = topY + triH;
    const ax = cx - s / 2;
    const bx = cx + s / 2;
    const by = ay;
    const vx = cx;
    const vy = topY + 2 * triH;

    const nTop = { x: 0, y: -1 };
    const nLeft = { x: -sqrt3 / 2, y: 0.5 };
    const nRight = { x: sqrt3 / 2, y: 0.5 };
    const shift = (x: number, y: number, n: { x: number; y: number }) =>
      `${(x + n.x * gap).toFixed(1)},${(y + n.y * gap).toFixed(1)}`;

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Tetrahedron net</title>
        <desc id={descId}>
          Unfolded tetrahedron net showing 4 equilateral triangular faces of
          edge a = {fmt(a)} cm.
        </desc>
        <polygon
          points={`${ax.toFixed(1)},${ay.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)} ${vx.toFixed(1)},${vy.toFixed(1)}`}
          {...style}
        />
        {/* Top face */}
        <polygon
          points={`${shift(ax, ay, nTop)} ${shift(bx, by, nTop)} ${shift(cx, ay - triH, nTop)}`}
          {...accStyle}
        />
        {/* Bottom-left face */}
        <polygon
          points={`${shift(ax, ay, nLeft)} ${shift(vx, vy, nLeft)} ${shift(ax - s / 2, vy, nLeft)}`}
          {...accStyle}
        />
        {/* Bottom-right face */}
        <polygon
          points={`${shift(bx, by, nRight)} ${shift(vx, vy, nRight)} ${shift(bx + s / 2, vy, nRight)}`}
          {...accStyle}
        />
        {/* Fold creases along the 3 shared edges of the central triangle */}
        <line
          x1={n1(ax + 4)}
          y1={n1(ay + (nTop.y * gap) / 2)}
          x2={n1(bx - 4)}
          y2={n1(by + (nTop.y * gap) / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(ax + (nLeft.x * gap) / 2 + 2)}
          y1={n1(ay + (nLeft.y * gap) / 2 + 3)}
          x2={n1(vx + (nLeft.x * gap) / 2 - 2)}
          y2={n1(vy + (nLeft.y * gap) / 2 - 3)}
          {...foldStyle}
        />
        <line
          x1={n1(bx + (nRight.x * gap) / 2 - 2)}
          y1={n1(by + (nRight.y * gap) / 2 + 3)}
          x2={n1(vx + (nRight.x * gap) / 2 + 2)}
          y2={n1(vy + (nRight.y * gap) / 2 - 3)}
          {...foldStyle}
        />
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          a = {fmt(a)} cm
        </text>
      </svg>
    );
  }

  if (shape === "octa") {
    const a = pos(d.a, defaults.a);
    const sqrt3 = Math.sqrt(3);
    const vbW = 260;
    const vbH = 196;
    const padX = 14;
    const padTop = 10;
    const padBottom = 24;
    const availW = Math.max(20, vbW - 2 * padX - 5 * gap);
    const availH = Math.max(20, vbH - padTop - padBottom - 2 * gap);
    const scale = Math.min(availW / (3.5 * a), availH / ((3 * a * sqrt3) / 2));

    const s = a * scale;
    const triH = (s * sqrt3) / 2;
    const dx = s / 2 + gap;
    const totalW = 5 * dx + s;
    const ox = (vbW - totalW) / 2;
    const oy = padTop + (vbH - padTop - padBottom - triH) / 2;
    const tris: { pts: string; accent: boolean }[] = [];
    const folds: { x1: number; y1: number; x2: number; y2: number }[] = [];

    for (let i = 0; i < 6; i++) {
      const x = ox + i * dx;
      const up = i % 2 === 0;
      if (up) {
        tris.push({
          pts: `${x.toFixed(1)},${(oy + triH).toFixed(1)} ${(x + s).toFixed(1)},${(oy + triH).toFixed(1)} ${(x + s / 2).toFixed(1)},${oy.toFixed(1)}`,
          accent: i === 2,
        });
      } else {
        tris.push({
          pts: `${x.toFixed(1)},${oy.toFixed(1)} ${(x + s).toFixed(1)},${oy.toFixed(1)} ${(x + s / 2).toFixed(1)},${(oy + triH).toFixed(1)}`,
          accent: i === 3,
        });
      }
      if (i < 5) {
        const midX = x + s / 2 + gap / 2;
        if (up) {
          folds.push({
            x1: midX + s * 0.08,
            y1: oy + triH * 0.16,
            x2: midX + s * 0.42,
            y2: oy + triH * 0.84,
          });
        } else {
          folds.push({
            x1: midX + s * 0.42,
            y1: oy + triH * 0.16,
            x2: midX + s * 0.08,
            y2: oy + triH * 0.84,
          });
        }
      }
    }
    const tx = ox + 1 * dx;
    folds.push({
      x1: tx + 4,
      y1: oy - gap / 2,
      x2: tx + s - 4,
      y2: oy - gap / 2,
    });
    tris.push({
      pts: `${tx.toFixed(1)},${(oy - gap).toFixed(1)} ${(tx + s).toFixed(1)},${(oy - gap).toFixed(1)} ${(tx + s / 2).toFixed(1)},${(oy - gap - triH).toFixed(1)}`,
      accent: true,
    });
    const bx = ox + 4 * dx;
    folds.push({
      x1: bx + 4,
      y1: oy + triH + gap / 2,
      x2: bx + s - 4,
      y2: oy + triH + gap / 2,
    });
    tris.push({
      pts: `${bx.toFixed(1)},${(oy + triH + gap).toFixed(1)} ${(bx + s).toFixed(1)},${(oy + triH + gap).toFixed(1)} ${(bx + s / 2).toFixed(1)},${(oy + 2 * triH + gap).toFixed(1)}`,
      accent: true,
    });

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Octahedron net</title>
        <desc id={descId}>
          Unfolded octahedron net showing 8 equilateral triangular faces of edge
          a = {fmt(a)} cm along dashed fold guides.
        </desc>
        {tris.map((t, i) => (
          <polygon key={i} points={t.pts} {...(t.accent ? accStyle : style)} />
        ))}
        {folds.map((f, i) => (
          <line
            key={`of-${i}`}
            x1={f.x1.toFixed(1)}
            y1={f.y1.toFixed(1)}
            x2={f.x2.toFixed(1)}
            y2={f.y2.toFixed(1)}
            {...foldStyle}
          />
        ))}
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          a = {fmt(a)} cm
        </text>
      </svg>
    );
  }

  if (shape === "triPrism") {
    const a = pos(d.a, defaults.a);
    const h = pos(d.h, defaults.h);
    const sqrt3 = Math.sqrt(3);
    const rawW = 3 * a;
    const rawH = h + a * sqrt3;

    const vbW = 260;
    const vbH = 216;
    const padX = 16;
    const padTop = 12;
    const padBottom = 26;
    const availW = Math.max(20, vbW - 2 * padX - 2 * gap);
    const availH = Math.max(20, vbH - padTop - padBottom - 2 * gap);
    const scale = Math.min(availW / rawW, availH / rawH);

    const fw = a * scale;
    const fh = h * scale;
    const th = (fw * sqrt3) / 2;
    const totalW = 3 * fw + 2 * gap;
    const totalH = fh + 2 * th + 2 * gap;
    const ox = (vbW - totalW) / 2;
    const by = padTop + (vbH - padTop - padBottom - totalH) / 2 + th + gap;
    const midX = ox + fw + gap;
    const vInset = Math.min(5, fh * 0.14);
    const hInset = Math.min(5, fw * 0.14);

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Triangular prism net</title>
        <desc id={descId}>
          Unfolded triangular prism net showing 3 rectangular lateral faces and
          2 equilateral triangular caps for side a = {fmt(a)} cm and length h ={" "}
          {fmt(h)} cm.
        </desc>
        {[0, 1, 2].map((i) => (
          <rect
            key={i}
            x={n1(ox + i * (fw + gap))}
            y={n1(by)}
            width={n1(fw)}
            height={n1(fh)}
            {...style}
            rx={cornerR}
          />
        ))}
        <polygon
          points={`${n1(midX)},${n1(by - gap)} ${n1(midX + fw)},${n1(by - gap)} ${n1(midX + fw / 2)},${n1(by - gap - th)}`}
          {...accStyle}
        />
        <polygon
          points={`${n1(midX)},${n1(by + fh + gap)} ${n1(midX + fw)},${n1(by + fh + gap)} ${n1(midX + fw / 2)},${n1(by + fh + gap + th)}`}
          {...accStyle}
        />
        <line
          x1={n1(ox + fw + gap / 2)}
          y1={n1(by + vInset)}
          x2={n1(ox + fw + gap / 2)}
          y2={n1(by + fh - vInset)}
          {...foldStyle}
        />
        <line
          x1={n1(midX + fw + gap / 2)}
          y1={n1(by + vInset)}
          x2={n1(midX + fw + gap / 2)}
          y2={n1(by + fh - vInset)}
          {...foldStyle}
        />
        <line
          x1={n1(midX + hInset)}
          y1={n1(by - gap / 2)}
          x2={n1(midX + fw - hInset)}
          y2={n1(by - gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(midX + hInset)}
          y1={n1(by + fh + gap / 2)}
          x2={n1(midX + fw - hInset)}
          y2={n1(by + fh + gap / 2)}
          {...foldStyle}
        />
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          a = {fmt(a)} cm · h = {fmt(h)} cm
        </text>
      </svg>
    );
  }

  if (shape === "hexPrism") {
    const a = pos(d.a, defaults.a);
    const h = pos(d.h, defaults.h);
    const sqrt3 = Math.sqrt(3);
    const hGap = gap * 0.65;
    const rawW = 6 * a;
    const rawH = h + 2 * a * sqrt3;

    const vbW = 280;
    const vbH = 216;
    const padX = 14;
    const padTop = 12;
    const padBottom = 26;
    const availW = Math.max(20, vbW - 2 * padX - 5 * hGap);
    const availH = Math.max(20, vbH - padTop - padBottom - 2 * gap);
    const scale = Math.min(availW / rawW, availH / rawH);

    const fw = a * scale;
    const fh = h * scale;
    const hexR = fw;
    const apothem = (hexR * sqrt3) / 2;
    const step = fw + hGap;
    const totalW = 6 * fw + 5 * hGap;
    const totalH = fh + 4 * apothem + 2 * gap;
    const ox = (vbW - totalW) / 2;
    const by =
      padTop + (vbH - padTop - padBottom - totalH) / 2 + 2 * apothem + gap;
    const capX = ox + 2 * step;
    const capCx = capX + fw / 2;
    const vInset = Math.min(5, fh * 0.14);
    const hInset = Math.min(4, fw * 0.14);
    const hexCornerR = gap > 0 ? 2 : 0;

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="net-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <title id={titleId}>Hexagonal prism net</title>
        <desc id={descId}>
          Unfolded hexagonal prism net showing 6 rectangular lateral faces and 2
          regular hexagonal caps for side a = {fmt(a)} cm and height h ={" "}
          {fmt(h)} cm.
        </desc>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <rect
            key={i}
            x={n1(ox + i * step)}
            y={n1(by)}
            width={n1(fw)}
            height={n1(fh)}
            {...style}
            rx={hexCornerR}
          />
        ))}
        <polygon
          points={hexPoints(capCx, by - gap - apothem, hexR)}
          {...accStyle}
        />
        <polygon
          points={hexPoints(capCx, by + fh + gap + apothem, hexR)}
          {...accStyle}
        />
        {[0, 1, 2, 3, 4].map((i) => (
          <line
            key={`hf-${i}`}
            x1={n1(ox + i * step + fw + hGap / 2)}
            y1={n1(by + vInset)}
            x2={n1(ox + i * step + fw + hGap / 2)}
            y2={n1(by + fh - vInset)}
            {...foldStyle}
          />
        ))}
        {/* Horizontal dashed fold lines where flat hex edges hinge onto face 2 */}
        <line
          x1={n1(capX + hInset)}
          y1={n1(by - gap / 2)}
          x2={n1(capX + fw - hInset)}
          y2={n1(by - gap / 2)}
          {...foldStyle}
        />
        <line
          x1={n1(capX + hInset)}
          y1={n1(by + fh + gap / 2)}
          x2={n1(capX + fw - hInset)}
          y2={n1(by + fh + gap / 2)}
          {...foldStyle}
        />
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...labelStyle}
          fill={muted}
        >
          a = {fmt(a)} cm · h = {fmt(h)} cm
        </text>
      </svg>
    );
  }

  const def = SHAPE_DEFS[shape];
  return (
    <div className="net-empty">
      <b>{def.label} net</b>
      <span>
        Non-developable or unsupported flat net — use Studio wireframe to
        inspect the full 3D structure.
      </span>
    </div>
  );
}
