import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Dna, Table2, BarChart3, Info } from 'lucide-react';
import {
  ALL_STAGES,
  type GeneDetail,
  type MetaResponse,
  type MethFeature,
  type OverviewResponse,
  type RegionResponse,
  type Stage,
} from './types';
import { fetchGene, fetchMeta, fetchOverview, fetchRegion } from './api';
import { SAMPLE_BY_ID, defaultSamplesForStage } from './samples';
import { Sidebar } from './components/Sidebar';
import { GenomeTracks } from './components/GenomeTracks';
import { AlignmentViewer } from './components/AlignmentViewer';
import { GeneDetailsPanel } from './components/GeneDetailsPanel';
import { RegionTables } from './components/RegionTables';
import { GeneExplorer } from './components/GeneExplorer';
import { GenomeOverview } from './components/GenomeOverview';
import { AboutView } from './components/AboutView';

type ActiveTab = 'browser' | 'overview' | 'explorer' | 'about';

const DEFAULT_GENE = 'LOC111104061';
const DEFAULT_FLANK = 5;

function parseRegionString(raw: string): { chr: string; start: number; end: number } | null {
  const cleaned = raw.trim().replace(/,/g, '');
  const m = cleaned.match(/^([\w.]+):(\d+)[–\-:](\d+)$/);
  if (!m) return null;
  const start = parseInt(m[2], 10);
  const end = parseInt(m[3], 10);
  if (isNaN(start) || isNaN(end) || start < 1 || end < 1) return null;
  return { chr: m[1], start: Math.min(start, end), end: Math.max(start, end) };
}

export default function App() {
  const [tab, setTab] = useState<ActiveTab>('browser');
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);

  const [selectedGeneId, setSelectedGeneId] = useState<string | null>(DEFAULT_GENE);
  const [geneDetail, setGeneDetail] = useState<GeneDetail | null>(null);
  const [geneLoading, setGeneLoading] = useState(false);

  const [flankKb, setFlankKb] = useState<number>(DEFAULT_FLANK);
  const [viewport, setViewport] = useState<{ chr: string; start: number; end: number } | null>(null);
  const [region, setRegion] = useState<RegionResponse | null>(null);
  const [regionLoading, setRegionLoading] = useState(false);

  const [activeStages, setActiveStages] = useState<Stage[]>(ALL_STAGES);
  const [showSharedTrack, setShowSharedTrack] = useState(true);
  const [showAlignments, setShowAlignments] = useState(true);
  const [focusedDmr, setFocusedDmr] = useState<MethFeature | null>(null);
  const [selectedSampleIds, setSelectedSampleIds] = useState<string[]>(() =>
    defaultSamplesForStage('Zygote')
  );
  const [showSmoothTrend, setShowSmoothTrend] = useState(true);
  const [smoothBandwidth, setSmoothBandwidth] = useState(0.3);
  const [jumpError, setJumpError] = useState<string | null>(null);
  const [explorerGoslim, setExplorerGoslim] = useState('');

  // Load metadata & overview once
  useEffect(() => {
    fetchMeta().then(setMeta).catch(() => {});
    fetchOverview().then(setOverview).catch(() => {});
  }, []);

  // Load a gene and center viewport around it
  const loadGene = useCallback((gid: string, flank = flankKb) => {
    setJumpError(null);
    setSelectedGeneId(gid);
    setGeneLoading(true);
    fetchGene(gid)
      .then((g) => {
        setGeneDetail(g);
        const pad = flank * 1000;
        const start = Math.max(1, g.start - pad);
        const end = g.end + pad;
        setViewport({ chr: g.chr, start, end });
        const url = new URL(window.location.href);
        url.searchParams.delete('region');
        url.searchParams.set('gene', g.gene_id);
        url.searchParams.set('flank', String(flank));
        window.history.replaceState({}, '', url.toString());
      })
      .catch((err) => {
        setJumpError(err instanceof Error ? err.message : 'Gene not found');
      })
      .finally(() => setGeneLoading(false));
  }, [flankKb]);

  // Initial URL hydration (?gene=...&flank=... or ?region=chr:start-end)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const regionParam = params.get('region');
    const geneParam = params.get('gene');
    const flankParam = params.get('flank');
    const parsedFlank = flankParam !== null && !isNaN(Number(flankParam))
      ? Math.max(0, Math.min(50, Number(flankParam)))
      : DEFAULT_FLANK;
    setFlankKb(parsedFlank);

    if (regionParam) {
      const parsed = parseRegionString(regionParam);
      if (parsed) {
        setSelectedGeneId(null);
        setGeneDetail(null);
        setViewport(parsed);
        return;
      }
    }
    loadGene(geneParam || DEFAULT_GENE, parsedFlank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch region whenever viewport or activeStages changes
  useEffect(() => {
    if (!viewport) return;
    let active = true;
    setRegionLoading(true);
    fetchRegion(viewport.chr, viewport.start, viewport.end, activeStages)
      .then((res) => {
        if (active) setRegion(res);
      })
      .catch((err) => {
        if (active) setJumpError(err instanceof Error ? err.message : 'Failed to load region');
      })
      .finally(() => {
        if (active) setRegionLoading(false);
      });
    return () => {
      active = false;
    };
  }, [viewport, activeStages]);

  const handleNavigateRegion = useCallback((chr: string, start: number, end: number) => {
    setJumpError(null);
    const s = Math.max(1, Math.round(start));
    const e = Math.max(s + 50, Math.round(end));
    setViewport({ chr, start: s, end: e });
    const url = new URL(window.location.href);
    url.searchParams.delete('gene');
    url.searchParams.delete('flank');
    url.searchParams.set('region', `${chr}:${s}-${e}`);
    window.history.replaceState({}, '', url.toString());
  }, []);

  const handleInspectDmr = useCallback(
    (dmr: MethFeature) => {
      setFocusedDmr(dmr);
      setShowAlignments(true);
      setSelectedSampleIds((prev) => {
        const hasStage = prev.some((id) => SAMPLE_BY_ID[id]?.stage === dmr.stage);
        return hasStage ? prev : defaultSamplesForStage(dmr.stage);
      });
      const pad = Math.max(400, Math.round(dmr.width * 0.6));
      handleNavigateRegion(dmr.chr, Math.max(1, dmr.start - pad), dmr.end + pad);
    },
    [handleNavigateRegion]
  );

  const handleChangeFlank = (kb: number) => {
    setFlankKb(kb);
    if (geneDetail) {
      const pad = kb * 1000;
      const start = Math.max(1, geneDetail.start - pad);
      const end = geneDetail.end + pad;
      setViewport({ chr: geneDetail.chr, start, end });
      const url = new URL(window.location.href);
      url.searchParams.delete('region');
      url.searchParams.set('gene', geneDetail.gene_id);
      url.searchParams.set('flank', String(kb));
      window.history.replaceState({}, '', url.toString());
    }
  };

  const handleZoom = useCallback(
    (factor: number, centerBp?: number) => {
      if (!region) return;
      const span = region.end - region.start;
      const center = centerBp ?? (region.start + region.end) / 2;
      const newSpan = Math.max(500, Math.min(region.chr_length, Math.round(span * factor)));
      const ns = Math.max(1, Math.min(region.chr_length - newSpan, Math.round(center - newSpan / 2)));
      handleNavigateRegion(region.chr, ns, Math.min(region.chr_length, ns + newSpan));
    },
    [region, handleNavigateRegion]
  );

  const handlePan = useCallback(
    (fraction: number) => {
      if (!region) return;
      const span = region.end - region.start;
      const shift = Math.round(span * fraction);
      const ns = Math.max(1, Math.min(region.chr_length - span, region.start + shift));
      handleNavigateRegion(region.chr, ns, Math.min(region.chr_length, ns + span));
    },
    [region, handleNavigateRegion]
  );

  const handleJumpInput = (text: string) => {
    setJumpError(null);
    const parsed = parseRegionString(text);
    if (parsed) {
      setSelectedGeneId(null);
      handleNavigateRegion(parsed.chr, parsed.start, parsed.end);
      setTab('browser');
    } else {
      loadGene(text.trim(), flankKb);
      setTab('browser');
    }
  };

  const handleToggleStage = (st: Stage) => {
    setActiveStages((prev) => {
      if (prev.includes(st)) {
        if (prev.length === 1) return prev; // keep at least 1
        return prev.filter((s) => s !== st);
      }
      return [...prev, st];
    });
  };

  const selectedGeneLabel = useMemo(() => {
    if (!geneDetail) return '';
    return geneDetail.gene_symbol
      ? `${geneDetail.gene_id} — ${geneDetail.product} [${geneDetail.gene_symbol}]`
      : `${geneDetail.gene_id} — ${geneDetail.product}`;
  }, [geneDetail]);

  const shareUrl = useMemo(() => {
    const url = new URL(window.location.href);
    return url.toString();
  }, [viewport, selectedGeneId, flankKb]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-[#0f2942] text-white shadow-md border-b border-sky-950/60">
        <div className="px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0">
              <Dna className="w-4.5 h-4.5 text-sky-300" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
                <em>C. virginica</em> Methylation Browser
              </h1>
              <p className="text-[11px] text-sky-200/80 hidden sm:block truncate">
                ceasmallr · Parental Ocean Acidification WGBS Atlas
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1">
            {(
              [
                { id: 'browser', label: 'Browser', icon: Dna },
                { id: 'overview', label: 'Genome Overview', icon: BarChart3 },
                { id: 'explorer', label: 'Gene Explorer', icon: Table2 },
                { id: 'about', label: 'About', icon: Info },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  tab === id
                    ? 'bg-sky-500/25 text-white border border-sky-400/40 shadow-xs'
                    : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      {tab === 'browser' && (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          <Sidebar
            chromosomes={meta?.chromosomes || []}
            selectedGeneId={selectedGeneId}
            selectedGeneLabel={selectedGeneLabel}
            flankKb={flankKb}
            activeStages={activeStages}
            showSharedTrack={showSharedTrack}
            showAlignments={showAlignments}
            showSmoothTrend={showSmoothTrend}
            smoothBandwidth={smoothBandwidth}
            onSelectGene={(gid) => loadGene(gid, flankKb)}
            onChangeFlank={handleChangeFlank}
            onJumpInput={handleJumpInput}
            onZoom={handleZoom}
            onPan={handlePan}
            onToggleStage={handleToggleStage}
            onToggleSharedTrack={setShowSharedTrack}
            onToggleAlignments={setShowAlignments}
            onToggleSmoothTrend={setShowSmoothTrend}
            onChangeBandwidth={setSmoothBandwidth}
            shareUrl={shareUrl}
            jumpError={jumpError}
          />
          <main className="flex-1 min-w-0 p-4 space-y-4 overflow-x-hidden">
            <GenomeTracks
              region={region}
              loading={regionLoading}
              selectedGeneId={selectedGeneId}
              activeStages={activeStages}
              showSharedTrack={showSharedTrack}
              showSmoothTrend={showSmoothTrend}
              smoothBandwidth={smoothBandwidth}
              onSelectGene={(gid) => loadGene(gid, flankKb)}
              onSelectDmr={handleInspectDmr}
              onNavigateRegion={handleNavigateRegion}
              onZoom={handleZoom}
              onPan={handlePan}
            />
            {showAlignments && (
              <AlignmentViewer
                region={region}
                focusedDmr={focusedDmr}
                selectedSampleIds={selectedSampleIds}
                onChangeSelectedSamples={setSelectedSampleIds}
                onFocusDmr={handleInspectDmr}
                onNavigateRegion={handleNavigateRegion}
                onZoom={handleZoom}
                onPan={handlePan}
              />
            )}
            <GeneDetailsPanel
              gene={geneDetail}
              loading={geneLoading}
              onFilterByGoslim={(term) => {
                setExplorerGoslim(term);
                setTab('explorer');
              }}
            />
            <RegionTables
              region={region}
              activeStages={activeStages}
              onSelectGene={(gid) => loadGene(gid, flankKb)}
              onInspectDmr={handleInspectDmr}
            />
          </main>
        </div>
      )}

      {tab === 'overview' && (
        <main className="flex-1">
          <GenomeOverview
            overview={overview}
            onJumpRegion={(chr, start, end) => {
              setSelectedGeneId(null);
              handleNavigateRegion(chr, start, end);
              setTab('browser');
            }}
            onExploreGoslim={(term) => {
              setExplorerGoslim(term);
              setTab('explorer');
            }}
          />
        </main>
      )}

      {tab === 'explorer' && (
        <main className="flex-1">
          <GeneExplorer
            chromosomes={meta?.chromosomes || []}
            goslimTerms={overview?.goslim_terms || []}
            initialGoslim={explorerGoslim}
            onOpenGene={(gid) => {
              loadGene(gid, flankKb);
              setTab('browser');
            }}
          />
        </main>
      )}

      {tab === 'about' && (
        <main className="flex-1">
          <AboutView meta={meta} />
        </main>
      )}
    </div>
  );
}
