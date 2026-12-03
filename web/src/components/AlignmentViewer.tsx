import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderOpen,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  ALL_STAGES,
  STAGE_BG,
  STAGE_COLORS,
  type MethFeature,
  type RegionResponse,
  type Stage,
} from '../types';
import { formatBp, formatSpan } from '../api';
import {
  SAMPLE_BY_ID,
  SAMPLE_CATALOG,
  defaultSamplesAllStages,
  defaultSamplesForStage,
  type SampleAlignmentMeta,
} from '../samples';
import {
  createLocalBamTrack,
  fetchBamWindow,
  fetchRemoteSampleAlignments,
  getSavedProxyBase,
  parseLocalBedGraphFile,
  saveProxyBase,
  sliceBedGraphWindow,
  type AlignedRead,
  type BedGraphPoint,
  type CpGSiteSummary,
  type LocalBamTrack,
  type LocalBedGraphTrack,
  type SampleAlignmentData,
} from '../alignments';

export interface AlignmentViewerProps {
  region: RegionResponse | null;
  focusedDmr: MethFeature | null;
  selectedSampleIds: string[];
  onChangeSelectedSamples: (ids: string[]) => void;
  onFocusDmr: (dmr: MethFeature) => void;
  onNavigateRegion: (chr: string, start: number, end: number) => void;
  onZoom: (factor: number, centerBp?: number) => void;
  onPan: (fraction: number) => void;
}

interface HoverInfo {
  x: number;
  y: number;
  title: string;
  subtitle?: string;
  rows: Array<{ label: string; value: string }>;
}

const MAX_AUTO_LOAD_SPAN = 15_000; // 15 kb max for live BAM read pileup
const LEFT_PAD = 76;
const RIGHT_PAD = 20;

/** Pack reads into non-overlapping horizontal rows (IGV-style pileup) */
function packReadRows(
  reads: AlignedRead[],
  viewStart: number,
  viewEnd: number,
  plotW: number,
  maxRows = 120
): { rows: Array<{ read: AlignedRead; row: number }>; numRows: number } {
  const span = Math.max(1, viewEnd - viewStart);
  const rowEnds: number[] = [];
  const packed: Array<{ read: AlignedRead; row: number }> = [];

  for (let i = 0; i < reads.length; i++) {
    const r = reads[i];
    const x1 = ((r.start - viewStart) / span) * plotW;
    const x2 = ((r.end - viewStart) / span) * plotW;
    const rightPx = Math.max(x2, x1 + 3) + 2;

    let assigned = -1;
    for (let row = 0; row < rowEnds.length; row++) {
      if (x1 >= rowEnds[row]) {
        assigned = row;
        rowEnds[row] = rightPx;
        break;
      }
    }
    if (assigned === -1) {
      if (rowEnds.length >= maxRows) continue;
      assigned = rowEnds.length;
      rowEnds.push(rightPx);
    }
    packed.push({ read: r, row: assigned });
  }

  return { rows: packed, numRows: Math.max(1, rowEnds.length) };
}

/** Color for 0..100% CpG methylation bar (blue -> violet -> crimson) */
function methPctColor(pct: number): string {
  const t = Math.max(0, Math.min(1, pct / 100));
  if (t < 0.5) {
    const u = t * 2;
    const r = Math.round(37 + (124 - 37) * u);
    const g = Math.round(99 + (58 - 99) * u);
    const b = Math.round(235 + (237 - 235) * u);
    return `rgb(${r},${g},${b})`;
  } else {
    const u = (t - 0.5) * 2;
    const r = Math.round(124 + (220 - 124) * u);
    const g = Math.round(58 + (38 - 58) * u);
    const b = Math.round(237 + (38 - 237) * u);
    return `rgb(${r},${g},${b})`;
  }
}

function computeTicks(start: number, end: number, target = 6): number[] {
  const span = Math.max(1, end - start);
  const rawStep = span / target;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let step = mag;
  if (norm >= 5) step = 5 * mag;
  else if (norm >= 2) step = 2 * mag;
  const first = Math.ceil(start / step) * step;
  const ticks: number[] = [];
  for (let v = first; v <= end; v += step) ticks.push(v);
  return ticks;
}

interface SampleTrackState {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  data?: SampleAlignmentData;
  error?: string;
}

export const AlignmentViewer: React.FC<AlignmentViewerProps> = ({
  region,
  focusedDmr,
  selectedSampleIds,
  onChangeSelectedSamples,
  onFocusDmr,
  onNavigateRegion,
  onZoom,
  onPan,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerStage, setPickerStage] = useState<Stage>(focusedDmr?.stage || 'Zygote');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [proxyBase, setProxyBase] = useState<string>(() => getSavedProxyBase());
  const [proxyDraft, setProxyDraft] = useState<string>(() => getSavedProxyBase());

  const [showBedGraph, setShowBedGraph] = useState(true);
  const [showPileup, setShowPileup] = useState(true);
  const [squished, setSquished] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [trackStates, setTrackStates] = useState<Record<string, SampleTrackState>>({});
  const [localBams, setLocalBams] = useState<LocalBamTrack[]>([]);
  const [localBamStates, setLocalBamStates] = useState<Record<string, SampleTrackState>>({});
  const [localBedGraphs, setLocalBedGraphs] = useState<LocalBedGraphTrack[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusedDmr) {
      setPickerStage(focusedDmr.stage);
    }
  }, [focusedDmr]);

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
  }, []);

  const viewStart = region ? region.start : 1;
  const viewEnd = region ? region.end : 10000;
  const viewSpan = Math.max(1, viewEnd - viewStart + 1);
  const withinLimit = Boolean(region && viewSpan <= MAX_AUTO_LOAD_SPAN);
  const plotW = Math.max(300, width - LEFT_PAD - RIGHT_PAD);
  const bpToX = useCallback(
    (bp: number) => LEFT_PAD + ((bp - viewStart) / Math.max(1, viewEnd - viewStart)) * plotW,
    [viewStart, viewEnd, plotW]
  );

  // Fetch remote BAM slices whenever region (<= 15kb), selectedSampleIds, or proxy changes
  useEffect(() => {
    if (!region || !withinLimit || selectedSampleIds.length === 0) return;

    let cancelled = false;
    const chr = region.chr;
    const start = region.start;
    const end = region.end;

    // Mark selected samples as loading
    setTrackStates((prev) => {
      const next = { ...prev };
      for (const id of selectedSampleIds) {
        next[id] = { status: 'loading', data: prev[id]?.data };
      }
      return next;
    });

    // Fetch with modest concurrency (up to 4 at once)
    const queue = [...selectedSampleIds];
    const runWorker = async () => {
      while (queue.length > 0 && !cancelled) {
        const sid = queue.shift()!;
        const meta = SAMPLE_BY_ID[sid];
        if (!meta) continue;
        try {
          const data = await fetchRemoteSampleAlignments(
            sid,
            meta.bamUrl,
            meta.baiUrl,
            chr,
            start,
            end,
            proxyBase
          );
          if (!cancelled) {
            setTrackStates((prev) => ({
              ...prev,
              [sid]: { status: 'loaded', data },
            }));
          }
        } catch (err) {
          if (!cancelled) {
            const msg = err instanceof Error ? err.message : String(err);
            setTrackStates((prev) => ({
              ...prev,
              [sid]: { status: 'error', error: msg },
            }));
          }
        }
      }
    };

    const workers = Array.from({ length: Math.min(4, selectedSampleIds.length) }, () => runWorker());
    Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [region?.chr, region?.start, region?.end, withinLimit, selectedSampleIds, proxyBase, reloadNonce]);

  // Fetch local BAM tracks whenever region (<= 15kb) or localBams change
  useEffect(() => {
    if (!region || !withinLimit || localBams.length === 0) return;
    let cancelled = false;

    for (const lb of localBams) {
      setLocalBamStates((prev) => ({
        ...prev,
        [lb.id]: { status: 'loading', data: prev[lb.id]?.data },
      }));
      fetchBamWindow(lb.bamFile, lb.name, region.chr, region.start, region.end)
        .then((data) => {
          if (!cancelled) {
            setLocalBamStates((prev) => ({ ...prev, [lb.id]: { status: 'loaded', data } }));
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setLocalBamStates((prev) => ({
              ...prev,
              [lb.id]: { status: 'error', error: err instanceof Error ? err.message : String(err) },
            }));
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [region?.chr, region?.start, region?.end, withinLimit, localBams, reloadNonce]);

  // Handle local file upload (.bam + .bai pair, or .bedgraph / .cov / .cov.gz)
  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    setUploading(true);
    try {
      const files = Array.from(fileList);
      const bams = files.filter((f) => f.name.toLowerCase().endsWith('.bam'));
      const bais = files.filter((f) => f.name.toLowerCase().endsWith('.bai'));
      const others = files.filter(
        (f) => !f.name.toLowerCase().endsWith('.bam') && !f.name.toLowerCase().endsWith('.bai')
      );

      for (const bam of bams) {
        const matchBai =
          bais.find((b) => b.name === `${bam.name}.bai`) ||
          bais.find((b) => b.name.replace(/\.bai$/i, '') === bam.name.replace(/\.bam$/i, ''));
        if (!matchBai) {
          setUploadError(
            `Please select both ${bam.name} and its index (${bam.name}.bai) together.`
          );
          continue;
        }
        const track = createLocalBamTrack(bam, matchBai);
        setLocalBams((prev) => [...prev, track]);
      }

      for (const f of others) {
        const lower = f.name.toLowerCase();
        if (
          lower.endsWith('.bedgraph') ||
          lower.endsWith('.bg') ||
          lower.endsWith('.cov') ||
          lower.endsWith('.cov.gz') ||
          lower.endsWith('.txt')
        ) {
          const parsed = await parseLocalBedGraphFile(f);
          if (parsed.totalPoints === 0) {
            setUploadError(`No valid bedGraph/cov intervals found in ${f.name}.`);
          } else {
            setLocalBedGraphs((prev) => [...prev, parsed]);
          }
        } else {
          setUploadError(
            `Unsupported file "${f.name}". Upload .bam + .bai pairs or .bedgraph / .cov / .cov.gz files.`
          );
        }
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to parse local file');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Compute Control vs Exposed group mean methylation inside the focused DMR (or full window)
  const groupSummary = useMemo(() => {
    if (!region || !withinLimit) return null;
    const targetStart =
      focusedDmr && focusedDmr.chr === region.chr ? focusedDmr.start : region.start;
    const targetEnd = focusedDmr && focusedDmr.chr === region.chr ? focusedDmr.end : region.end;

    let ctlMeth = 0;
    let ctlTotal = 0;
    let ctlN = 0;
    let expMeth = 0;
    let expTotal = 0;
    let expN = 0;

    for (const sid of selectedSampleIds) {
      const meta = SAMPLE_BY_ID[sid];
      const st = trackStates[sid];
      if (!meta || st?.status !== 'loaded' || !st.data) continue;
      let sm = 0;
      let stot = 0;
      for (const c of st.data.cpgSummary) {
        if (c.pos >= targetStart && c.pos <= targetEnd) {
          sm += c.meth;
          stot += c.depth;
        }
      }
      if (stot > 0) {
        if (meta.treatment === 'Control') {
          ctlMeth += sm;
          ctlTotal += stot;
          ctlN++;
        } else {
          expMeth += sm;
          expTotal += stot;
          expN++;
        }
      }
    }

    if (ctlN === 0 && expN === 0) return null;
    const ctlPct = ctlTotal > 0 ? (100 * ctlMeth) / ctlTotal : null;
    const expPct = expTotal > 0 ? (100 * expMeth) / expTotal : null;
    return {
      scopeLabel:
        focusedDmr && focusedDmr.chr === region.chr
          ? `Inside ${focusedDmr.stage} DMR (${formatBp(targetStart)}–${formatBp(targetEnd)})`
          : `Across window (${formatSpan(viewSpan)})`,
      ctlPct,
      expPct,
      ctlN,
      expN,
      delta: ctlPct !== null && expPct !== null ? expPct - ctlPct : null,
    };
  }, [region, withinLimit, focusedDmr, selectedSampleIds, trackStates, viewSpan]);

  const toggleSample = (id: string) => {
    if (selectedSampleIds.includes(id)) {
      onChangeSelectedSamples(selectedSampleIds.filter((x) => x !== id));
    } else {
      onChangeSelectedSamples([...selectedSampleIds, id]);
    }
  };

  const samplesForPickerStage = useMemo(() => {
    const list = SAMPLE_CATALOG.filter((s) => s.stage === pickerStage);
    return {
      control: list.filter((s) => s.treatment === 'Control'),
      exposed: list.filter((s) => s.treatment === 'Exposed'),
    };
  }, [pickerStage]);

  const dmrsInView = region?.dmrs || [];
  const ticks = useMemo(
    () => computeTicks(viewStart, viewEnd, Math.max(4, Math.floor(plotW / 130))),
    [viewStart, viewEnd, plotW]
  );

  // Order selected samples: Control first, then Exposed, grouped cleanly
  const orderedSamples: SampleAlignmentMeta[] = useMemo(() => {
    return selectedSampleIds
      .map((id) => SAMPLE_BY_ID[id])
      .filter((x): x is SampleAlignmentMeta => Boolean(x))
      .sort((a, b) => {
        if (a.stage !== b.stage) return ALL_STAGES.indexOf(a.stage) - ALL_STAGES.indexOf(b.stage);
        if (a.treatment !== b.treatment) return a.treatment === 'Control' ? -1 : 1;
        return a.id.localeCompare(b.id);
      });
  }, [selectedSampleIds]);

  const handleZoomToDmr = (dmr: MethFeature) => {
    onFocusDmr(dmr);
    const pad = Math.max(400, Math.round(dmr.width * 0.6));
    onNavigateRegion(dmr.chr, Math.max(1, dmr.start - pad), dmr.end + pad);
  };

  const handleZoomToCenter2kb = () => {
    if (!region) return;
    const mid = Math.round((region.start + region.end) / 2);
    onNavigateRegion(region.chr, Math.max(1, mid - 1000), Math.min(region.chr_length, mid + 1000));
  };

  const renderSampleTrack = (
    key: string,
    title: string,
    badgeStage: Stage | 'Local',
    treatment: 'Control' | 'Exposed' | 'Local',
    state: SampleTrackState | undefined,
    meta: SampleAlignmentMeta | null,
    onRemove: () => void
  ) => {
    const data = state?.data;
    const rowH = squished ? 5 : 9;
    const rowGap = squished ? 1.5 : 2;
    const packed =
      data && showPileup
        ? packReadRows(data.reads, viewStart, viewEnd, plotW, squished ? 140 : 80)
        : { rows: [], numRows: 1 };
    const pileupSvgH = Math.max(36, packed.numRows * (rowH + rowGap) + 12);
    const bedGraphH = 54;

    const dmrHighlightX1 =
      focusedDmr && region && focusedDmr.chr === region.chr
        ? Math.max(LEFT_PAD, bpToX(focusedDmr.start))
        : null;
    const dmrHighlightX2 =
      focusedDmr && region && focusedDmr.chr === region.chr
        ? Math.min(width - RIGHT_PAD, bpToX(focusedDmr.end))
        : null;

    return (
      <div
        key={key}
        className="border border-slate-200/90 rounded-lg overflow-hidden bg-white shadow-2xs"
      >
        {/* Track Header */}
        <div className="px-3 py-1.5 bg-slate-50/90 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${
                treatment === 'Control'
                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                  : treatment === 'Exposed'
                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {treatment}
            </span>
            {badgeStage !== 'Local' && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${STAGE_BG[badgeStage]}`}
              >
                {badgeStage}
              </span>
            )}
            <span className="font-mono font-semibold text-slate-900 truncate">{title}</span>
            {state?.status === 'loading' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-sky-700">
                <Loader2 className="w-3 h-3 animate-spin" /> streaming BAM…
              </span>
            )}
            {data && state?.status === 'loaded' && (
              <span className="text-[11px] text-slate-500 font-mono">
                {data.totalReadsInWindow.toLocaleString()} reads
                {data.truncated ? ` (showing ${data.reads.length})` : ''} · max {data.maxDepth}×
                {data.meanMethPct !== null ? (
                  <span className="ml-1.5 font-semibold text-slate-700">
                    · {data.meanMethPct.toFixed(1)}% CpG meth ({data.cpgSummary.length} CpGs)
                  </span>
                ) : null}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {meta && (
              <>
                <a
                  href={meta.bamUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Direct BAM URL on gannet"
                  className="text-[10px] font-mono text-slate-500 hover:text-sky-700 px-1.5 py-0.5 rounded hover:bg-sky-50 inline-flex items-center gap-0.5"
                >
                  BAM <ExternalLink className="w-2.5 h-2.5" />
                </a>
                {meta.bedgraph10xUrl && (
                  <a
                    href={meta.bedgraph10xUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="Direct 10x bedGraph URL on gannet"
                    className="text-[10px] font-mono text-slate-500 hover:text-sky-700 px-1.5 py-0.5 rounded hover:bg-sky-50 inline-flex items-center gap-0.5"
                  >
                    bedGraph <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                <a
                  href={meta.covUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Direct Bismark .cov.gz URL on gannet"
                  className="text-[10px] font-mono text-slate-500 hover:text-sky-700 px-1.5 py-0.5 rounded hover:bg-sky-50 inline-flex items-center gap-0.5"
                >
                  cov.gz <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onRemove}
              title="Remove sample track"
              className="p-0.5 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Error banner */}
        {state?.status === 'error' && (
          <div className="px-3 py-2 bg-rose-50/80 text-rose-800 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <div className="min-w-0">
              <div className="font-semibold">Could not stream BAM slice</div>
              <div className="text-[11px] text-rose-700/90 break-all">{state.error}</div>
              <div className="text-[11px] text-slate-600 mt-1">
                Tip: Live remote streaming from <code className="font-mono">gannet.fish.washington.edu</code>{' '}
                requires the built-in dev/Flask proxy (<code className="font-mono">/api/proxy?url=</code>) or a
                custom CORS proxy configured in Settings, or you can load local <code className="font-mono">.bam+.bai</code>{' '}
                / <code className="font-mono">.bedgraph</code> files directly.
              </div>
            </div>
          </div>
        )}

        {/* BedGraph + Coverage Sub-track */}
        {data && showBedGraph && (
          <div className="border-b border-slate-100">
            <svg width={width} height={bedGraphH} className="block select-none">
              {/* Background */}
              <rect x={LEFT_PAD} y={4} width={plotW} height={bedGraphH - 8} fill="#fafbfd" />
              {/* Y-axis labels */}
              <text x={LEFT_PAD - 8} y={13} textAnchor="end" fontSize="9" fill="#64748b" fontWeight={600}>
                100%
              </text>
              <text x={LEFT_PAD - 8} y={bedGraphH / 2 + 3} textAnchor="end" fontSize="8.5" fill="#94a3b8">
                CpG %
              </text>
              <text x={LEFT_PAD - 8} y={bedGraphH - 6} textAnchor="end" fontSize="9" fill="#64748b">
                0%
              </text>
              {/* 50% dashed guide */}
              <line
                x1={LEFT_PAD}
                x2={width - RIGHT_PAD}
                y1={bedGraphH / 2}
                y2={bedGraphH / 2}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />

              {/* DMR highlight band */}
              {dmrHighlightX1 !== null && dmrHighlightX2 !== null && dmrHighlightX2 > dmrHighlightX1 && (
                <rect
                  x={dmrHighlightX1}
                  y={4}
                  width={Math.max(2, dmrHighlightX2 - dmrHighlightX1)}
                  height={bedGraphH - 8}
                  fill="#f59e0b"
                  fillOpacity={0.13}
                />
              )}

              {/* Coverage silhouette */}
              {data.maxDepth > 0 &&
                data.coverageBins.map((b, idx) => {
                  if (b.depth === 0) return null;
                  const bx1 = Math.max(LEFT_PAD, bpToX(b.start));
                  const bx2 = Math.min(width - RIGHT_PAD, bpToX(b.end));
                  const h = ((bedGraphH - 10) * b.depth) / data.maxDepth;
                  return (
                    <rect
                      key={idx}
                      x={bx1}
                      y={bedGraphH - 5 - h}
                      width={Math.max(1, bx2 - bx1)}
                      height={h}
                      fill="#cbd5e1"
                      fillOpacity={0.35}
                    />
                  );
                })}

              {/* Per-CpG Methylation BedGraph bars */}
              {data.cpgSummary.map((cpg: CpGSiteSummary) => {
                const cx = bpToX(cpg.pos);
                if (cx < LEFT_PAD - 2 || cx > width - RIGHT_PAD + 2) return null;
                const barH = Math.max(2, ((bedGraphH - 10) * cpg.pct) / 100);
                const barW = Math.max(2.5, Math.min(6, plotW / Math.max(80, viewSpan / 25)));
                return (
                  <rect
                    key={cpg.pos}
                    x={cx - barW / 2}
                    y={bedGraphH - 5 - barH}
                    width={barW}
                    height={barH}
                    rx={1}
                    fill={methPctColor(cpg.pct)}
                    className="cursor-pointer"
                    onMouseEnter={(e) =>
                      setHoverInfo({
                        x: e.clientX,
                        y: e.clientY,
                        title: `${title} · CpG @ ${formatBp(cpg.pos)}`,
                        subtitle: `${region?.chr}`,
                        rows: [
                          { label: 'Methylation', value: `${cpg.pct.toFixed(1)}%` },
                          { label: 'Methylated reads (Z)', value: String(cpg.meth) },
                          { label: 'Unmethylated reads (z)', value: String(cpg.unmeth) },
                          { label: 'Total CpG depth', value: `${cpg.depth}×` },
                        ],
                      })
                    }
                    onMouseMove={(e) =>
                      setHoverInfo((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                    }
                    onMouseLeave={() => setHoverInfo(null)}
                  />
                );
              })}
            </svg>
          </div>
        )}

        {/* Individual Read Pileup Sub-track */}
        {data && showPileup && (
          <div className="max-h-64 overflow-y-auto bg-white">
            {data.reads.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">
                No aligned reads overlapping this region.
              </div>
            ) : (
              <svg width={width} height={pileupSvgH} className="block select-none">
                <text x={LEFT_PAD - 8} y={16} textAnchor="end" fontSize="9" fill="#64748b" fontWeight={600}>
                  Reads
                </text>
                <text x={LEFT_PAD - 8} y={27} textAnchor="end" fontSize="8.5" fill="#94a3b8">
                  ({packed.numRows} rows)
                </text>

                {/* DMR highlight band */}
                {dmrHighlightX1 !== null && dmrHighlightX2 !== null && dmrHighlightX2 > dmrHighlightX1 && (
                  <rect
                    x={dmrHighlightX1}
                    y={0}
                    width={Math.max(2, dmrHighlightX2 - dmrHighlightX1)}
                    height={pileupSvgH}
                    fill="#f59e0b"
                    fillOpacity={0.11}
                  />
                )}

                {/* Packed reads */}
                {packed.rows.map(({ read, row }) => {
                  const rx1 = Math.max(LEFT_PAD, bpToX(read.start));
                  const rx2 = Math.min(width - RIGHT_PAD, bpToX(read.end));
                  if (rx2 < LEFT_PAD || rx1 > width - RIGHT_PAD) return null;
                  const ry = 6 + row * (rowH + rowGap);
                  const rw = Math.max(2, rx2 - rx1);
                  const baseFill = read.strand === 1 ? '#cbd5e1' : '#e2e8f0';
                  const strokeCol = read.strand === 1 ? '#94a3b8' : '#cbd5e1';

                  return (
                    <g
                      key={read.id}
                      className="cursor-pointer"
                      onMouseEnter={(e) =>
                        setHoverInfo({
                          x: e.clientX,
                          y: e.clientY,
                          title: read.name,
                          subtitle: `${title} · ${region?.chr}:${formatBp(read.start)}–${formatBp(read.end)}`,
                          rows: [
                            { label: 'Length / CIGAR', value: `${read.end - read.start + 1} bp (${read.cigar})` },
                            {
                              label: 'Strand / Pair',
                              value: `${read.strand === 1 ? '+' : '−'}${
                                read.isPaired ? (read.isRead1 ? ' · R1' : read.isRead2 ? ' · R2' : ' · Paired') : ''
                              }`,
                            },
                            { label: 'MAPQ', value: String(read.mq) },
                            {
                              label: 'Bismark tags',
                              value: read.xr || read.xg ? `XR:${read.xr || '-'} / XG:${read.xg || '-'}` : '—',
                            },
                            {
                              label: 'CpGs on read',
                              value: `${read.methCount} methylated (Z) · ${read.unmethCount} unmethylated (z)`,
                            },
                          ],
                        })
                      }
                      onMouseMove={(e) =>
                        setHoverInfo((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                      }
                      onMouseLeave={() => setHoverInfo(null)}
                    >
                      <rect
                        x={rx1}
                        y={ry}
                        width={rw}
                        height={rowH}
                        rx={1.2}
                        fill={baseFill}
                        stroke={strokeCol}
                        strokeWidth={0.5}
                      />
                      {/* Individual CpG methylation ticks on the read */}
                      {read.cpgCalls.map((c, idx) => {
                        const cx = bpToX(c.pos);
                        if (cx < rx1 - 1 || cx > rx2 + 1) return null;
                        const tickW = Math.max(2, Math.min(4, plotW / Math.max(120, viewSpan)));
                        return (
                          <rect
                            key={idx}
                            x={cx - tickW / 2}
                            y={ry}
                            width={tickW}
                            height={rowH}
                            fill={c.meth ? '#dc2626' : '#2563eb'}
                          />
                        );
                      })}
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderLocalBedGraphTrack = (track: LocalBedGraphTrack) => {
    if (!region) return null;
    const pts = sliceBedGraphWindow(track, region.chr, viewStart, viewEnd);
    const h = 62;
    const dmrHighlightX1 =
      focusedDmr && focusedDmr.chr === region.chr ? Math.max(LEFT_PAD, bpToX(focusedDmr.start)) : null;
    const dmrHighlightX2 =
      focusedDmr && focusedDmr.chr === region.chr
        ? Math.min(width - RIGHT_PAD, bpToX(focusedDmr.end))
        : null;

    return (
      <div
        key={track.id}
        className="border border-emerald-200/90 rounded-lg overflow-hidden bg-white shadow-2xs"
      >
        <div className="px-3 py-1.5 bg-emerald-50/70 border-b border-emerald-200/80 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
              {track.format === 'bismark_cov' ? 'Bismark cov' : 'bedGraph'}
            </span>
            <span className="font-mono font-semibold text-slate-900">{track.name}</span>
            <span className="text-[11px] text-slate-500 font-mono">
              {pts.length.toLocaleString()} sites in view
            </span>
          </div>
          <button
            type="button"
            onClick={() => setLocalBedGraphs((prev) => prev.filter((x) => x.id !== track.id))}
            className="p-0.5 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <svg width={width} height={h} className="block select-none">
          <rect x={LEFT_PAD} y={4} width={plotW} height={h - 8} fill="#fafbfd" />
          <text x={LEFT_PAD - 8} y={14} textAnchor="end" fontSize="9" fill="#64748b">
            100%
          </text>
          <text x={LEFT_PAD - 8} y={h / 2 + 3} textAnchor="end" fontSize="8.5" fill="#94a3b8">
            Meth %
          </text>
          <text x={LEFT_PAD - 8} y={h - 6} textAnchor="end" fontSize="9" fill="#64748b">
            0%
          </text>
          <line
            x1={LEFT_PAD}
            x2={width - RIGHT_PAD}
            y1={h / 2}
            y2={h / 2}
            stroke="#e2e8f0"
            strokeDasharray="3 3"
          />

          {dmrHighlightX1 !== null && dmrHighlightX2 !== null && dmrHighlightX2 > dmrHighlightX1 && (
            <rect
              x={dmrHighlightX1}
              y={4}
              width={Math.max(2, dmrHighlightX2 - dmrHighlightX1)}
              height={h - 8}
              fill="#f59e0b"
              fillOpacity={0.14}
            />
          )}

          {pts.map((pt: BedGraphPoint, idx: number) => {
            const x1 = Math.max(LEFT_PAD, bpToX(pt.start));
            const x2 = Math.min(width - RIGHT_PAD, bpToX(pt.end));
            const bw = Math.max(2.5, x2 - x1);
            const barH = Math.max(2, ((h - 10) * Math.min(100, Math.max(0, pt.value))) / 100);
            return (
              <rect
                key={idx}
                x={x1}
                y={h - 5 - barH}
                width={bw}
                height={barH}
                rx={1}
                fill={methPctColor(pt.value)}
                className="cursor-pointer"
                onMouseEnter={(e) =>
                  setHoverInfo({
                    x: e.clientX,
                    y: e.clientY,
                    title: `${track.name} · ${formatBp(pt.start)}`,
                    subtitle: region.chr,
                    rows: [
                      { label: 'Methylation', value: `${pt.value.toFixed(1)}%` },
                      ...(pt.meth !== undefined && pt.unmeth !== undefined
                        ? [
                            { label: 'Methylated / Unmethylated', value: `${pt.meth} / ${pt.unmeth}` },
                            { label: 'Depth', value: `${pt.meth + pt.unmeth}×` },
                          ]
                        : []),
                    ],
                  })
                }
                onMouseMove={(e) =>
                  setHoverInfo((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                }
                onMouseLeave={() => setHoverInfo(null)}
              />
            );
          })}
        </svg>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className="bg-white rounded-xl shadow-sm border border-slate-200/90 overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-sky-50/40 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-sky-100 border border-sky-200 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-sky-700" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
              Individual Bismark Alignments &amp; CpG BedGraph Inspector
              <span className="text-[10px] font-mono font-semibold bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded">
                {selectedSampleIds.length + localBams.length} BAM · {localBedGraphs.length} bedGraph
              </span>
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              Live HTTP Range streaming of sorted Bismark BAMs from gannet · Red = Methylated CpG (Z), Blue = Unmethylated CpG (z)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Quick Viewport Controls */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => onPan(-0.25)}
              title="Pan left"
              className="p-1.5 text-slate-600 hover:bg-slate-100 border-r border-slate-200"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onZoom(0.5)}
              title="Zoom in 2x"
              className="p-1.5 text-slate-600 hover:bg-slate-100 border-r border-slate-200"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onZoom(2)}
              title="Zoom out 2x"
              className="p-1.5 text-slate-600 hover:bg-slate-100 border-r border-slate-200"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onPan(0.25)}
              title="Pan right"
              className="p-1.5 text-slate-600 hover:bg-slate-100"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
              pickerOpen
                ? 'bg-sky-700 text-white border-sky-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            Samples ({selectedSampleIds.length}/58)
            {pickerOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            title="Load local .bam + .bai pair or .bedgraph / .cov / .cov.gz file"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            {uploading ? 'Loading…' : 'Load Local File'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".bam,.bai,.bedgraph,.bg,.cov,.cov.gz,.gz,.txt"
            className="hidden"
            onChange={(e) => handleFilesSelected(e.target.files)}
          />

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload alignment slices"
            className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title="Display & proxy settings"
            className={`p-1.5 rounded-lg border transition-colors ${
              settingsOpen
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Display & Proxy Settings Drawer */}
      {settingsOpen && (
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
              <input
                type="checkbox"
                checked={showBedGraph}
                onChange={(e) => setShowBedGraph(e.target.checked)}
                className="rounded accent-sky-600"
              />
              CpG BedGraph &amp; Coverage
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
              <input
                type="checkbox"
                checked={showPileup}
                onChange={(e) => setShowPileup(e.target.checked)}
                className="rounded accent-sky-600"
              />
              Individual Read Pileup
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
              <input
                type="checkbox"
                checked={squished}
                onChange={(e) => setSquished(e.target.checked)}
                className="rounded accent-sky-600"
              />
              Squished Read Rows
            </label>
          </div>

          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              saveProxyBase(proxyDraft);
              setProxyBase(proxyDraft.trim());
            }}
          >
            <span className="text-[11px] font-semibold text-slate-600">CORS Range Proxy:</span>
            <input
              type="text"
              value={proxyDraft}
              onChange={(e) => setProxyDraft(e.target.value)}
              placeholder="https://ceasmallr-gannet-proxy.roberts-sbr.workers.dev/?url="
              className="w-56 px-2 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-[11px] font-semibold bg-sky-700 text-white rounded-md hover:bg-sky-800"
            >
              Apply
            </button>
          </form>
        </div>
      )}

      {/* Sample Picker Drawer (All 58 ceasmallr samples) */}
      {pickerOpen && (
        <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg">
              {ALL_STAGES.map((st) => {
                const countInStage = SAMPLE_CATALOG.filter(
                  (s) => s.stage === st && selectedSampleIds.includes(s.id)
                ).length;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPickerStage(st)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 ${
                      pickerStage === st
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: STAGE_COLORS[st] }}
                    />
                    {st}
                    {countInStage > 0 && (
                      <span className="text-[10px] font-mono bg-sky-100 text-sky-800 px-1 rounded">
                        {countInStage}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeSelectedSamples(defaultSamplesForStage(pickerStage))}
                className="px-2 py-1 rounded-md bg-sky-100 text-sky-800 font-semibold hover:bg-sky-200"
              >
                2 Ctl + 2 Exp ({pickerStage})
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeSelectedSamples(
                    SAMPLE_CATALOG.filter((s) => s.stage === pickerStage).map((s) => s.id)
                  )
                }
                className="px-2 py-1 rounded-md bg-white border border-slate-200 text-slate-700 font-medium hover:bg-slate-100"
              >
                All {pickerStage} ({samplesForPickerStage.control.length + samplesForPickerStage.exposed.length})
              </button>
              <button
                type="button"
                onClick={() => onChangeSelectedSamples([])}
                className="px-2 py-1 rounded-md bg-white border border-slate-200 text-rose-700 font-medium hover:bg-rose-50"
              >
                Clear All
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Control column */}
            <div className="bg-white rounded-lg border border-sky-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-800 mb-1.5">
                Control ({samplesForPickerStage.control.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {samplesForPickerStage.control.map((s) => {
                  const active = selectedSampleIds.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggleSample(s.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono border transition-all ${
                        active
                          ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-sky-300'
                      }`}
                    >
                      {s.label}
                      {s.coverageX ? ` · ${s.coverageX.toFixed(0)}×` : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Exposed column */}
            <div className="bg-white rounded-lg border border-rose-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-rose-800 mb-1.5">
                Exposed ({samplesForPickerStage.exposed.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {samplesForPickerStage.exposed.map((s) => {
                  const active = selectedSampleIds.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggleSample(s.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono border transition-all ${
                        active
                          ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-rose-300'
                      }`}
                    >
                      {s.label}
                      {s.coverageX ? ` · ${s.coverageX.toFixed(0)}×` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Upload error */}
      {uploadError && (
        <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-xs text-rose-800 flex items-center justify-between">
          <span>{uploadError}</span>
          <button type="button" onClick={() => setUploadError(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Always-visible Stage Quick-Switch Bar */}
      <div className="px-4 py-2 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mr-1">
            Stage Tracks:
          </span>
          {ALL_STAGES.map((st) => {
            const selectedInStage = selectedSampleIds.filter(
              (id) => SAMPLE_BY_ID[id]?.stage === st
            ).length;
            const totalInStage = SAMPLE_CATALOG.filter((s) => s.stage === st).length;
            const isOnlyThisStage =
              selectedInStage > 0 && selectedInStage === selectedSampleIds.length;
            return (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setPickerStage(st);
                  onChangeSelectedSamples(defaultSamplesForStage(st));
                }}
                title={`Load 2 Control + 2 Exposed ${st} BAMs (${totalInStage} available)`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                  isOnlyThisStage
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : selectedInStage > 0
                    ? 'bg-sky-50 text-sky-900 border-sky-300'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: STAGE_COLORS[st] }}
                />
                {st}
                <span className="font-mono text-[10px] opacity-75">
                  ({selectedInStage}/{totalInStage})
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onChangeSelectedSamples(defaultSamplesAllStages())}
            title="Load 1 Control + 1 Exposed sample from every stage (Zygote, Larvae, Egg, Sperm)"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100 transition-colors"
          >
            All 4 Stages (8 BAMs)
          </button>
        </div>

        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          className="text-[11px] font-semibold text-sky-700 hover:text-sky-900 hover:underline"
        >
          {pickerOpen ? 'Hide individual sample picker' : 'Pick individual samples…'}
        </button>
      </div>

      {/* DMR Quick-Picker & Group Methylation Summary Strip */}
      <div className="px-4 py-2 bg-slate-50/50 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider inline-flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-amber-600" />
            DMRs in view ({dmrsInView.length}):
          </span>
          {dmrsInView.length === 0 ? (
            <span className="text-[11px] text-slate-400">None in current window</span>
          ) : (
            dmrsInView.slice(0, 8).map((d) => {
              const isFocused = focusedDmr?.id === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => handleZoomToDmr(d)}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono border transition-all ${
                    isFocused
                      ? 'bg-amber-100 border-amber-400 text-amber-950 font-bold shadow-2xs'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-amber-300 hover:bg-amber-50'
                  }`}
                >
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full mr-1"
                    style={{ backgroundColor: STAGE_COLORS[d.stage] }}
                  />
                  {d.stage} {d.diff >= 0 ? `+${d.diff.toFixed(2)}` : d.diff.toFixed(2)} ({d.width} bp)
                </button>
              );
            })
          )}
        </div>

        {groupSummary && (
          <div className="flex items-center gap-2 text-[11px] font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1">
            <span className="text-slate-500">{groupSummary.scopeLabel}:</span>
            {groupSummary.ctlPct !== null && (
              <span className="text-sky-700 font-semibold">
                Ctl {groupSummary.ctlPct.toFixed(1)}% (n={groupSummary.ctlN})
              </span>
            )}
            {groupSummary.expPct !== null && (
              <span className="text-rose-700 font-semibold">
                Exp {groupSummary.expPct.toFixed(1)}% (n={groupSummary.expN})
              </span>
            )}
            {groupSummary.delta !== null && (
              <span
                className={`font-bold px-1.5 py-0.5 rounded ${
                  groupSummary.delta >= 0
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-sky-50 text-sky-700'
                }`}
              >
                Δ {groupSummary.delta >= 0 ? '+' : ''}
                {groupSummary.delta.toFixed(1)}%
              </span>
            )}
          </div>
        )}
      </div>

      {/* Main Alignment Body */}
      <div className="p-3 space-y-2.5">
        {!region ? (
          <div className="py-8 text-center text-xs text-slate-400">Loading genomic region…</div>
        ) : !withinLimit ? (
          <div className="py-8 px-4 text-center bg-amber-50/50 border border-amber-200/80 rounded-xl space-y-3">
            <div className="text-sm font-semibold text-amber-950">
              Window is {formatSpan(viewSpan)} wide — zoom to ≤ {formatSpan(MAX_AUTO_LOAD_SPAN)} to stream individual BAM reads
            </div>
            <p className="text-xs text-slate-600 max-w-xl mx-auto">
              Click any DMR chip above (or click any DMR bar in the genome tracks) to automatically zoom directly to that DMR with ±500 bp context and load Control vs. Exposed read alignments.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {dmrsInView.slice(0, 4).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => handleZoomToDmr(d)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white shadow-2xs transition-colors"
                >
                  Inspect {d.stage} DMR ({formatBp(d.start)}–{formatBp(d.end)})
                </button>
              ))}
              <button
                type="button"
                onClick={handleZoomToCenter2kb}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                Zoom to Center 2 kb
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Shared Coordinate Ruler + Legend */}
            <div className="border border-slate-200/80 rounded-lg bg-slate-50/70 overflow-hidden">
              <svg width={width} height={28} className="block select-none">
                <text x={LEFT_PAD - 8} y={18} textAnchor="end" fontSize="9.5" fontWeight={700} fill="#475569">
                  {region.chr}
                </text>
                <line x1={LEFT_PAD} x2={width - RIGHT_PAD} y1={22} y2={22} stroke="#cbd5e1" />
                {ticks.map((t) => {
                  const tx = bpToX(t);
                  if (tx < LEFT_PAD + 15 || tx > width - RIGHT_PAD - 15) return null;
                  return (
                    <g key={t}>
                      <line x1={tx} x2={tx} y1={17} y2={24} stroke="#64748b" />
                      <text x={tx} y={13} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fill="#475569">
                        {formatBp(t)}
                      </text>
                    </g>
                  );
                })}
                {focusedDmr && focusedDmr.chr === region.chr && (
                  <rect
                    x={Math.max(LEFT_PAD, bpToX(focusedDmr.start))}
                    y={22}
                    width={Math.max(
                      3,
                      Math.min(width - RIGHT_PAD, bpToX(focusedDmr.end)) -
                        Math.max(LEFT_PAD, bpToX(focusedDmr.start))
                    )}
                    height={5}
                    fill="#f59e0b"
                  />
                )}
              </svg>
            </div>

            {/* Empty sample selection prompt */}
            {orderedSamples.length === 0 && localBams.length === 0 && localBedGraphs.length === 0 && (
              <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-lg space-y-2">
                <div>No alignment tracks selected.</div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onChangeSelectedSamples(defaultSamplesForStage(focusedDmr?.stage || 'Zygote'))}
                    className="px-3 py-1.5 rounded-lg bg-sky-700 text-white font-semibold hover:bg-sky-800"
                  >
                    Load 2 Control + 2 Exposed ({focusedDmr?.stage || 'Zygote'})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" /> Choose Samples
                  </button>
                </div>
              </div>
            )}

            {/* Remote BAM tracks */}
            {orderedSamples.map((meta) =>
              renderSampleTrack(
                meta.id,
                meta.label,
                meta.stage,
                meta.treatment,
                trackStates[meta.id],
                meta,
                () => toggleSample(meta.id)
              )
            )}

            {/* Local BAM tracks */}
            {localBams.map((lb) =>
              renderSampleTrack(
                lb.id,
                lb.name,
                'Local',
                'Local',
                localBamStates[lb.id],
                null,
                () => setLocalBams((prev) => prev.filter((x) => x.id !== lb.id))
              )
            )}

            {/* Local bedGraph / Bismark cov tracks */}
            {localBedGraphs.map((bg) => renderLocalBedGraphTrack(bg))}

            {/* Legend footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#dc2626] inline-block" /> Methylated CpG (Z)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#2563eb] inline-block" /> Unmethylated CpG (z)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-400/50 border border-amber-500 inline-block" /> Focused DMR
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" /> Aligned read (+ / − strand)
                </span>
              </div>
              <span className="font-mono text-[10px]">
                Window: {region.chr}:{formatBp(viewStart)}–{formatBp(viewEnd)} ({formatSpan(viewSpan)})
              </span>
            </div>
          </>
        )}
      </div>

      {/* Floating Tooltip */}
      {hoverInfo && (
        <div
          className="fixed z-50 pointer-events-none bg-slate-900/95 text-white rounded-lg shadow-xl px-3 py-2 text-xs max-w-xs border border-slate-700"
          style={{
            left: Math.min(window.innerWidth - 280, hoverInfo.x + 14),
            top: Math.max(12, hoverInfo.y - 10),
          }}
        >
          <div className="font-mono font-bold text-sky-300 truncate">{hoverInfo.title}</div>
          {hoverInfo.subtitle && (
            <div className="text-[10px] text-slate-300 font-mono mb-1">{hoverInfo.subtitle}</div>
          )}
          <div className="space-y-0.5">
            {hoverInfo.rows.map((r, i) => (
              <div key={i} className="flex items-center justify-between gap-3 text-[11px]">
                <span className="text-slate-400">{r.label}:</span>
                <span className="font-mono font-medium text-white text-right">{r.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
