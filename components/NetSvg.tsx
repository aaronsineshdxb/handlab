"use client";

import { useId, type ReactNode } from "react";
import {
  SHAPE_DEFS,
  withDims,
  type ShapeDims,
  type ShowcaseShapeId,
} from "../lib/geometry/math";
export { hasUnfoldableNet } from "../lib/geometry/netSupport";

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
const centerY = (
  vbH: number,
  padTop: number,
  padBottom: number,
  contentH = 0,
): number => padTop + (vbH - padTop - padBottom - contentH) / 2;
const foldInset = (span: number, maxInset = 5): number =>
  Math.min(maxInset, span * 0.14);
const fitScale = (
  vbW: number,
  vbH: number,
  padX: number,
  padTop: number,
  padBottom: number,
  rawW: number,
  rawH: number,
  gapW = 0,
  gapH = 0,
): number => {
  const availW = Math.max(20, vbW - 2 * padX - gapW);
  const availH = Math.max(20, vbH - padTop - padBottom - gapH);
  return Math.min(availW / rawW, availH / rawH);
};

const INK = "var(--color-ink)";
const MUTED = "var(--color-muted)";
const FILL = "var(--color-paper-2)";
const ACC = "var(--color-accent)";
const MONO = "var(--font-mono, ui-monospace, monospace)";
const STYLE = { stroke: INK, strokeWidth: 1.4, fill: FILL };
const ACC_STYLE = {
  stroke: ACC,
  strokeWidth: 1.4,
  className: "net-svg__accent",
};
const LABEL_STYLE = {
  fontFamily: MONO,
  fontSize: 8.5,
  fill: INK,
  "aria-hidden": true as const,
};

interface FoldStyle {
  stroke: string;
  strokeWidth: number;
  strokeDasharray: string;
  fill: string;
}

const coord = (v: number | string): number | string =>
  typeof v === "number" ? n1(v) : v;

function FoldLine({
  x1,
  y1,
  x2,
  y2,
  foldStyle,
}: {
  x1: number | string;
  y1: number | string;
  x2: number | string;
  y2: number | string;
  foldStyle: FoldStyle;
}) {
  return (
    <line
      x1={coord(x1)}
      y1={coord(y1)}
      x2={coord(x2)}
      y2={coord(y2)}
      {...foldStyle}
    />
  );
}

function CapFoldLines({
  x,
  width,
  inset = 0,
  bandY,
  bandH,
  gap,
  foldStyle,
}: {
  x: number;
  width: number;
  inset?: number;
  bandY: number;
  bandH: number;
  gap: number;
  foldStyle: FoldStyle;
}) {
  const x1 = x + inset;
  const x2 = x + width - inset;
  return (
    <>
      <FoldLine
        x1={x1}
        y1={bandY - gap / 2}
        x2={x2}
        y2={bandY - gap / 2}
        foldStyle={foldStyle}
      />
      <FoldLine
        x1={x1}
        y1={bandY + bandH + gap / 2}
        x2={x2}
        y2={bandY + bandH + gap / 2}
        foldStyle={foldStyle}
      />
    </>
  );
}

function NetSvgFrame({
  vbW,
  vbH,
  titleId,
  descId,
  title,
  desc,
  footer,
  children,
}: {
  vbW: number;
  vbH: number;
  titleId: string;
  descId: string;
  title: string;
  desc: string;
  footer?: string;
  children: ReactNode;
}) {
  return (
    <svg
      viewBox={`0 0 ${vbW} ${vbH}`}
      className="net-svg"
      role="img"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      <title id={titleId}>{title}</title>
      <desc id={descId}>{desc}</desc>
      {children}
      {footer !== undefined && (
        <text
          x={vbW / 2}
          y={vbH - 8}
          textAnchor="middle"
          {...LABEL_STYLE}
          fill={MUTED}
        >
          {footer}
        </text>
      )}
    </svg>
  );
}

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

  const foldStyle: FoldStyle = {
    stroke: sFactor === 0 ? ACC : MUTED,
    strokeWidth: 1.15,
    strokeDasharray: "3 2.5",
    fill: "none",
  };
  const gap = sFactor * 10;
  const cornerR = gap > 0 ? 3 : 0;

  if (shape === "cube") {
    const a = pos(d.a, defaults.a);
    const vbW = 240;
    const vbH = 264;
    const padTop = 12;
    const padBottom = 26;
    const scale = fitScale(
      vbW,
      vbH,
      16,
      padTop,
      padBottom,
      3 * a,
      4 * a,
      2 * gap,
      3 * gap,
    );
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
    const oy = centerY(vbH, padTop, padBottom, totalH);
    const inset = foldInset(s);

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Cube net"
        desc={`Unfolded cube net showing 6 square faces of edge a = ${fmt(a)} cm connected along dashed fold lines.`}
        footer={`a = ${fmt(a)} cm`}
      >
        {cells.map(([cx, cy], i) => (
          <rect
            key={i}
            x={n1(ox + cx * (s + gap))}
            y={n1(oy + cy * (s + gap))}
            width={n1(s)}
            height={n1(s)}
            {...(cx === 1 && cy === 1 ? ACC_STYLE : STYLE)}
            rx={cornerR}
          />
        ))}
        {/* dashed hinge guides along central spine */}
        <FoldLine
          x1={ox + s + gap + inset}
          y1={oy + s + gap / 2}
          x2={ox + 2 * s + gap - inset}
          y2={oy + s + gap / 2}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={ox + s + gap + inset}
          y1={oy + 2 * s + 1.5 * gap}
          x2={ox + 2 * s + gap - inset}
          y2={oy + 2 * s + 1.5 * gap}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={ox + s + gap + inset}
          y1={oy + 3 * s + 2.5 * gap}
          x2={ox + 2 * s + gap - inset}
          y2={oy + 3 * s + 2.5 * gap}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={ox + s + gap / 2}
          y1={oy + s + gap + inset}
          x2={ox + s + gap / 2}
          y2={oy + 2 * s + gap - inset}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={ox + 2 * s + 1.5 * gap}
          y1={oy + s + gap + inset}
          x2={ox + 2 * s + 1.5 * gap}
          y2={oy + 2 * s + gap - inset}
          foldStyle={foldStyle}
        />
        {s >= 28 && (
          <text
            x={n1(ox + 1.5 * s + gap)}
            y={n1(oy + 1.5 * s + gap + 3)}
            textAnchor="middle"
            {...LABEL_STYLE}
          >
            a
          </text>
        )}
      </NetSvgFrame>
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
    const topY = centerY(vbH, padTop, padBottom, totalH);
    const topCy = topY + rPx;
    const by = topY + 2 * rPx + gap;
    const botCy = by + bh + gap + rPx;
    const labelInside = bh >= 16 && bw >= 86;

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Cylinder net"
        desc={`Unfolded cylinder net showing two circular bases of radius r = ${fmt(r)} cm and a rectangular lateral surface of width 2πr = ${fmt(circ)} cm and height h = ${fmt(h)} cm.`}
      >
        <rect
          x={n1(bx)}
          y={n1(by)}
          width={n1(bw)}
          height={n1(bh)}
          {...STYLE}
          rx={cornerR}
        />
        <circle cx={n1(cx)} cy={n1(topCy)} r={n1(rPx)} {...ACC_STYLE} />
        <circle cx={n1(cx)} cy={n1(botCy)} r={n1(rPx)} {...ACC_STYLE} />
        {/* Dashed fold creases */}
        <CapFoldLines
          x={bx}
          width={bw}
          bandY={by}
          bandH={bh}
          gap={gap}
          foldStyle={foldStyle}
        />
        {/* Radius guide on top cap */}
        <line
          x1={n1(cx)}
          y1={n1(topCy)}
          x2={n1(cx + rPx)}
          y2={n1(topCy)}
          stroke={ACC}
          strokeWidth={1}
          strokeDasharray="2 2"
        />
        <text x={n1(cx + rPx + 5)} y={n1(topCy + 3)} {...LABEL_STYLE}>
          r = {fmt(r)} cm
        </text>
        {/* Height callout beside right vertical edge */}
        <text x={n1(bx + bw + 5)} y={n1(by + bh / 2 + 3)} {...LABEL_STYLE}>
          h = {fmt(h)} cm
        </text>
        {/* Circumference callout inside lateral band or centered below */}
        <text
          x={n1(cx)}
          y={labelInside ? n1(by + bh / 2 + 3) : vbH - 6}
          textAnchor="middle"
          {...LABEL_STYLE}
        >
          2πr = {fmt(circ)} cm
        </text>
      </NetSvgFrame>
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
    const padTop = 12;
    const padBottom = 26;
    const scale = fitScale(vbW, vbH, 16, padTop, padBottom, rawW, rawH, 0, gap);

    const R = slant * scale;
    const baseR = r * scale;
    const totalH = rawH * scale + gap;
    const ax = vbW / 2;
    const ay = centerY(vbH, padTop, padBottom, totalH) - sectorMinY * scale;
    const lx = ax - R * Math.sin(halfAng);
    const ly = ay + R * Math.cos(halfAng);
    const rx = ax + R * Math.sin(halfAng);
    const ry = ly;
    const baseCy = ay + R + gap + baseR;
    const hingeHalf = Math.min(14, Math.max(6, baseR * 0.6));

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Cone net"
        desc={`Unfolded cone net showing a circular sector of slant height ℓ = ${fmt(slant)} cm and angle ${deg}° with a circular base of radius r = ${fmt(r)} cm.`}
        footer={`r = ${fmt(r)} cm · ℓ = ${fmt(slant)} cm · ${deg}°`}
      >
        <path
          d={`M ${lx.toFixed(1)} ${ly.toFixed(1)} L ${ax.toFixed(1)} ${ay.toFixed(1)} L ${rx.toFixed(1)} ${ry.toFixed(1)} A ${R.toFixed(1)} ${R.toFixed(1)} 0 ${largeArc} 1 ${lx.toFixed(1)} ${ly.toFixed(1)} Z`}
          {...STYLE}
        />
        <circle cx={n1(ax)} cy={n1(baseCy)} r={n1(baseR)} {...ACC_STYLE} />
        <FoldLine
          x1={ax - hingeHalf}
          y1={ay + R + gap / 2}
          x2={ax + hingeHalf}
          y2={ay + R + gap / 2}
          foldStyle={foldStyle}
        />
      </NetSvgFrame>
    );
  }

  if (shape === "pyramid") {
    const a = pos(d.a, defaults.a);
    const h = pos(d.h, defaults.h);
    const slant = Math.hypot(a / 2, h);
    const rawSize = a + 2 * slant;

    const vbW = 260;
    const vbH = 224;
    const padTop = 12;
    const padBottom = 26;
    const scale = fitScale(
      vbW,
      vbH,
      16,
      padTop,
      padBottom,
      rawSize,
      rawSize,
      2 * gap,
      2 * gap,
    );

    const s = a * scale;
    const alt = slant * scale;
    const half = s / 2;
    const cx = vbW / 2;
    const cy = centerY(vbH, padTop, padBottom);
    const inset = foldInset(s);

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Pyramid net"
        desc={`Unfolded square pyramid net showing 1 square base of side a = ${fmt(a)} cm and 4 triangular lateral faces of slant height ℓ = ${fmt(slant)} cm.`}
        footer={`a = ${fmt(a)} cm · ℓ = ${fmt(slant)} cm`}
      >
        <rect
          x={n1(cx - half)}
          y={n1(cy - half)}
          width={n1(s)}
          height={n1(s)}
          {...STYLE}
          rx={cornerR}
        />
        <polygon
          points={`${n1(cx - half)},${n1(cy - half - gap)} ${n1(cx + half)},${n1(cy - half - gap)} ${n1(cx)},${n1(cy - half - gap - alt)}`}
          {...ACC_STYLE}
        />
        <polygon
          points={`${n1(cx - half)},${n1(cy + half + gap)} ${n1(cx + half)},${n1(cy + half + gap)} ${n1(cx)},${n1(cy + half + gap + alt)}`}
          {...ACC_STYLE}
        />
        <polygon
          points={`${n1(cx - half - gap)},${n1(cy - half)} ${n1(cx - half - gap)},${n1(cy + half)} ${n1(cx - half - gap - alt)},${n1(cy)}`}
          {...ACC_STYLE}
        />
        <polygon
          points={`${n1(cx + half + gap)},${n1(cy - half)} ${n1(cx + half + gap)},${n1(cy + half)} ${n1(cx + half + gap + alt)},${n1(cy)}`}
          {...ACC_STYLE}
        />
        <FoldLine
          x1={cx - half + inset}
          y1={cy - half - gap / 2}
          x2={cx + half - inset}
          y2={cy - half - gap / 2}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={cx - half + inset}
          y1={cy + half + gap / 2}
          x2={cx + half - inset}
          y2={cy + half + gap / 2}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={cx - half - gap / 2}
          y1={cy - half + inset}
          x2={cx - half - gap / 2}
          y2={cy + half - inset}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={cx + half + gap / 2}
          y1={cy - half + inset}
          x2={cx + half + gap / 2}
          y2={cy + half - inset}
          foldStyle={foldStyle}
        />
        {s >= 28 && (
          <text x={n1(cx)} y={n1(cy + 3)} textAnchor="middle" {...LABEL_STYLE}>
            a
          </text>
        )}
      </NetSvgFrame>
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
    const padTop = 12;
    const padBottom = 26;
    const scale = fitScale(
      vbW,
      vbH,
      14,
      padTop,
      padBottom,
      rawW,
      rawH,
      3 * gap,
      2 * gap,
    );

    const widths = [w * scale, depth * scale, w * scale, depth * scale];
    const hPx = h * scale;
    const capH = depth * scale;
    const totalW = widths.reduce((sum, val) => sum + val, 0) + 3 * gap;
    const totalH = hPx + 2 * capH + 2 * gap;
    const ox = (vbW - totalW) / 2;
    const topY = centerY(vbH, padTop, padBottom, totalH);
    const by = topY + capH + gap;
    const xs: number[] = [];
    let curX = ox;
    for (const fw of widths) {
      xs.push(curX);
      curX += fw + gap;
    }
    const vInset = foldInset(hPx);
    const hInset = foldInset(widths[0]);

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Rectangular prism net"
        desc={`Unfolded rectangular prism net showing 4 rectangular lateral faces and 2 caps for width w = ${fmt(w)} cm, height h = ${fmt(h)} cm, and depth d = ${fmt(depth)} cm.`}
        footer={`w = ${fmt(w)} · h = ${fmt(h)} · d = ${fmt(depth)} cm`}
      >
        {widths.map((fw, i) => (
          <rect
            key={i}
            x={n1(xs[i])}
            y={n1(by)}
            width={n1(fw)}
            height={n1(hPx)}
            {...STYLE}
            rx={cornerR}
          />
        ))}
        <rect
          x={n1(xs[0])}
          y={n1(by - gap - capH)}
          width={n1(widths[0])}
          height={n1(capH)}
          {...ACC_STYLE}
          rx={cornerR}
        />
        <rect
          x={n1(xs[0])}
          y={n1(by + hPx + gap)}
          width={n1(widths[0])}
          height={n1(capH)}
          {...ACC_STYLE}
          rx={cornerR}
        />
        {[0, 1, 2].map((i) => (
          <FoldLine
            key={`f-${i}`}
            x1={xs[i] + widths[i] + gap / 2}
            y1={by + vInset}
            x2={xs[i] + widths[i] + gap / 2}
            y2={by + hPx - vInset}
            foldStyle={foldStyle}
          />
        ))}
        <CapFoldLines
          x={xs[0]}
          width={widths[0]}
          inset={hInset}
          bandY={by}
          bandH={hPx}
          gap={gap}
          foldStyle={foldStyle}
        />
        {widths[0] >= 22 && hPx >= 18 && (
          <text
            x={n1(xs[0] + widths[0] / 2)}
            y={n1(by + hPx / 2 + 3)}
            textAnchor="middle"
            {...LABEL_STYLE}
          >
            w
          </text>
        )}
        {widths[1] >= 18 && hPx >= 18 && (
          <text
            x={n1(xs[1] + widths[1] / 2)}
            y={n1(by + hPx / 2 + 3)}
            textAnchor="middle"
            {...LABEL_STYLE}
          >
            d
          </text>
        )}
      </NetSvgFrame>
    );
  }

  if (shape === "tetra") {
    const a = pos(d.a, defaults.a);
    const vbW = 260;
    const vbH = 216;
    const padTop = 12;
    const padBottom = 26;
    const sqrt3 = Math.sqrt(3);
    const scale = fitScale(
      vbW,
      vbH,
      16,
      padTop,
      padBottom,
      2 * a,
      a * sqrt3,
      2 * gap,
      1.5 * gap,
    );
    const s = a * scale;
    const triH = (s * sqrt3) / 2;

    const cx = vbW / 2;
    // Overall vertical span at gap=0 is 2*triH: top apex at topY, bottom edge at topY + 2*triH
    const topY = centerY(vbH, padTop, padBottom, 2 * triH);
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
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Tetrahedron net"
        desc={`Unfolded tetrahedron net showing 4 equilateral triangular faces of edge a = ${fmt(a)} cm.`}
        footer={`a = ${fmt(a)} cm`}
      >
        <polygon
          points={`${ax.toFixed(1)},${ay.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)} ${vx.toFixed(1)},${vy.toFixed(1)}`}
          {...STYLE}
        />
        {/* Top face */}
        <polygon
          points={`${shift(ax, ay, nTop)} ${shift(bx, by, nTop)} ${shift(cx, ay - triH, nTop)}`}
          {...ACC_STYLE}
        />
        {/* Bottom-left face */}
        <polygon
          points={`${shift(ax, ay, nLeft)} ${shift(vx, vy, nLeft)} ${shift(ax - s / 2, vy, nLeft)}`}
          {...ACC_STYLE}
        />
        {/* Bottom-right face */}
        <polygon
          points={`${shift(bx, by, nRight)} ${shift(vx, vy, nRight)} ${shift(bx + s / 2, vy, nRight)}`}
          {...ACC_STYLE}
        />
        {/* Fold creases along the 3 shared edges of the central triangle */}
        <FoldLine
          x1={ax + 4}
          y1={ay + (nTop.y * gap) / 2}
          x2={bx - 4}
          y2={by + (nTop.y * gap) / 2}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={ax + (nLeft.x * gap) / 2 + 2}
          y1={ay + (nLeft.y * gap) / 2 + 3}
          x2={vx + (nLeft.x * gap) / 2 - 2}
          y2={vy + (nLeft.y * gap) / 2 - 3}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={bx + (nRight.x * gap) / 2 - 2}
          y1={by + (nRight.y * gap) / 2 + 3}
          x2={vx + (nRight.x * gap) / 2 + 2}
          y2={vy + (nRight.y * gap) / 2 - 3}
          foldStyle={foldStyle}
        />
      </NetSvgFrame>
    );
  }

  if (shape === "octa") {
    const a = pos(d.a, defaults.a);
    const sqrt3 = Math.sqrt(3);
    const vbW = 260;
    const vbH = 196;
    const padTop = 10;
    const padBottom = 24;
    const scale = fitScale(
      vbW,
      vbH,
      14,
      padTop,
      padBottom,
      3.5 * a,
      (3 * a * sqrt3) / 2,
      5 * gap,
      2 * gap,
    );

    const s = a * scale;
    const triH = (s * sqrt3) / 2;
    const dx = s / 2 + gap;
    const totalW = 5 * dx + s;
    const ox = (vbW - totalW) / 2;
    const oy = centerY(vbH, padTop, padBottom, triH);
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
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Octahedron net"
        desc={`Unfolded octahedron net showing 8 equilateral triangular faces of edge a = ${fmt(a)} cm along dashed fold guides.`}
        footer={`a = ${fmt(a)} cm`}
      >
        {tris.map((t, i) => (
          <polygon key={i} points={t.pts} {...(t.accent ? ACC_STYLE : STYLE)} />
        ))}
        {folds.map((f, i) => (
          <FoldLine
            key={`of-${i}`}
            x1={f.x1.toFixed(1)}
            y1={f.y1.toFixed(1)}
            x2={f.x2.toFixed(1)}
            y2={f.y2.toFixed(1)}
            foldStyle={foldStyle}
          />
        ))}
      </NetSvgFrame>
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
    const padTop = 12;
    const padBottom = 26;
    const scale = fitScale(
      vbW,
      vbH,
      16,
      padTop,
      padBottom,
      rawW,
      rawH,
      2 * gap,
      2 * gap,
    );

    const fw = a * scale;
    const fh = h * scale;
    const th = (fw * sqrt3) / 2;
    const totalW = 3 * fw + 2 * gap;
    const totalH = fh + 2 * th + 2 * gap;
    const ox = (vbW - totalW) / 2;
    const by = centerY(vbH, padTop, padBottom, totalH) + th + gap;
    const midX = ox + fw + gap;
    const vInset = foldInset(fh);
    const hInset = foldInset(fw);

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Triangular prism net"
        desc={`Unfolded triangular prism net showing 3 rectangular lateral faces and 2 equilateral triangular caps for side a = ${fmt(a)} cm and length h = ${fmt(h)} cm.`}
        footer={`a = ${fmt(a)} cm · h = ${fmt(h)} cm`}
      >
        {[0, 1, 2].map((i) => (
          <rect
            key={i}
            x={n1(ox + i * (fw + gap))}
            y={n1(by)}
            width={n1(fw)}
            height={n1(fh)}
            {...STYLE}
            rx={cornerR}
          />
        ))}
        <polygon
          points={`${n1(midX)},${n1(by - gap)} ${n1(midX + fw)},${n1(by - gap)} ${n1(midX + fw / 2)},${n1(by - gap - th)}`}
          {...ACC_STYLE}
        />
        <polygon
          points={`${n1(midX)},${n1(by + fh + gap)} ${n1(midX + fw)},${n1(by + fh + gap)} ${n1(midX + fw / 2)},${n1(by + fh + gap + th)}`}
          {...ACC_STYLE}
        />
        <FoldLine
          x1={ox + fw + gap / 2}
          y1={by + vInset}
          x2={ox + fw + gap / 2}
          y2={by + fh - vInset}
          foldStyle={foldStyle}
        />
        <FoldLine
          x1={midX + fw + gap / 2}
          y1={by + vInset}
          x2={midX + fw + gap / 2}
          y2={by + fh - vInset}
          foldStyle={foldStyle}
        />
        <CapFoldLines
          x={midX}
          width={fw}
          inset={hInset}
          bandY={by}
          bandH={fh}
          gap={gap}
          foldStyle={foldStyle}
        />
      </NetSvgFrame>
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
    const padTop = 12;
    const padBottom = 26;
    const scale = fitScale(
      vbW,
      vbH,
      14,
      padTop,
      padBottom,
      rawW,
      rawH,
      5 * hGap,
      2 * gap,
    );

    const fw = a * scale;
    const fh = h * scale;
    const hexR = fw;
    const apothem = (hexR * sqrt3) / 2;
    const step = fw + hGap;
    const totalW = 6 * fw + 5 * hGap;
    const totalH = fh + 4 * apothem + 2 * gap;
    const ox = (vbW - totalW) / 2;
    const by = centerY(vbH, padTop, padBottom, totalH) + 2 * apothem + gap;
    const capX = ox + 2 * step;
    const capCx = capX + fw / 2;
    const vInset = foldInset(fh);
    const hInset = foldInset(fw, 4);
    const hexCornerR = gap > 0 ? 2 : 0;

    return (
      <NetSvgFrame
        vbW={vbW}
        vbH={vbH}
        titleId={titleId}
        descId={descId}
        title="Hexagonal prism net"
        desc={`Unfolded hexagonal prism net showing 6 rectangular lateral faces and 2 regular hexagonal caps for side a = ${fmt(a)} cm and height h = ${fmt(h)} cm.`}
        footer={`a = ${fmt(a)} cm · h = ${fmt(h)} cm`}
      >
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <rect
            key={i}
            x={n1(ox + i * step)}
            y={n1(by)}
            width={n1(fw)}
            height={n1(fh)}
            {...STYLE}
            rx={hexCornerR}
          />
        ))}
        <polygon
          points={hexPoints(capCx, by - gap - apothem, hexR)}
          {...ACC_STYLE}
        />
        <polygon
          points={hexPoints(capCx, by + fh + gap + apothem, hexR)}
          {...ACC_STYLE}
        />
        {[0, 1, 2, 3, 4].map((i) => (
          <FoldLine
            key={`hf-${i}`}
            x1={ox + i * step + fw + hGap / 2}
            y1={by + vInset}
            x2={ox + i * step + fw + hGap / 2}
            y2={by + fh - vInset}
            foldStyle={foldStyle}
          />
        ))}
        {/* Horizontal dashed fold lines where flat hex edges hinge onto face 2 */}
        <CapFoldLines
          x={capX}
          width={fw}
          inset={hInset}
          bandY={by}
          bandH={fh}
          gap={gap}
          foldStyle={foldStyle}
        />
      </NetSvgFrame>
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
