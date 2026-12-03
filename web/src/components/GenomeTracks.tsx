import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Maximize2,
  Minimize2,
  MousePointerClick,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  Info,
} from 'lucide-react';
import {
  ALL_STAGES,
  STAGE_COLORS,
  type MethFeature,
  type RegionGene,
  type RegionResponse,
  type SharedOverlap,
  type Stage,
} from '../types';
import { formatBp, formatSpan } from '../api';

interface GenomeTracksProps {
  region: RegionResponse | null;
  loading: boolean;
  selectedGeneId: string | null;
  activeStages: Stage[];
  showSharedTrack: boolean;
  showSmoothTrend: boolean;
  smoothBandwidth: number; // 0.05 to 1.0
  onSelectGene: (geneId: string) => void;
  onSelectDmr?: (dmr: MethFeature) => void;
  onNavigateRegion: (chr: string, start: number, end: number) => void;
  onZoom: (factor: number, centerBp?: number) => void;
  onPan: (fraction: number) => void;
}

interface TooltipState {
  x: number;
  y: number;
  title: string;
  subtitle?: string;
  badge?: { text: string; color: string };
  rows: Array<{ label: string; value: string }>;
}

const LEFT_PAD = 76;
const RIGHT_PAD = 20;

/** Diverging blue (-0.5) -> light slate (0) -> crimson (+0.5) color scale */
function diffColor(diff: number): string {
  const clamped = Math.max(-0.55, Math.min(0.55, diff));
  const t = Math.abs(clamped) / 0.55;
  if (clamped >= 0) {
    // white-pink -> crimson (#dc2626)
    const r = Math.round(248 - (248 - 220) * t);
    const g = Math.round(224 - (224 - 38) * t);
    const b = Math.round(224 - (224 - 38) * t);
    return `rgb(${r},${g},${b})`;
  } else {
    // white-blue -> royal blue (#2563eb)
    const r = Math.round(224 - (224 - 37) * t);
    const g = Math.round(234 - (234 - 99) * t);
    const b = Math.round(252 - (252 - 235) * t);
    return `rgb(${r},${g},${b})`;
  }
}

/** Compute nice genomic tick intervals */
function computeTicks(start: number, end: number, targetCount = 6): number[] {
  const span = Math.max(1, end - start);
  const rawStep = span / targetCount;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let step = mag;
  if (norm >= 5) step = 5 * mag;
  else if (norm >= 2) step = 2 * mag;
  const first = Math.ceil(start / step) * step;
  const ticks: number[] = [];
  for (let v = first; v <= end; v += step) {
    ticks.push(v);
  }
  return ticks;
}

/** Pack genes into non-overlapping horizontal lanes */
function packGeneLanes(
  genes: RegionGene[],
  start: number,
  end: number,
  plotW: number
): Array<{ gene: RegionGene; lane: number }> {
  const span = Math.max(1, end - start);
  const laneEnds: number[] = [];
  const result: Array<{ gene: RegionGene; lane: number }> = [];

  for (const g of genes) {
    const x1 = ((Math.max(start, g.start) - start) / span) * plotW;
    const x2 = ((Math.min(end, g.end) - start) / span) * plotW;
    const labelText = g.gene_symbol ? `${g.gene_id} [${g.gene_symbol}]` : g.gene_id;
    const labelW = labelText.length * 6.4 + 28;
    const rightPx = Math.max(x2, x1 + labelW) + 12;

    let assigned = -1;
    for (let i = 0; i < laneEnds.length; i++) {
      if (x1 >= laneEnds[i]) {
        assigned = i;
        laneEnds[i] = rightPx;
        break;
      }
    }
    if (assigned === -1) {
      assigned = laneEnds.length;
      laneEnds.push(rightPx);
    }
    result.push({ gene: g, lane: assigned });
  }
  return result;
}

/** Gaussian kernel smoother for DML diff trend lines */
function computeSmoothCurve(
  dmls: MethFeature[],
  start: number,
  end: number,
  bandwidthFrac: number,
  gridN = 90
): Array<{ bp: number; y: number }> {
  if (dmls.length < 3) return [];
  const span = Math.max(1, end - start);
  const sigma = Math.max(span * bandwidthFrac * 0.12, span / 80);
  const twoSigmaSq = 2 * sigma * sigma;
  const pts: Array<{ bp: number; y: number }> = [];

  for (let i = 0; i < gridN; i++) {
    const bp = start + (span * i) / (gridN - 1);
    let wSum = 0;
    let ySum = 0;
    for (let j = 0; j < dmls.length; j++) {
      const d = dmls[j].start - bp;
      if (Math.abs(d) > sigma * 3.2) continue;
      const w = Math.exp(-(d * d) / twoSigmaSq);
      wSum += w;
      ySum += w * dmls[j].diff;
    }
    if (wSum > 0.15) {
      pts.push({ bp, y: ySum / wSum });
    }
  }
  return pts;
}

export const GenomeTracks: React.FC<GenomeTracksProps> = ({
  region,
  loading,
  selectedGeneId,
  activeStages,
  showSharedTrack,
  showSmoothTrend,
  smoothBandwidth,
  onSelectGene,
  onSelectDmr,
  onNavigateRegion,
  onZoom,
  onPan,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(900);
  const [expanded, setExpanded] = useState(false);
  const [hoverBp, setHoverBp] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  // Drag-to-pan state
  const [dragDeltaPx, setDragDeltaPx] = useState(0);
  const dragStartRef = useRef<{ x: number; startBp: number; endBp: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 200) {
          setWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded]);

  const plotW = Math.max(300, width - LEFT_PAD - RIGHT_PAD);
  const stagesOrdered = ALL_STAGES.filter((s) => activeStages.includes(s));

  const viewStart = region ? region.start : 1;
  const viewEnd = region ? region.end : 100000;
  const viewSpan = Math.max(1, viewEnd - viewStart);

  // Apply live drag offset
  const dragBpOffset = dragDeltaPx !== 0 ? -(dragDeltaPx / plotW) * viewSpan : 0;
  const effStart = viewStart + dragBpOffset;
  const effEnd = viewEnd + dragBpOffset;

  const bpToX = (bp: number) => LEFT_PAD + ((bp - effStart) / viewSpan) * plotW;
  const xToBp = (x: number) => effStart + ((x - LEFT_PAD) / plotW) * viewSpan;

  const ticks = useMemo(() => computeTicks(effStart, effEnd, Math.max(4, Math.floor(plotW / 130))), [effStart, effEnd, plotW]);

  const packedGenes = useMemo(() => {
    if (!region) return [];
    return packGeneLanes(region.genes.slice(0, 120), effStart, effEnd, plotW);
  }, [region, effStart, effEnd, plotW]);

  const numGeneLanes = Math.min(8, Math.max(1, packedGenes.reduce((m, g) => Math.max(m, g.lane + 1), 1)));

  // Precompute smooth trend curves per stage
  const smoothCurves = useMemo(() => {
    if (!region || !showSmoothTrend) return {} as Record<Stage, Array<{ bp: number; y: number }>>;
    const byStage: Record<string, MethFeature[]> = {};
    for (const st of stagesOrdered) byStage[st] = [];
    for (const d of region.dmls) {
      if (byStage[d.stage]) byStage[d.stage].push(d);
    }
    const out: Record<string, Array<{ bp: number; y: number }>> = {};
    for (const st of stagesOrdered) {
      out[st] = computeSmoothCurve(byStage[st], viewStart, viewEnd, smoothBandwidth);
    }
    return out as Record<Stage, Array<{ bp: number; y: number }>>;
  }, [region, showSmoothTrend, smoothBandwidth, stagesOrdered, viewStart, viewEnd]);

  // Layout vertical coordinates
  const RULER_Y = 0;
  const RULER_H = 30;
  const GENE_Y = RULER_Y + RULER_H + 8;
  const GENE_LANE_H = 32;
  const GENE_H = numGeneLanes * GENE_LANE_H + 14;

  const DMR_Y = GENE_Y + GENE_H + 12;
  const DMR_ROW_H = 24;
  const DMR_H = Math.max(1, stagesOrdered.length) * DMR_ROW_H + 12;

  const SHARED_Y = DMR_Y + DMR_H + (showSharedTrack ? 12 : 0);
  const SHARED_H = showSharedTrack ? 42 : 0;

  const DML_Y = SHARED_Y + SHARED_H + 12;
  const DML_H = 190;

  const TOTAL_H = DML_Y + DML_H + 34;

  // Mouse interactions
  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!region || e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < LEFT_PAD || x > LEFT_PAD + plotW) return;
    dragStartRef.current = { x: e.clientX, startBp: region.start, endBp: region.end };
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!region) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x >= LEFT_PAD && x <= LEFT_PAD + plotW) {
      setHoverX(x);
      setHoverBp(Math.round(xToBp(x)));
    } else {
      setHoverX(null);
      setHoverBp(null);
    }
    if (dragStartRef.current) {
      setDragDeltaPx(e.clientX - dragStartRef.current.x);
    }
  };

  const handleMouseUp = () => {
    if (dragStartRef.current && region) {
      const dx = dragDeltaPx;
      const { startBp, endBp } = dragStartRef.current;
      dragStartRef.current = null;
      setDragDeltaPx(0);
      if (Math.abs(dx) > 6) {
        const shift = Math.round(-(dx / plotW) * (endBp - startBp));
        const newStart = Math.max(1, Math.min(region.chr_length - (endBp - startBp), startBp + shift));
        const newEnd = Math.min(region.chr_length, newStart + (endBp - startBp));
        onNavigateRegion(region.chr, newStart, newEnd);
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!region) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x >= LEFT_PAD && x <= LEFT_PAD + plotW) {
      onZoom(0.5, xToBp(x));
    }
  };

  const showTip = (e: React.MouseEvent, tip: Omit<TooltipState, 'x' | 'y'>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTooltip({
      ...tip,
      x: Math.min(rect.width - 280, Math.max(12, e.clientX - rect.left + 14)),
      y: Math.max(12, e.clientY - rect.top - 10),
    });
  };

  const exportSvg = () => {
    if (!svgRef.current || !region) return;
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    const data = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([data], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ceasmallr_${region.chr}_${region.start}_${region.end}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPng = () => {
    if (!svgRef.current || !region) return;
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    const data = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    const url = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = TOTAL_H * scale;
      const ctx = canvas.getContext('2d')!;
      ctx.scale(scale, scale);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, TOTAL_H);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `ceasmallr_${region.chr}_${region.start}_${region.end}.png`;
      a.click();
    };
    img.src = url;
  };

  const handleIdeogramClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!region) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const center = Math.round(frac * region.chr_length);
    const half = Math.round(viewSpan / 2);
    const ns = Math.max(1, Math.min(region.chr_length - viewSpan, center - half));
    onNavigateRegion(region.chr, ns, Math.min(region.chr_length, ns + viewSpan));
  };

  const wrapperClass = expanded
    ? 'fixed inset-4 z-50 bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden'
    : 'bg-white rounded-xl shadow-sm border border-slate-200/90 flex flex-col overflow-hidden';

  const concordantCount = region ? region.shared.filter((s) => s.concordant).length : 0;

  return (
    <div className={wrapperClass}>
      {/* Card Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-sm font-semibold text-slate-900">
            {region ? `${region.chr}:${formatBp(region.start)}-${formatBp(region.end)}` : 'Loading region...'}
          </span>
          {region && (
            <>
              <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                {formatSpan(region.width)}
              </span>
              <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200">
                {region.dml_total.toLocaleString()} DMLs
              </span>
              <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200">
                {region.dmrs.length.toLocaleString()} DMRs
              </span>
              {region.shared.length > 0 && (
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {region.shared.length} shared ({concordantCount} concordant)
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Quick inline nav */}
          <div className="hidden sm:flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden mr-1">
            <button
              onClick={() => onPan(-0.25)}
              title="Pan left"
              className="p-1.5 hover:bg-slate-100 text-slate-600 transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onZoom(0.5)}
              title="Zoom in 2x"
              className="p-1.5 hover:bg-slate-100 text-slate-600 border-l border-slate-200 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onZoom(2)}
              title="Zoom out 2x"
              className="p-1.5 hover:bg-slate-100 text-slate-600 border-l border-slate-200 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onPan(0.25)}
              title="Pan right"
              className="p-1.5 hover:bg-slate-100 text-slate-600 border-l border-slate-200 transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={exportSvg}
            disabled={!region}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> SVG
          </button>
          <button
            onClick={exportPng}
            disabled={!region}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> PNG
          </button>
          <button
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Exit fullscreen' : 'Expand tracks'}
            className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Chromosome Minimap Bar */}
      {region && (
        <div className="px-4 py-2 bg-white border-b border-slate-100 flex items-center gap-3">
          <span className="text-[11px] font-mono text-slate-500 shrink-0">
            {region.chr} ({formatSpan(region.chr_length)})
          </span>
          <div
            onClick={handleIdeogramClick}
            title="Click anywhere on chromosome to jump"
            className="relative flex-1 h-3 bg-slate-100 rounded-full border border-slate-200 cursor-pointer overflow-hidden"
          >
            <div
              className="absolute top-0 bottom-0 bg-sky-500/80 border border-sky-700 rounded-full min-w-[6px]"
              style={{
                left: `${(region.start / region.chr_length) * 100}%`,
                width: `${Math.max(0.8, (region.width / region.chr_length) * 100)}%`,
              }}
            />
          </div>
          {hoverBp !== null ? (
            <span className="text-[11px] font-mono text-sky-700 font-medium shrink-0 w-32 text-right">
              pos: {formatBp(hoverBp)}
            </span>
          ) : (
            <span className="text-[11px] text-slate-400 shrink-0 hidden md:inline-flex items-center gap-1">
              <MousePointerClick className="w-3 h-3" /> Drag to pan · Double-click to zoom
            </span>
          )}
        </div>
      )}

      {/* Main SVG Tracks */}
      <div
        ref={containerRef}
        className={`relative flex-1 overflow-y-auto select-none ${loading ? 'opacity-60 transition-opacity' : ''}`}
      >
        {region && (
          <svg
            ref={svgRef}
            width={width}
            height={TOTAL_H}
            className={`block ${dragStartRef.current ? 'cursor-grabbing' : 'cursor-grab'}`}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              handleMouseUp();
              setHoverX(null);
              setHoverBp(null);
              setTooltip(null);
            }}
            onDoubleClick={handleDoubleClick}
          >
            <defs>
              <clipPath id="plot-clip">
                <rect x={LEFT_PAD} y={0} width={plotW} height={TOTAL_H} />
              </clipPath>
              <linearGradient id="dmr-legend-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#2563eb" />
                <stop offset="50%" stopColor="#f1f5f9" />
                <stop offset="100%" stopColor="#dc2626" />
              </linearGradient>
            </defs>

            {/* Vertical grid lines */}
            <g>
              {ticks.map((t) => {
                const x = bpToX(t);
                if (x < LEFT_PAD || x > LEFT_PAD + plotW) return null;
                return (
                  <g key={t}>
                    <line x1={x} y1={RULER_H} x2={x} y2={TOTAL_H - 22} stroke="#f1f5f9" strokeWidth={1} />
                    <line x1={x} y1={RULER_H - 5} x2={x} y2={RULER_H} stroke="#94a3b8" strokeWidth={1} />
                    <text
                      x={x}
                      y={RULER_H - 9}
                      textAnchor="middle"
                      fontSize={10}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#64748b"
                    >
                      {formatBp(t)}
                    </text>
                  </g>
                );
              })}
              <line x1={LEFT_PAD} y1={RULER_H} x2={LEFT_PAD + plotW} y2={RULER_H} stroke="#cbd5e1" strokeWidth={1} />
            </g>

            {/* TRACK 1: GENES */}
            <g>
              <text x={LEFT_PAD - 10} y={GENE_Y + 18} textAnchor="end" fontSize={11} fontWeight={600} fill="#334155">
                Genes
              </text>
              <rect
                x={LEFT_PAD}
                y={GENE_Y}
                width={plotW}
                height={GENE_H}
                fill="#fafafa"
                stroke="#e2e8f0"
                rx={4}
              />
              <g clipPath="url(#plot-clip)">
                {packedGenes.map(({ gene, lane }) => {
                  if (lane >= 8) return null;
                  const isSel = gene.gene_id === selectedGeneId;
                  const yMid = GENE_Y + 18 + lane * GENE_LANE_H;
                  const gx1 = bpToX(gene.start);
                  const gx2 = bpToX(gene.end);
                  const promX1 = gene.strand === '+' ? bpToX(gene.start - 2000) : gx2;
                  const promX2 = gene.strand === '+' ? gx1 : bpToX(gene.end + 2000);
                  const strokeCol = isSel ? '#d97706' : '#475569';
                  const exonFill = isSel ? '#f59e0b' : '#64748b';
                  const labelText = gene.gene_symbol
                    ? `${gene.gene_id} (${gene.gene_symbol})`
                    : gene.gene_id;

                  return (
                    <g
                      key={gene.gene_id}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectGene(gene.gene_id);
                      }}
                      onMouseMove={(e) =>
                        showTip(e, {
                          title: gene.gene_id,
                          subtitle: gene.product || 'Uncharacterized locus',
                          badge: gene.gene_symbol
                            ? { text: gene.gene_symbol, color: '#0284c7' }
                            : undefined,
                          rows: [
                            { label: 'Locus', value: `${formatBp(gene.start)}–${formatBp(gene.end)} (${gene.strand})` },
                            { label: 'Length', value: formatSpan(gene.end - gene.start + 1) },
                            { label: 'Biotype', value: gene.biotype || '—' },
                            {
                              label: 'DMLs (Z/L/E/S)',
                              value: `${gene.zygote_dml} / ${gene.larvae_dml} / ${gene.egg_dml} / ${gene.sperm_dml}`,
                            },
                            {
                              label: 'DMRs (Z/L/E/S)',
                              value: `${gene.zygote_dmr} / ${gene.larvae_dmr} / ${gene.egg_dmr} / ${gene.sperm_dmr}`,
                            },
                          ],
                        })
                      }
                      onMouseLeave={() => setTooltip(null)}
                    >
                      {/* 2kb promoter subtle highlight for selected gene */}
                      {isSel && (
                        <rect
                          x={Math.min(promX1, promX2)}
                          y={yMid - 7}
                          width={Math.max(2, Math.abs(promX2 - promX1))}
                          height={14}
                          fill="#fef3c7"
                          stroke="#fcd34d"
                          strokeDasharray="2,2"
                          rx={2}
                        />
                      )}
                      {/* Gene backbone */}
                      <line x1={gx1} y1={yMid} x2={gx2} y2={yMid} stroke={strokeCol} strokeWidth={isSel ? 2.2 : 1.5} />
                      {/* Exons */}
                      {gene.exons.length > 0 ? (
                        gene.exons.map(([es, ee], idx) => {
                          const ex1 = bpToX(es);
                          const ex2 = bpToX(ee);
                          return (
                            <rect
                              key={idx}
                              x={ex1}
                              y={yMid - 5}
                              width={Math.max(1.8, ex2 - ex1)}
                              height={10}
                              fill={exonFill}
                              rx={1}
                            />
                          );
                        })
                      ) : (
                        <rect
                          x={gx1}
                          y={yMid - 4}
                          width={Math.max(3, gx2 - gx1)}
                          height={8}
                          fill={exonFill}
                          opacity={0.85}
                          rx={1}
                        />
                      )}
                      {/* Label */}
                      <text
                        x={Math.max(LEFT_PAD + 4, gx1)}
                        y={yMid - 8}
                        fontSize={10.5}
                        fontWeight={isSel ? 700 : 500}
                        fill={isSel ? '#b45309' : '#334155'}
                      >
                        {gene.strand === '+' ? `${labelText} →` : `← ${labelText}`}
                      </text>
                    </g>
                  );
                })}
                {region.genes.length === 0 && (
                  <text x={LEFT_PAD + plotW / 2} y={GENE_Y + GENE_H / 2 + 4} textAnchor="middle" fontSize={11} fill="#94a3b8">
                    No annotated genes in this window
                  </text>
                )}
              </g>
            </g>

            {/* TRACK 2: DMR HEATMAP */}
            <g>
              <rect x={LEFT_PAD} y={DMR_Y} width={plotW} height={DMR_H} fill="#ffffff" stroke="#e2e8f0" rx={4} />
              {stagesOrdered.map((st, idx) => {
                const ry = DMR_Y + 6 + idx * DMR_ROW_H;
                return (
                  <g key={st}>
                    <text
                      x={LEFT_PAD - 10}
                      y={ry + DMR_ROW_H / 2 + 4}
                      textAnchor="end"
                      fontSize={11}
                      fontWeight={500}
                      fill="#334155"
                    >
                      {st}
                    </text>
                    {idx > 0 && (
                      <line x1={LEFT_PAD} y1={ry} x2={LEFT_PAD + plotW} y2={ry} stroke="#f1f5f9" strokeWidth={1} />
                    )}
                  </g>
                );
              })}
              <g clipPath="url(#plot-clip)">
                {region.dmrs.map((d) => {
                  const sIdx = stagesOrdered.indexOf(d.stage);
                  if (sIdx === -1) return null;
                  const x1 = bpToX(d.start);
                  const x2 = bpToX(d.end);
                  const w = Math.max(2.5, x2 - x1);
                  const ry = DMR_Y + 8 + sIdx * DMR_ROW_H;
                  return (
                    <rect
                      key={d.id}
                      x={x1}
                      y={ry}
                      width={w}
                      height={DMR_ROW_H - 4}
                      fill={diffColor(d.diff)}
                      rx={1.5}
                      className="cursor-pointer hover:stroke-slate-900"
                      strokeWidth={0.8}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectDmr?.(d);
                      }}
                      onMouseMove={(e) =>
                        showTip(e, {
                          title: `${d.stage} DMR`,
                          subtitle: onSelectDmr ? 'Click to inspect BAM alignments' : undefined,
                          badge: {
                            text: `${d.diff >= 0 ? '+' : ''}${(d.diff * 100).toFixed(1)}%`,
                            color: d.diff >= 0 ? '#dc2626' : '#2563eb',
                          },
                          rows: [
                            { label: 'Region', value: `${formatBp(d.start)}–${formatBp(d.end)}` },
                            { label: 'Width', value: `${formatBp(d.width)} bp` },
                            { label: 'Diff (Exp−Ctl)', value: d.diff.toFixed(4) },
                            { label: 'Context', value: d.context || 'intergenic' },
                            { label: 'Gene', value: d.gene_id || '—' },
                          ],
                        })
                      }
                      onMouseLeave={() => setTooltip(null)}
                    />
                  );
                })}
              </g>
            </g>

            {/* TRACK 3: SHARED PARENT-OFFSPRING OVERLAPS */}
            {showSharedTrack && (
              <g>
                <text x={LEFT_PAD - 10} y={SHARED_Y + 24} textAnchor="end" fontSize={10.5} fontWeight={600} fill="#0f766e">
                  Shared
                </text>
                <rect x={LEFT_PAD} y={SHARED_Y} width={plotW} height={SHARED_H} fill="#f8fafc" stroke="#e2e8f0" rx={4} />
                <g clipPath="url(#plot-clip)">
                  {region.shared.map((s) => {
                    const x1 = bpToX(s.start);
                    const x2 = bpToX(s.end);
                    const isDmr = s.type === 'DMR';
                    const y = isDmr ? SHARED_Y + 6 : SHARED_Y + 23;
                    const h = isDmr ? 13 : 11;
                    const fill = s.concordant ? '#059669' : '#d97706';
                    return (
                      <rect
                        key={s.id}
                        x={x1}
                        y={y}
                        width={Math.max(isDmr ? 3.5 : 2.5, x2 - x1)}
                        height={h}
                        fill={fill}
                        opacity={0.88}
                        rx={2}
                        className="cursor-pointer"
                        onMouseMove={(e) =>
                          showTip(e, {
                            title: `Shared ${s.type}: ${s.set_label}`,
                            badge: {
                              text: s.concordant ? 'Concordant' : 'Discordant',
                              color: s.concordant ? '#059669' : '#d97706',
                            },
                            rows: [
                              { label: 'Region', value: `${formatBp(s.start)}–${formatBp(s.end)}` },
                              { label: 'Details', value: s.details },
                            ],
                          })
                        }
                        onMouseLeave={() => setTooltip(null)}
                      />
                    );
                  })}
                  {region.shared.length === 0 && (
                    <text x={LEFT_PAD + plotW / 2} y={SHARED_Y + 25} textAnchor="middle" fontSize={10.5} fill="#94a3b8">
                      No parent–offspring shared overlaps in this window
                    </text>
                  )}
                </g>
              </g>
            )}

            {/* TRACK 4: DML LOLLIPOPS + OPTIONAL SMOOTH TREND */}
            <g>
              <text x={LEFT_PAD - 10} y={DML_Y + 18} textAnchor="end" fontSize={11} fontWeight={600} fill="#334155">
                DML diff
              </text>
              <text x={LEFT_PAD - 10} y={DML_Y + 32} textAnchor="end" fontSize={9.5} fill="#64748b">
                (Exp − Ctl)
              </text>
              <rect x={LEFT_PAD} y={DML_Y} width={plotW} height={DML_H} fill="#ffffff" stroke="#e2e8f0" rx={4} />

              {/* Y-axis ticks (-1, -0.5, 0, +0.5, +1) */}
              {[-1, -0.5, 0, 0.5, 1].map((v) => {
                const y = DML_Y + 14 + ((1 - v) / 2) * (DML_H - 28);
                return (
                  <g key={v}>
                    <line
                      x1={LEFT_PAD}
                      y1={y}
                      x2={LEFT_PAD + plotW}
                      y2={y}
                      stroke={v === 0 ? '#64748b' : '#f1f5f9'}
                      strokeWidth={v === 0 ? 1.2 : 1}
                    />
                    <text
                      x={LEFT_PAD - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize={9.5}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#64748b"
                    >
                      {v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}
                    </text>
                  </g>
                );
              })}

              <g clipPath="url(#plot-clip)">
                {/* DML stems + dots */}
                {region.dmls.map((d) => {
                  const x = bpToX(d.start);
                  const y0 = DML_Y + 14 + 0.5 * (DML_H - 28);
                  const y = DML_Y + 14 + ((1 - Math.max(-1, Math.min(1, d.diff))) / 2) * (DML_H - 28);
                  const col = STAGE_COLORS[d.stage];
                  return (
                    <g
                      key={d.id}
                      onMouseMove={(e) =>
                        showTip(e, {
                          title: `${d.stage} DML`,
                          badge: {
                            text: `${d.diff >= 0 ? '+' : ''}${(d.diff * 100).toFixed(1)}%`,
                            color: col,
                          },
                          rows: [
                            { label: 'CpG Pos', value: formatBp(d.start) },
                            { label: 'Diff (Exp−Ctl)', value: d.diff.toFixed(4) },
                            { label: 'Context', value: d.context || 'intergenic' },
                            { label: 'Gene', value: d.gene_id || '—' },
                          ],
                        })
                      }
                      onMouseLeave={() => setTooltip(null)}
                    >
                      <line x1={x} y1={y0} x2={x} y2={y} stroke={col} strokeWidth={1.1} opacity={0.55} />
                      <circle cx={x} cy={y} r={2.6} fill={col} opacity={0.85} className="cursor-pointer" />
                    </g>
                  );
                })}

                {/* Smooth trend overlays */}
                {showSmoothTrend &&
                  stagesOrdered.map((st) => {
                    const pts = smoothCurves[st];
                    if (!pts || pts.length < 2) return null;
                    const pathD = pts
                      .map((p, idx) => {
                        const x = bpToX(p.bp);
                        const y = DML_Y + 14 + ((1 - Math.max(-1, Math.min(1, p.y))) / 2) * (DML_H - 28);
                        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <path
                        key={`smooth-${st}`}
                        d={pathD}
                        fill="none"
                        stroke={STAGE_COLORS[st]}
                        strokeWidth={2.4}
                        strokeLinecap="round"
                        opacity={0.95}
                        pointerEvents="none"
                      />
                    );
                  })}
              </g>
            </g>

            {/* Crosshair vertical guide */}
            {hoverX !== null && (
              <line
                x1={hoverX}
                y1={RULER_H}
                x2={hoverX}
                y2={DML_Y + DML_H}
                stroke="#0284c7"
                strokeWidth={1}
                strokeDasharray="3,3"
                pointerEvents="none"
              />
            )}

            {/* Bottom Legend */}
            <g transform={`translate(${LEFT_PAD}, ${DML_Y + DML_H + 14})`}>
              {/* Stage colors */}
              {ALL_STAGES.map((st, idx) => (
                <g key={st} transform={`translate(${idx * 78}, 0)`}>
                  <circle cx={5} cy={5} r={4} fill={STAGE_COLORS[st]} />
                  <text x={14} y={9} fontSize={10.5} fill="#475569">
                    {st}
                  </text>
                </g>
              ))}
              {/* DMR color scale */}
              <g transform={`translate(${Math.min(plotW - 220, 330)}, 0)`}>
                <text x={0} y={9} fontSize={10} fill="#64748b">
                  DMR diff: -0.5
                </text>
                <rect x={76} y={1} width={72} height={9} rx={2} fill="url(#dmr-legend-grad)" stroke="#cbd5e1" strokeWidth={0.5} />
                <text x={154} y={9} fontSize={10} fill="#64748b">
                  +0.5
                </text>
              </g>
            </g>
          </svg>
        )}

        {/* Downsample notice */}
        {region?.dml_downsampled && (
          <div className="mx-4 mb-3 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
            <Info className="w-3.5 h-3.5 shrink-0" />
            Showing a representative subset of {region.dmls.length.toLocaleString()} out of {region.dml_total.toLocaleString()} DMLs in this wide window. Zoom in to inspect every individual CpG.
          </div>
        )}

        {/* Floating Tooltip */}
        {tooltip && (
          <div
            className="pointer-events-none absolute z-30 w-64 bg-slate-900/95 text-white rounded-lg shadow-xl border border-slate-700 p-2.5 text-xs backdrop-blur-sm"
            style={{ left: tooltip.x, top: tooltip.y }}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="font-semibold text-white truncate">{tooltip.title}</span>
              {tooltip.badge && (
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-white shrink-0"
                  style={{ backgroundColor: tooltip.badge.color }}
                >
                  {tooltip.badge.text}
                </span>
              )}
            </div>
            {tooltip.subtitle && (
              <p className="text-[11px] text-slate-300 mb-1.5 line-clamp-2">{tooltip.subtitle}</p>
            )}
            <div className="space-y-0.5 border-t border-slate-700/80 pt-1.5">
              {tooltip.rows.map((r) => (
                <div key={r.label} className="flex justify-between gap-2">
                  <span className="text-slate-400">{r.label}</span>
                  <span className="font-mono text-slate-100 text-right truncate max-w-[155px]">{r.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
