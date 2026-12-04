import React, { useId, useMemo } from 'react';
import { AlertTriangle, ArrowRight } from 'lucide-react';

type Tone = 'default' | 'accent' | 'emerald' | 'amber' | 'rose' | 'muted';

type ErNodeKind =
  | 'entity'
  | 'weak_entity'
  | 'relationship'
  | 'identifying_rel'
  | 'attr'
  | 'isa';

interface ErNode {
  id: string;
  kind: ErNodeKind;
  label: string;
  x: number;
  y: number;
  key?: boolean;
  partial_key?: boolean;
  multivalued?: boolean;
  derived?: boolean;
  width?: number;
  height?: number;
}

interface ErEdge {
  from: string;
  to: string;
  label?: string;
  total?: boolean;
  dashed?: boolean;
}

interface ErDiagramSpec {
  type: 'er';
  width?: number;
  height?: number;
  caption?: string;
  nodes: ErNode[];
  edges?: ErEdge[];
}

interface SchemaColumn {
  name: string;
  pk?: boolean;
  fk?: boolean;
  type?: string;
}

interface SchemaTable {
  id: string;
  name: string;
  columns: Array<SchemaColumn | string>;
}

interface SchemaLink {
  from: string;
  to: string;
  label?: string;
}

interface SchemaFd {
  lhs: string;
  rhs: string;
  note?: string;
}

interface SchemaDiagramSpec {
  type: 'schema';
  caption?: string;
  tables?: SchemaTable[];
  links?: SchemaLink[];
  fds?: SchemaFd[];
}

interface TreeNode {
  id: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  tone?: Tone;
}

interface TreeEdge {
  from: string;
  to: string;
  label?: string;
  arrow?: boolean;
  dashed?: boolean;
}

interface TreeDiagramSpec {
  type: 'tree';
  width?: number;
  height?: number;
  caption?: string;
  nodes: TreeNode[];
  edges?: TreeEdge[];
}

type ShapeKind = 'rect' | 'circle' | 'line' | 'polygon' | 'text';

interface ShapeItem {
  shape?: ShapeKind;
  kind?: ShapeKind;
  type?: ShapeKind;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rx?: number;
  cx?: number;
  cy?: number;
  r?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  points?: string | Array<[number, number]>;
  text?: string;
  label?: string;
  bold?: boolean;
  dashed?: boolean;
  arrow?: boolean;
  fill?: boolean;
  fontSize?: number;
  anchor?: 'start' | 'middle' | 'end';
  tone?: Tone;
}

interface ShapesDiagramSpec {
  type: 'shapes';
  width?: number;
  height?: number;
  caption?: string;
  items: ShapeItem[];
}

type DiagramSpec =
  | ErDiagramSpec
  | SchemaDiagramSpec
  | TreeDiagramSpec
  | ShapesDiagramSpec;

const TONES: Tone[] = ['default', 'accent', 'emerald', 'amber', 'rose', 'muted'];

const TREE_TONE_CLASSES: Record<
  Tone,
  { box: string; label: string; sublabel: string }
> = {
  default: {
    box: 'fill-white dark:fill-[#161B22] stroke-slate-300 dark:stroke-slate-600',
    label: 'fill-slate-900 dark:fill-[#F0F6FC]',
    sublabel: 'fill-slate-500 dark:fill-slate-400',
  },
  accent: {
    box: 'fill-blue-50 dark:fill-blue-950/45 stroke-blue-500 dark:stroke-blue-400',
    label: 'fill-blue-950 dark:fill-blue-200',
    sublabel: 'fill-blue-700/85 dark:fill-blue-300/85',
  },
  emerald: {
    box: 'fill-emerald-50 dark:fill-emerald-950/45 stroke-emerald-500 dark:stroke-emerald-400',
    label: 'fill-emerald-950 dark:fill-emerald-200',
    sublabel: 'fill-emerald-700/85 dark:fill-emerald-300/85',
  },
  amber: {
    box: 'fill-amber-50 dark:fill-amber-950/45 stroke-amber-500 dark:stroke-amber-400',
    label: 'fill-amber-950 dark:fill-amber-200',
    sublabel: 'fill-amber-700/85 dark:fill-amber-300/85',
  },
  rose: {
    box: 'fill-rose-50 dark:fill-rose-950/45 stroke-rose-500 dark:stroke-rose-400',
    label: 'fill-rose-950 dark:fill-rose-200',
    sublabel: 'fill-rose-700/85 dark:fill-rose-300/85',
  },
  muted: {
    box: 'fill-slate-100 dark:fill-[#1C2128] stroke-slate-300 dark:stroke-[#30363D]',
    label: 'fill-slate-700 dark:fill-slate-300',
    sublabel: 'fill-slate-500 dark:fill-slate-400',
  },
};

const SHAPE_TONE_CLASSES: Record<
  Tone,
  { shape: string; stroke: string; text: string; markerFill: string }
> = {
  default: {
    shape: 'fill-slate-500/[0.06] dark:fill-slate-200/[0.06] stroke-slate-700 dark:stroke-slate-300',
    stroke: 'stroke-slate-700 dark:stroke-slate-300',
    text: 'fill-slate-800 dark:fill-slate-200',
    markerFill: 'fill-slate-700 dark:fill-slate-300',
  },
  accent: {
    shape: 'fill-blue-500/15 dark:fill-blue-400/15 stroke-blue-600 dark:stroke-blue-400',
    stroke: 'stroke-blue-600 dark:stroke-blue-400',
    text: 'fill-blue-700 dark:fill-blue-300',
    markerFill: 'fill-blue-600 dark:fill-blue-400',
  },
  emerald: {
    shape: 'fill-emerald-500/15 dark:fill-emerald-400/15 stroke-emerald-600 dark:stroke-emerald-400',
    stroke: 'stroke-emerald-600 dark:stroke-emerald-400',
    text: 'fill-emerald-700 dark:fill-emerald-300',
    markerFill: 'fill-emerald-600 dark:fill-emerald-400',
  },
  amber: {
    shape: 'fill-amber-500/15 dark:fill-amber-400/15 stroke-amber-600 dark:stroke-amber-400',
    stroke: 'stroke-amber-600 dark:stroke-amber-400',
    text: 'fill-amber-700 dark:fill-amber-300',
    markerFill: 'fill-amber-600 dark:fill-amber-400',
  },
  rose: {
    shape: 'fill-rose-500/15 dark:fill-rose-400/15 stroke-rose-600 dark:stroke-rose-400',
    stroke: 'stroke-rose-600 dark:stroke-rose-400',
    text: 'fill-rose-700 dark:fill-rose-300',
    markerFill: 'fill-rose-600 dark:fill-rose-400',
  },
  muted: {
    shape: 'fill-slate-400/10 dark:fill-slate-500/10 stroke-slate-400 dark:stroke-slate-500',
    stroke: 'stroke-slate-400 dark:stroke-slate-500',
    text: 'fill-slate-500 dark:fill-slate-400',
    markerFill: 'fill-slate-400 dark:fill-slate-500',
  },
};

function resolveTone(tone?: string): Tone {
  if (tone && (TONES as string[]).includes(tone)) {
    return tone as Tone;
  }
  return 'default';
}

function estimateTextWidth(text: string, charPx = 7.3): number {
  const lines = String(text ?? '').split('\n');
  let max = 0;
  for (const line of lines) {
    max = Math.max(max, line.length * charPx);
  }
  return max;
}

function splitLines(text: string): string[] {
  const raw = String(text ?? '');
  return raw ? raw.split('\n') : [''];
}

function renderMultilineText({
  x,
  y,
  text,
  lineHeight = 14,
  className,
  fontSize = 12,
  fontWeight = 600,
}: {
  x: number;
  y: number;
  text: string;
  lineHeight?: number;
  className: string;
  fontSize?: number;
  fontWeight?: number;
}) {
  const lines = splitLines(text);
  const startY = y - ((lines.length - 1) * lineHeight) / 2;
  return (
    <text
      x={x}
      y={startY}
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={fontSize}
      fontWeight={fontWeight}
      className={className}
    >
      {lines.map((line, i) => (
        <tspan key={i} x={x} dy={i === 0 ? 0 : lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function DiagramFrame({
  caption,
  children,
}: {
  caption?: string;
  children: React.ReactNode;
}) {
  return (
    <figure className="my-4 rounded-lg border border-slate-200/90 dark:border-[#30363D] bg-[#F8FAFC] dark:bg-[#0D1117] overflow-hidden">
      {children}
      {caption && (
        <figcaption className="px-3.5 py-2 border-t border-slate-200/70 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 text-xs text-slate-600 dark:text-slate-400 text-center">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}

function DiagramFallback({ message, raw }: { message: string; raw: string }) {
  return (
    <div className="my-4 rounded-lg border border-amber-300/80 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 p-3.5 text-xs space-y-2">
      <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span>Không thể hiển thị sơ đồ trực quan: {message}</span>
      </div>
      <pre className="p-2.5 rounded bg-surface-light/80 dark:bg-canvas-dark/80 border border-amber-200/70 dark:border-amber-500/25 font-mono text-[11px] text-slate-700 dark:text-slate-300 overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
        {raw}
      </pre>
    </div>
  );
}

/* ============================================================================
 * 1. CHEN ER / EER DIAGRAM
 * ========================================================================== */

interface MeasuredErNode extends ErNode {
  w: number;
  h: number;
  isTriangleIsa: boolean;
}

function measureErNode(node: ErNode): MeasuredErNode {
  const label = String(node.label ?? '');
  const x = Number(node.x) || 0;
  const y = Number(node.y) || 0;
  const lines = splitLines(label);
  const textW = estimateTextWidth(label, 7.4);
  const kind = node.kind || 'entity';

  if (kind === 'isa') {
    const clean = label.trim().toUpperCase();
    const isTriangleIsa = clean === 'ISA' || clean === 'IS-A';
    const size = isTriangleIsa ? 56 : Math.max(36, node.width ?? 38);
    return {
      ...node,
      label,
      x,
      y,
      kind,
      w: node.width ?? size,
      h: node.height ?? (isTriangleIsa ? 42 : size),
      isTriangleIsa,
    };
  }

  if (kind === 'relationship' || kind === 'identifying_rel') {
    const w = node.width ?? Math.max(108, Math.min(190, Math.round(textW + 46)));
    const h = node.height ?? Math.max(54, lines.length > 1 ? 54 + (lines.length - 1) * 14 : 56);
    return { ...node, label, x, y, kind, w, h, isTriangleIsa: false };
  }

  if (kind === 'attr') {
    const w = node.width ?? Math.max(92, Math.min(184, Math.round(textW + 30)));
    const h = node.height ?? (lines.length > 1 ? 34 + (lines.length - 1) * 13 : 34);
    return { ...node, label, x, y, kind, w, h, isTriangleIsa: false };
  }

  // entity | weak_entity
  const w = node.width ?? Math.max(114, Math.min(204, Math.round(textW + 28)));
  const h = node.height ?? (lines.length > 1 ? 42 + (lines.length - 1) * 14 : 44);
  return { ...node, label, x, y, kind, w, h, isTriangleIsa: false };
}

function erBoundaryDistance(node: MeasuredErNode, ux: number, uy: number): number {
  const hx = node.w / 2;
  const hy = node.h / 2;
  const ax = Math.abs(ux);
  const ay = Math.abs(uy);

  if (node.kind === 'isa') {
    return node.isTriangleIsa ? 22 : Math.max(hx, hy);
  }
  if (node.kind === 'relationship' || node.kind === 'identifying_rel') {
    const denom = ax / hx + ay / hy;
    return denom > 1e-4 ? 1 / denom : Math.min(hx, hy);
  }
  if (node.kind === 'attr') {
    const denom = Math.hypot(ax / hx, ay / hy);
    return denom > 1e-4 ? 1 / denom : Math.min(hx, hy);
  }
  // Rectangle
  const tx = ax > 1e-4 ? hx / ax : Infinity;
  const ty = ay > 1e-4 ? hy / ay : Infinity;
  return Math.min(tx, ty);
}

function ErDiagram({ spec }: { spec: ErDiagramSpec }) {
  const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  const edges = Array.isArray(spec.edges) ? spec.edges : [];
  const baseW = Number(spec.width) > 0 ? Number(spec.width) : 640;
  const baseH = Number(spec.height) > 0 ? Number(spec.height) : 260;

  const measured = useMemo(() => {
    const list = nodes.map(measureErNode);
    const byId = new Map<string, MeasuredErNode>();
    for (const n of list) byId.set(n.id, n);
    return { list, byId };
  }, [nodes]);

  const viewBox = useMemo(() => {
    let minX = 0;
    let minY = 0;
    let maxX = baseW;
    let maxY = baseH;
    const pad = 18;
    for (const n of measured.list) {
      minX = Math.min(minX, n.x - n.w / 2 - pad);
      minY = Math.min(minY, n.y - n.h / 2 - pad);
      maxX = Math.max(maxX, n.x + n.w / 2 + pad);
      maxY = Math.max(maxY, n.y + n.h / 2 + pad);
    }
    return {
      minX: Math.floor(minX),
      minY: Math.floor(minY),
      w: Math.ceil(maxX - minX),
      h: Math.ceil(maxY - minY),
    };
  }, [measured.list, baseW, baseH]);

  const ariaLabel =
    spec.caption ||
    `Sơ đồ ER gồm ${measured.list.map((n) => n.label).slice(0, 6).join(', ')}`;

  return (
    <DiagramFrame caption={spec.caption}>
      <div className="p-3 sm:p-4 flex justify-center overflow-x-auto">
        <svg
          role="img"
          aria-label={ariaLabel}
          viewBox={`${viewBox.minX} ${viewBox.minY} ${viewBox.w} ${viewBox.h}`}
          className="w-full h-auto block"
          style={{ maxWidth: `${Math.max(viewBox.w, 320)}px` }}
        >
          {/* Edges rendered underneath nodes */}
          <g className="er-edges">
            {edges.map((edge, idx) => {
              const a = measured.byId.get(edge.from);
              const b = measured.byId.get(edge.to);
              if (!a || !b) return null;

              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const dist = Math.hypot(dx, dy) || 1;
              const ux = dx / dist;
              const uy = dy / dist;
              const nx = -uy * 2.6;
              const ny = ux * 2.6;

              const dA = erBoundaryDistance(a, ux, uy);
              const dB = erBoundaryDistance(b, -ux, -uy);
              const visStart = Math.min(dist * 0.45, dA);
              const visEnd = Math.max(dist * 0.55, dist - dB);
              const midDist = (visStart + visEnd) / 2;
              const mx = a.x + ux * midDist;
              const my = a.y + uy * midDist;

              const dash = edge.dashed ? '5 3' : undefined;
              const labelText = edge.label?.trim();
              const pillW = labelText ? Math.max(22, labelText.length * 6.8 + 10) : 0;
              const pillH = 18;

              return (
                <g key={`${edge.from}-${edge.to}-${idx}`}>
                  {edge.total ? (
                    <>
                      <line
                        x1={a.x + nx}
                        y1={a.y + ny}
                        x2={b.x + nx}
                        y2={b.y + ny}
                        strokeWidth={1.6}
                        strokeDasharray={dash}
                        className="stroke-slate-600 dark:stroke-slate-400"
                      />
                      <line
                        x1={a.x - nx}
                        y1={a.y - ny}
                        x2={b.x - nx}
                        y2={b.y - ny}
                        strokeWidth={1.6}
                        strokeDasharray={dash}
                        className="stroke-slate-600 dark:stroke-slate-400"
                      />
                    </>
                  ) : (
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      strokeWidth={1.6}
                      strokeDasharray={dash}
                      className="stroke-slate-500 dark:stroke-slate-400"
                    />
                  )}

                  {labelText && (
                    <g>
                      <rect
                        x={mx - pillW / 2}
                        y={my - pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx={4}
                        className="fill-[#F8FAFC] dark:fill-[#0D1117] stroke-slate-200/90 dark:stroke-[#30363D]"
                        strokeWidth={1}
                      />
                      <text
                        x={mx}
                        y={my}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={10.5}
                        fontWeight={600}
                        className="fill-slate-700 dark:fill-slate-200 font-mono"
                      >
                        {labelText}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Nodes */}
          <g className="er-nodes">
            {measured.list.map((n) => {
              const hx = n.w / 2;
              const hy = n.h / 2;

              if (n.kind === 'entity' || n.kind === 'weak_entity') {
                return (
                  <g key={n.id}>
                    <rect
                      x={n.x - hx}
                      y={n.y - hy}
                      width={n.w}
                      height={n.h}
                      rx={2}
                      strokeWidth={1.75}
                      className="fill-white dark:fill-[#161B22] stroke-slate-800 dark:stroke-slate-200"
                    />
                    {n.kind === 'weak_entity' && (
                      <rect
                        x={n.x - hx + 5}
                        y={n.y - hy + 5}
                        width={Math.max(4, n.w - 10)}
                        height={Math.max(4, n.h - 10)}
                        rx={1}
                        strokeWidth={1.4}
                        className="fill-none stroke-slate-800 dark:stroke-slate-200"
                      />
                    )}
                    {renderMultilineText({
                      x: n.x,
                      y: n.y,
                      text: n.label,
                      fontSize: 12,
                      fontWeight: 700,
                      className: 'fill-slate-900 dark:fill-[#F0F6FC]',
                    })}
                  </g>
                );
              }

              if (n.kind === 'relationship' || n.kind === 'identifying_rel') {
                const outerPts = `${n.x},${n.y - hy} ${n.x + hx},${n.y} ${n.x},${n.y + hy} ${n.x - hx},${n.y}`;
                // Perpendicular distance from diamond center to edge for uniform parallel inset
                const perpDist = (hx * hy) / Math.hypot(hx, hy);
                const innerScale = Math.max(0.55, 1 - 4.6 / (perpDist || 1));
                const ihx = hx * innerScale;
                const ihy = hy * innerScale;
                const innerPts = `${n.x},${n.y - ihy} ${n.x + ihx},${n.y} ${n.x},${n.y + ihy} ${n.x - ihx},${n.y}`;

                return (
                  <g key={n.id}>
                    <polygon
                      points={outerPts}
                      strokeWidth={1.7}
                      strokeLinejoin="miter"
                      className="fill-blue-50/90 dark:fill-blue-950/45 stroke-blue-700 dark:stroke-blue-400"
                    />
                    {n.kind === 'identifying_rel' && (
                      <polygon
                        points={innerPts}
                        strokeWidth={1.35}
                        strokeLinejoin="miter"
                        className="fill-none stroke-blue-700 dark:stroke-blue-400"
                      />
                    )}
                    {renderMultilineText({
                      x: n.x,
                      y: n.y,
                      text: n.label,
                      fontSize: 11.5,
                      fontWeight: 600,
                      className: 'fill-blue-950 dark:fill-blue-200',
                    })}
                  </g>
                );
              }

              if (n.kind === 'isa') {
                if (n.isTriangleIsa) {
                  const pts = `${n.x},${n.y - 21} ${n.x + 28},${n.y + 18} ${n.x - 28},${n.y + 18}`;
                  return (
                    <g key={n.id}>
                      <polygon
                        points={pts}
                        strokeWidth={1.7}
                        strokeLinejoin="round"
                        className="fill-amber-50/90 dark:fill-amber-950/45 stroke-amber-700 dark:stroke-amber-400"
                      />
                      <text
                        x={n.x}
                        y={n.y + 6}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={11}
                        fontWeight={700}
                        className="fill-amber-950 dark:fill-amber-200"
                      >
                        {n.label}
                      </text>
                    </g>
                  );
                }

                const r = Math.max(17, n.w / 2);
                return (
                  <g key={n.id}>
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={r}
                      strokeWidth={1.7}
                      className="fill-amber-50/90 dark:fill-amber-950/45 stroke-amber-700 dark:stroke-amber-400"
                    />
                    <text
                      x={n.x}
                      y={n.y}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={13}
                      fontWeight={700}
                      className="fill-amber-950 dark:fill-amber-200"
                    >
                      {n.label}
                    </text>
                  </g>
                );
              }

              // Attribute ellipse
              const underlineHalf = Math.min(hx - 10, Math.max(16, estimateTextWidth(n.label, 6.8) / 2));
              const lineCount = splitLines(n.label).length;
              const underlineY = n.y + ((lineCount - 1) * 13) / 2 + 7.5;

              return (
                <g key={n.id}>
                  <ellipse
                    cx={n.x}
                    cy={n.y}
                    rx={hx}
                    ry={hy}
                    strokeWidth={1.45}
                    strokeDasharray={n.derived ? '5 3' : undefined}
                    className="fill-white dark:fill-[#161B22] stroke-slate-600 dark:stroke-slate-400"
                  />
                  {n.multivalued && (
                    <ellipse
                      cx={n.x}
                      cy={n.y}
                      rx={Math.max(4, hx - 4.5)}
                      ry={Math.max(4, hy - 4.5)}
                      strokeWidth={1.25}
                      strokeDasharray={n.derived ? '5 3' : undefined}
                      className="fill-none stroke-slate-600 dark:stroke-slate-400"
                    />
                  )}
                  {renderMultilineText({
                    x: n.x,
                    y: n.y,
                    text: n.label,
                    lineHeight: 13,
                    fontSize: 11.5,
                    fontWeight: n.key || n.partial_key ? 700 : 500,
                    className: 'fill-slate-800 dark:fill-slate-200',
                  })}
                  {(n.key || n.partial_key) && (
                    <line
                      x1={n.x - underlineHalf}
                      y1={underlineY}
                      x2={n.x + underlineHalf}
                      y2={underlineY}
                      strokeWidth={1.35}
                      strokeDasharray={n.partial_key && !n.key ? '3.5 2.5' : undefined}
                      className="stroke-slate-800 dark:stroke-slate-200"
                    />
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </DiagramFrame>
  );
}

/* ============================================================================
 * 2. RELATIONAL SCHEMA + FK ARROWS + FUNCTIONAL DEPENDENCIES
 * ========================================================================== */

interface NormalizedSchemaTable {
  id: string;
  name: string;
  columns: SchemaColumn[];
  gridRow: number;
  gridCol: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

function normalizeSchemaColumn(col: SchemaColumn | string): SchemaColumn {
  if (typeof col === 'string') return { name: col };
  return {
    name: String(col?.name ?? ''),
    pk: Boolean(col?.pk),
    fk: Boolean(col?.fk),
    type: col?.type ? String(col.type) : undefined,
  };
}

function SchemaDiagram({ spec }: { spec: SchemaDiagramSpec }) {
  const uid = useId().replace(/:/g, '');
  const arrowId = `schema-fk-arrow-${uid}`;
  const rawTables = Array.isArray(spec.tables) ? spec.tables : [];
  const links = Array.isArray(spec.links) ? spec.links : [];
  const fds = Array.isArray(spec.fds) ? spec.fds : [];

  const HEADER_H = 30;
  const ROW_H = 26;
  const PAD_BOTTOM = 4;

  const layout = useMemo(() => {
    const tablesNorm = rawTables.map((t) => ({
      id: String(t.id ?? t.name ?? ''),
      name: String(t.name ?? t.id ?? ''),
      columns: (Array.isArray(t.columns) ? t.columns : []).map(normalizeSchemaColumn),
    }));

    const colsPerRow =
      tablesNorm.length <= 3 ? Math.max(1, tablesNorm.length) : tablesNorm.length === 4 ? 2 : 3;
    const gapX = 64;
    const gapY = 52;
    const marginX = 24;
    const marginY = 20;

    const widths = tablesNorm.map((t) => {
      let maxW = estimateTextWidth(t.name, 8.2) + 32;
      for (const col of t.columns) {
        const nameW = estimateTextWidth(col.name, 7.6);
        const typeW = col.type ? estimateTextWidth(col.type, 6.4) + 12 : 0;
        const badgeW = (col.pk ? 28 : 0) + (col.fk ? 28 : 0);
        maxW = Math.max(maxW, nameW + typeW + badgeW + 30);
      }
      return Math.max(168, Math.min(272, Math.ceil(maxW)));
    });

    const heights = tablesNorm.map(
      (t) => HEADER_H + Math.max(1, t.columns.length) * ROW_H + PAD_BOTTOM
    );

    const rowCount = Math.ceil(tablesNorm.length / colsPerRow);
    const rowMaxH: number[] = Array(rowCount).fill(0);
    const colMaxW: number[] = Array(colsPerRow).fill(0);

    tablesNorm.forEach((_, idx) => {
      const r = Math.floor(idx / colsPerRow);
      const c = idx % colsPerRow;
      rowMaxH[r] = Math.max(rowMaxH[r], heights[idx]);
      colMaxW[c] = Math.max(colMaxW[c], widths[idx]);
    });

    const colX: number[] = [];
    let curX = marginX;
    for (let c = 0; c < colsPerRow; c++) {
      colX.push(curX);
      curX += colMaxW[c] + gapX;
    }

    const rowY: number[] = [];
    let curY = marginY;
    for (let r = 0; r < rowCount; r++) {
      rowY.push(curY);
      curY += rowMaxH[r] + gapY;
    }

    const placed: NormalizedSchemaTable[] = tablesNorm.map((t, idx) => {
      const r = Math.floor(idx / colsPerRow);
      const c = idx % colsPerRow;
      return {
        ...t,
        gridRow: r,
        gridCol: c,
        x: colX[c],
        y: rowY[r],
        w: widths[idx],
        h: heights[idx],
      };
    });

    const findTable = (token: string): NormalizedSchemaTable | undefined => {
      const lower = token.trim().toLowerCase();
      return (
        placed.find((t) => t.id.toLowerCase() === lower) ??
        placed.find((t) => t.name.toLowerCase() === lower)
      );
    };

    const resolveRef = (ref: string) => {
      const parts = String(ref ?? '').split('.');
      const tbl = findTable(parts[0] ?? '');
      if (!tbl) return null;
      const colName = parts.slice(1).join('.').trim().toLowerCase();
      if (!colName) {
        return { table: tbl, y: tbl.y + HEADER_H / 2 };
      }
      const cIdx = tbl.columns.findIndex((c) => c.name.toLowerCase() === colName);
      const y =
        cIdx >= 0
          ? tbl.y + HEADER_H + cIdx * ROW_H + ROW_H / 2
          : tbl.y + HEADER_H / 2;
      return { table: tbl, y };
    };

    let hasSelfLoop = false;
    let skipChannelCount = 0;

    const resolvedLinks = links
      .map((lk, idx) => {
        const src = resolveRef(lk.from);
        const dst = resolveRef(lk.to);
        if (!src || !dst) return null;

        let path = '';
        let sx = 0;
        let sy = src.y;
        let lx = 0;
        let ly = 0;

        if (src.table.id === dst.table.id) {
          hasSelfLoop = true;
          sx = src.table.x + src.table.w;
          const y1 = src.y;
          const y2 = Math.abs(dst.y - src.y) < 6 ? src.y - 10 : dst.y;
          const loopX = sx + 30;
          path = `M ${sx} ${y1} C ${loopX} ${y1}, ${loopX} ${y2}, ${sx + 3} ${y2}`;
          lx = loopX + 4;
          ly = (y1 + y2) / 2;
        } else if (
          src.table.gridRow === dst.table.gridRow &&
          Math.abs(src.table.gridCol - dst.table.gridCol) > 1
        ) {
          // Route smoothly underneath the row so the arrow never crosses intermediate tables
          const channelY =
            rowY[src.table.gridRow] + rowMaxH[src.table.gridRow] + 18 + skipChannelCount * 16;
          skipChannelCount++;
          const x1 = src.table.x + src.table.w / 2;
          const y1 = src.table.y + src.table.h;
          const x2 = dst.table.x + dst.table.w / 2;
          const y2 = dst.table.y + dst.table.h;
          sx = x1;
          sy = y1;
          path = `M ${x1} ${y1} L ${x1} ${channelY - 8} Q ${x1} ${channelY}, ${x1 + Math.sign(x2 - x1) * 8} ${channelY} L ${x2 - Math.sign(x2 - x1) * 8} ${channelY} Q ${x2} ${channelY}, ${x2} ${channelY - 8} L ${x2} ${y2 + 3}`;
          lx = (x1 + x2) / 2;
          ly = channelY;
        } else if (src.table.gridCol === dst.table.gridCol) {
          // Vertically stacked in same column
          const goingDown = src.table.gridRow < dst.table.gridRow;
          const x1 = src.table.x + src.table.w / 2;
          const y1 = goingDown ? src.table.y + src.table.h : src.table.y;
          const x2 = dst.table.x + dst.table.w / 2;
          const y2 = goingDown ? dst.table.y - 3 : dst.table.y + dst.table.h + 3;
          const my = (y1 + y2) / 2;
          sx = x1;
          sy = y1;
          path = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
          lx = (x1 + x2) / 2;
          ly = my;
        } else {
          const leftToRight = src.table.x < dst.table.x;
          const x1 = leftToRight ? src.table.x + src.table.w : src.table.x;
          const x2 = leftToRight ? dst.table.x - 3 : dst.table.x + dst.table.w + 3;
          const y1 = src.y;
          const y2 = dst.y;
          const mx = (x1 + x2) / 2;
          sx = x1;
          sy = y1;
          path = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
          lx = mx;
          ly = (y1 + y2) / 2;
        }

        return {
          key: `${lk.from}-${lk.to}-${idx}`,
          path,
          sx,
          sy,
          lx,
          ly,
          label: lk.label?.trim(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const totalW = Math.max(
      260,
      curX - gapX + marginX + (hasSelfLoop ? 38 : 0)
    );
    const totalH = Math.max(
      90,
      curY - gapY + marginY + (skipChannelCount > 0 ? 22 + skipChannelCount * 16 : 0)
    );

    return { placed, resolvedLinks, totalW, totalH };
  }, [rawTables, links]);

  const ariaLabel =
    spec.caption ||
    `Lược đồ quan hệ gồm ${layout.placed.map((t) => t.name).join(', ') || 'phụ thuộc hàm'}`;

  return (
    <DiagramFrame caption={spec.caption}>
      {layout.placed.length > 0 && (
        <div className="p-3 sm:p-4 flex justify-center overflow-x-auto">
          <svg
            role="img"
            aria-label={ariaLabel}
            viewBox={`0 0 ${layout.totalW} ${layout.totalH}`}
            className="w-full h-auto block"
            style={{ maxWidth: `${Math.max(layout.totalW, 320)}px` }}
          >
            <defs>
              <marker
                id={arrowId}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9 5 L 0 8.8 z" className="fill-blue-600 dark:fill-blue-400" />
              </marker>
            </defs>

            {/* Tables */}
            {layout.placed.map((tbl) => (
              <g key={tbl.id}>
                <rect
                  x={tbl.x}
                  y={tbl.y}
                  width={tbl.w}
                  height={tbl.h}
                  rx={7}
                  strokeWidth={1.4}
                  className="fill-white dark:fill-[#161B22] stroke-slate-300 dark:stroke-[#30363D]"
                />
                {/* Header bar */}
                <path
                  d={`M ${tbl.x + 7} ${tbl.y} H ${tbl.x + tbl.w - 7} Q ${tbl.x + tbl.w} ${tbl.y}, ${tbl.x + tbl.w} ${tbl.y + 7} V ${tbl.y + HEADER_H} H ${tbl.x} V ${tbl.y + 7} Q ${tbl.x} ${tbl.y}, ${tbl.x + 7} ${tbl.y} Z`}
                  className="fill-slate-100 dark:fill-[#1C2128]"
                />
                <line
                  x1={tbl.x}
                  y1={tbl.y + HEADER_H}
                  x2={tbl.x + tbl.w}
                  y2={tbl.y + HEADER_H}
                  strokeWidth={1}
                  className="stroke-slate-200 dark:stroke-[#30363D]"
                />
                <text
                  x={tbl.x + 12}
                  y={tbl.y + HEADER_H / 2}
                  dominantBaseline="central"
                  fontSize={12.5}
                  fontWeight={700}
                  className="fill-slate-900 dark:fill-[#F0F6FC] font-mono"
                >
                  {tbl.name}
                </text>

                {/* Columns */}
                {tbl.columns.map((col, cIdx) => {
                  const rowTop = tbl.y + HEADER_H + cIdx * ROW_H;
                  const rowMid = rowTop + ROW_H / 2;
                  const nameX = tbl.x + 12;
                  const nameW = Math.min(tbl.w - 64, estimateTextWidth(col.name, 7.1));

                  // Right-aligned badges
                  let rightCursor = tbl.x + tbl.w - 8;
                  const badges: Array<{ label: string; x: number; w: number; kind: 'pk' | 'fk' }> = [];
                  if (col.fk) {
                    const bw = 24;
                    rightCursor -= bw;
                    badges.push({ label: 'FK', x: rightCursor, w: bw, kind: 'fk' });
                    rightCursor -= 4;
                  }
                  if (col.pk) {
                    const bw = 24;
                    rightCursor -= bw;
                    badges.push({ label: 'PK', x: rightCursor, w: bw, kind: 'pk' });
                    rightCursor -= 4;
                  }

                  return (
                    <g key={`${tbl.id}-${col.name}-${cIdx}`}>
                      {cIdx > 0 && (
                        <line
                          x1={tbl.x + 1}
                          y1={rowTop}
                          x2={tbl.x + tbl.w - 1}
                          y2={rowTop}
                          strokeWidth={0.85}
                          className="stroke-slate-200/75 dark:stroke-[#30363D]/75"
                        />
                      )}
                      <text
                        x={nameX}
                        y={rowMid}
                        dominantBaseline="central"
                        fontSize={11.5}
                        fontWeight={col.pk ? 700 : 500}
                        className="fill-slate-800 dark:fill-slate-200 font-mono"
                      >
                        {col.name}
                      </text>
                      {col.pk && (
                        <line
                          x1={nameX}
                          y1={rowMid + 7}
                          x2={nameX + Math.max(18, nameW)}
                          y2={rowMid + 7}
                          strokeWidth={1.35}
                          className="stroke-amber-600 dark:stroke-amber-400"
                        />
                      )}
                      {col.type && (
                        <text
                          x={rightCursor - 2}
                          y={rowMid}
                          textAnchor="end"
                          dominantBaseline="central"
                          fontSize={10}
                          className="fill-slate-400 dark:fill-slate-500 font-mono"
                        >
                          {col.type}
                        </text>
                      )}
                      {badges.map((b) => (
                        <g key={b.kind}>
                          <rect
                            x={b.x}
                            y={rowMid - 8}
                            width={b.w}
                            height={16}
                            rx={3.5}
                            strokeWidth={0.9}
                            className={
                              b.kind === 'pk'
                                ? 'fill-amber-50 dark:fill-amber-500/15 stroke-amber-300 dark:stroke-amber-500/40'
                                : 'fill-sky-50 dark:fill-sky-500/15 stroke-sky-300 dark:stroke-sky-500/40'
                            }
                          />
                          <text
                            x={b.x + b.w / 2}
                            y={rowMid}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={9.5}
                            fontWeight={700}
                            className={
                              b.kind === 'pk'
                                ? 'fill-amber-700 dark:fill-amber-300 font-mono'
                                : 'fill-sky-700 dark:fill-sky-300 font-mono'
                            }
                          >
                            {b.label}
                          </text>
                        </g>
                      ))}
                    </g>
                  );
                })}
              </g>
            ))}

            {/* Foreign Key Links */}
            <g className="schema-links">
              {layout.resolvedLinks.map((lk) => {
                const pillW = lk.label ? Math.max(24, lk.label.length * 6.5 + 10) : 0;
                return (
                  <g key={lk.key}>
                    <path
                      d={lk.path}
                      fill="none"
                      strokeWidth={1.65}
                      markerEnd={`url(#${arrowId})`}
                      className="stroke-blue-600 dark:stroke-blue-400"
                    />
                    <circle
                      cx={lk.sx}
                      cy={lk.sy}
                      r={2.8}
                      className="fill-blue-600 dark:fill-blue-400"
                    />
                    {lk.label && (
                      <g>
                        <rect
                          x={lk.lx - pillW / 2}
                          y={lk.ly - 8.5}
                          width={pillW}
                          height={17}
                          rx={4}
                          strokeWidth={0.9}
                          className="fill-[#F8FAFC] dark:fill-[#0D1117] stroke-blue-200 dark:stroke-blue-500/35"
                        />
                        <text
                          x={lk.lx}
                          y={lk.ly}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={10}
                          fontWeight={600}
                          className="fill-blue-700 dark:fill-blue-300 font-mono"
                        >
                          {lk.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      )}

      {/* Functional Dependencies */}
      {fds.length > 0 && (
        <div
          role={layout.placed.length === 0 ? 'img' : undefined}
          aria-label={layout.placed.length === 0 ? ariaLabel : undefined}
          className={`px-4 py-3 ${
            layout.placed.length > 0
              ? 'border-t border-slate-200/70 dark:border-[#30363D]'
              : ''
          } bg-surface-light/60 dark:bg-surface-dark/40`}
        >
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            Phụ thuộc hàm (FD)
          </p>
          <div className="flex flex-wrap gap-2">
            {fds.map((fd, idx) => (
              <div
                key={`${fd.lhs}-${fd.rhs}-${idx}`}
                className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-xs shadow-hairline"
              >
                <span className="font-mono font-semibold text-slate-900 dark:text-[#F0F6FC]">
                  {fd.lhs}
                </span>
                <ArrowRight
                  className="w-3.5 h-3.5 text-accent dark:text-blue-400 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-mono font-semibold text-accent dark:text-blue-400">
                  {fd.rhs}
                </span>
                {fd.note && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 border-l border-slate-200 dark:border-[#30363D] pl-1.5 ml-0.5">
                    {fd.note}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </DiagramFrame>
  );
}

/* ============================================================================
 * 3. TREE / HIERARCHY / RELATIONAL ALGEBRA / ANSI-SPARC DIAGRAM
 * ========================================================================== */

interface MeasuredTreeNode extends TreeNode {
  w: number;
  h: number;
  resolvedTone: Tone;
}

function measureTreeNode(node: TreeNode): MeasuredTreeNode {
  const label = String(node.label ?? '');
  const sublabel = node.sublabel != null ? String(node.sublabel) : undefined;
  const x = Number(node.x) || 0;
  const y = Number(node.y) || 0;
  const labelW = estimateTextWidth(label, 7.6);
  const subW = sublabel ? estimateTextWidth(sublabel, 6.2) : 0;
  const labelLines = splitLines(label).length;
  const w = node.width ?? Math.max(106, Math.min(250, Math.ceil(Math.max(labelW, subW) + 28)));
  const h =
    node.height ??
    (sublabel
      ? 46 + (labelLines - 1) * 14
      : 34 + (labelLines - 1) * 14);
  return {
    ...node,
    label,
    sublabel,
    x,
    y,
    w,
    h,
    resolvedTone: resolveTone(node.tone),
  };
}

function rectBoundaryDistance(w: number, h: number, ux: number, uy: number): number {
  const hx = w / 2;
  const hy = h / 2;
  const ax = Math.abs(ux);
  const ay = Math.abs(uy);
  const tx = ax > 1e-4 ? hx / ax : Infinity;
  const ty = ay > 1e-4 ? hy / ay : Infinity;
  return Math.min(tx, ty);
}

function TreeDiagram({ spec }: { spec: TreeDiagramSpec }) {
  const uid = useId().replace(/:/g, '');
  const arrowId = `tree-arrow-${uid}`;
  const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  const edges = Array.isArray(spec.edges) ? spec.edges : [];
  const baseW = Number(spec.width) > 0 ? Number(spec.width) : 600;
  const baseH = Number(spec.height) > 0 ? Number(spec.height) : 260;

  const measured = useMemo(() => {
    const list = nodes.map(measureTreeNode);
    const byId = new Map<string, MeasuredTreeNode>();
    for (const n of list) byId.set(n.id, n);
    return { list, byId };
  }, [nodes]);

  const viewBox = useMemo(() => {
    let minX = 0;
    let minY = 0;
    let maxX = baseW;
    let maxY = baseH;
    const pad = 18;
    for (const n of measured.list) {
      minX = Math.min(minX, n.x - n.w / 2 - pad);
      minY = Math.min(minY, n.y - n.h / 2 - pad);
      maxX = Math.max(maxX, n.x + n.w / 2 + pad);
      maxY = Math.max(maxY, n.y + n.h / 2 + pad);
    }
    return {
      minX: Math.floor(minX),
      minY: Math.floor(minY),
      w: Math.ceil(maxX - minX),
      h: Math.ceil(maxY - minY),
    };
  }, [measured.list, baseW, baseH]);

  const ariaLabel =
    spec.caption ||
    `Sơ đồ cây gồm ${measured.list.map((n) => n.label).slice(0, 6).join(', ')}`;

  return (
    <DiagramFrame caption={spec.caption}>
      <div className="p-3 sm:p-4 flex justify-center overflow-x-auto">
        <svg
          role="img"
          aria-label={ariaLabel}
          viewBox={`${viewBox.minX} ${viewBox.minY} ${viewBox.w} ${viewBox.h}`}
          className="w-full h-auto block"
          style={{ maxWidth: `${Math.max(viewBox.w, 320)}px` }}
        >
          <defs>
            <marker
              id={arrowId}
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.2 L 9 5 L 0 8.8 z" className="fill-slate-500 dark:fill-slate-400" />
            </marker>
          </defs>

          {/* Edges */}
          <g className="tree-edges">
            {edges.map((edge, idx) => {
              const a = measured.byId.get(edge.from);
              const b = measured.byId.get(edge.to);
              if (!a || !b) return null;

              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const dist = Math.hypot(dx, dy) || 1;
              const ux = dx / dist;
              const uy = dy / dist;

              const dA = rectBoundaryDistance(a.w, a.h, ux, uy);
              const dB = rectBoundaryDistance(b.w, b.h, -ux, -uy) + (edge.arrow ? 3 : 0);

              const x1 = a.x + ux * Math.min(dist * 0.45, dA);
              const y1 = a.y + uy * Math.min(dist * 0.45, dA);
              const x2 = b.x - ux * Math.min(dist * 0.45, dB);
              const y2 = b.y - uy * Math.min(dist * 0.45, dB);

              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              const labelText = edge.label?.trim();
              const pillW = labelText ? Math.max(24, labelText.length * 6.5 + 10) : 0;

              return (
                <g key={`${edge.from}-${edge.to}-${idx}`}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    strokeWidth={1.6}
                    strokeDasharray={edge.dashed ? '5 3' : undefined}
                    markerEnd={edge.arrow ? `url(#${arrowId})` : undefined}
                    className="stroke-slate-400 dark:stroke-slate-500"
                  />
                  {labelText && (
                    <g>
                      <rect
                        x={mx - pillW / 2}
                        y={my - 8.5}
                        width={pillW}
                        height={17}
                        rx={4}
                        strokeWidth={0.9}
                        className="fill-[#F8FAFC] dark:fill-[#0D1117] stroke-slate-200 dark:stroke-[#30363D]"
                      />
                      <text
                        x={mx}
                        y={my}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={10}
                        fontWeight={600}
                        className="fill-slate-600 dark:fill-slate-300 font-mono"
                      >
                        {labelText}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Nodes */}
          <g className="tree-nodes">
            {measured.list.map((n) => {
              const cls = TREE_TONE_CLASSES[n.resolvedTone];
              const labelY = n.sublabel ? n.y - 7 : n.y;
              const subY = n.y + n.h / 2 - 11;

              return (
                <g key={n.id}>
                  <rect
                    x={n.x - n.w / 2}
                    y={n.y - n.h / 2}
                    width={n.w}
                    height={n.h}
                    rx={8}
                    strokeWidth={1.5}
                    className={cls.box}
                  />
                  {renderMultilineText({
                    x: n.x,
                    y: labelY,
                    text: n.label,
                    fontSize: 12,
                    fontWeight: 700,
                    className: cls.label,
                  })}
                  {n.sublabel && (
                    <text
                      x={n.x}
                      y={subY}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={10.5}
                      fontWeight={500}
                      className={cls.sublabel}
                    >
                      {n.sublabel}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </DiagramFrame>
  );
}

/* ============================================================================
 * 4. GEOMETRY / GRID / SHAPES DIAGRAM
 * ========================================================================== */

function formatPoints(points?: string | Array<[number, number]>): string {
  if (!points) return '';
  if (typeof points === 'string') return points;
  if (Array.isArray(points)) {
    return points.map((p) => `${p[0]},${p[1]}`).join(' ');
  }
  return '';
}

function ShapesDiagram({ spec }: { spec: ShapesDiagramSpec }) {
  const uid = useId().replace(/:/g, '');
  const items = Array.isArray(spec.items) ? spec.items : [];
  const w = Number(spec.width) > 0 ? Number(spec.width) : 380;
  const h = Number(spec.height) > 0 ? Number(spec.height) : 260;

  const ariaLabel = spec.caption || 'Hình minh họa hình học';

  return (
    <DiagramFrame caption={spec.caption}>
      <div className="p-3 sm:p-4 flex justify-center overflow-x-auto">
        <svg
          role="img"
          aria-label={ariaLabel}
          viewBox={`0 0 ${w} ${h}`}
          className="w-full h-auto block"
          style={{ maxWidth: `${Math.max(w, 280)}px` }}
        >
          <defs>
            {TONES.map((tone) => (
              <marker
                key={tone}
                id={`shape-arrow-${uid}-${tone}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9 5 L 0 8.8 z" className={SHAPE_TONE_CLASSES[tone].markerFill} />
              </marker>
            ))}
          </defs>

          {items.map((item, idx) => {
            const shapeKind = item.shape ?? item.kind ?? item.type;
            const tone = resolveTone(item.tone);
            const cls = SHAPE_TONE_CLASSES[tone];
            const strokeWidth = item.bold ? 2.4 : 1.65;
            const dash = item.dashed ? '5 4' : undefined;
            const itemText = item.text ?? item.label;

            if (shapeKind === 'rect') {
              const x = Number(item.x ?? 0);
              const y = Number(item.y ?? 0);
              const rw = Number(item.w ?? 0);
              const rh = Number(item.h ?? 0);
              return (
                <g key={idx}>
                  <rect
                    x={x}
                    y={y}
                    width={rw}
                    height={rh}
                    rx={item.rx ?? 2}
                    strokeWidth={strokeWidth}
                    strokeDasharray={dash}
                    className={item.fill === false ? `fill-none ${cls.stroke}` : cls.shape}
                  />
                  {itemText && (
                    <text
                      x={x + rw / 2}
                      y={y + rh / 2}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={item.fontSize ?? 12}
                      fontWeight={item.bold ? 700 : 600}
                      className={cls.text}
                    >
                      {itemText}
                    </text>
                  )}
                </g>
              );
            }

            if (shapeKind === 'circle') {
              const cx = Number(item.cx ?? item.x ?? 0);
              const cy = Number(item.cy ?? item.y ?? 0);
              const r = Number(item.r ?? 10);
              return (
                <g key={idx}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    strokeWidth={strokeWidth}
                    strokeDasharray={dash}
                    className={item.fill === false ? `fill-none ${cls.stroke}` : cls.shape}
                  />
                  {itemText && (
                    <text
                      x={cx}
                      y={cy}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={item.fontSize ?? 12}
                      fontWeight={item.bold ? 700 : 600}
                      className={cls.text}
                    >
                      {itemText}
                    </text>
                  )}
                </g>
              );
            }

            if (shapeKind === 'line') {
              const x1 = Number(item.x1 ?? 0);
              const y1 = Number(item.y1 ?? 0);
              const x2 = Number(item.x2 ?? 0);
              const y2 = Number(item.y2 ?? 0);
              return (
                <line
                  key={idx}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dash}
                  markerEnd={item.arrow ? `url(#shape-arrow-${uid}-${tone})` : undefined}
                  className={cls.stroke}
                />
              );
            }

            if (shapeKind === 'polygon') {
              const pts = formatPoints(item.points);
              if (!pts) return null;
              return (
                <polygon
                  key={idx}
                  points={pts}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dash}
                  strokeLinejoin="round"
                  className={item.fill === false ? `fill-none ${cls.stroke}` : cls.shape}
                />
              );
            }

            if (shapeKind === 'text' && itemText) {
              return (
                <text
                  key={idx}
                  x={Number(item.x ?? 0)}
                  y={Number(item.y ?? 0)}
                  textAnchor={item.anchor ?? 'middle'}
                  dominantBaseline="central"
                  fontSize={item.fontSize ?? 12.5}
                  fontWeight={item.bold ? 700 : 500}
                  className={cls.text}
                >
                  {itemText}
                </text>
              );
            }

            return null;
          })}
        </svg>
      </div>
    </DiagramFrame>
  );
}

/* ============================================================================
 * PUBLIC ENTRYPOINT
 * ========================================================================== */

export function DiagramRenderer({ spec }: { spec: string }) {
  const parsed = useMemo<{ data: DiagramSpec | null; error: string | null }>(() => {
    try {
      const obj = JSON.parse(spec) as Partial<DiagramSpec> | null;
      if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string') {
        return { data: null, error: 'Thiếu trường "type" hợp lệ trong JSON sơ đồ.' };
      }
      if (
        obj.type !== 'er' &&
        obj.type !== 'schema' &&
        obj.type !== 'tree' &&
        obj.type !== 'shapes'
      ) {
        return { data: null, error: `Loại sơ đồ không được hỗ trợ: "${String(obj.type)}".` };
      }
      return { data: obj as DiagramSpec, error: null };
    } catch (e) {
      return {
        data: null,
        error: e instanceof Error ? e.message : 'JSON không hợp lệ',
      };
    }
  }, [spec]);

  if (parsed.error || !parsed.data) {
    return <DiagramFallback message={parsed.error ?? 'Lỗi dữ liệu sơ đồ'} raw={spec} />;
  }

  switch (parsed.data.type) {
    case 'er':
      return <ErDiagram spec={parsed.data} />;
    case 'schema':
      return <SchemaDiagram spec={parsed.data} />;
    case 'tree':
      return <TreeDiagram spec={parsed.data} />;
    case 'shapes':
      return <ShapesDiagram spec={parsed.data} />;
  }
}
