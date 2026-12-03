import React, { useEffect, useState } from 'react';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Share2,
  SlidersHorizontal,
  Check,
  Copy,
  Compass,
  Layers,
  Activity,
} from 'lucide-react';
import {
  ALL_STAGES,
  STAGE_COLORS,
  type Chromosome,
  type GeneSearchHit,
  type Stage,
} from '../types';
import { searchGenes } from '../api';

interface SidebarProps {
  chromosomes: Chromosome[];
  selectedGeneId: string | null;
  selectedGeneLabel: string;
  flankKb: number;
  activeStages: Stage[];
  showSharedTrack: boolean;
  showAlignments: boolean;
  showSmoothTrend: boolean;
  smoothBandwidth: number;
  onSelectGene: (geneId: string) => void;
  onChangeFlank: (kb: number) => void;
  onJumpInput: (text: string) => void;
  onZoom: (factor: number) => void;
  onPan: (fraction: number) => void;
  onToggleStage: (stage: Stage) => void;
  onToggleSharedTrack: (v: boolean) => void;
  onToggleAlignments: (v: boolean) => void;
  onToggleSmoothTrend: (v: boolean) => void;
  onChangeBandwidth: (v: number) => void;
  shareUrl: string;
  jumpError: string | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  selectedGeneId,
  selectedGeneLabel,
  flankKb,
  activeStages,
  showSharedTrack,
  showAlignments,
  showSmoothTrend,
  smoothBandwidth,
  onSelectGene,
  onChangeFlank,
  onJumpInput,
  onZoom,
  onPan,
  onToggleStage,
  onToggleSharedTrack,
  onToggleAlignments,
  onToggleSmoothTrend,
  onChangeBandwidth,
  shareUrl,
  jumpError,
}) => {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<GeneSearchHit[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [regionInput, setRegionInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(true);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      searchGenes(query, 20)
        .then((res) => {
          if (active) setHits(res);
        })
        .catch(() => {});
    }, 150);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);

  const handleCopyShare = () => {
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <aside className="w-full lg:w-80 shrink-0 bg-white border-r border-slate-200 flex flex-col">
      <div className="p-4 space-y-5 overflow-y-auto flex-1">
        {/* Gene Search */}
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Gene Search
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={query}
              onFocus={() => setDropdownOpen(true)}
              onBlur={() => setTimeout(() => setDropdownOpen(false), 180)}
              onChange={(e) => {
                setQuery(e.target.value);
                setDropdownOpen(true);
              }}
              placeholder="LOC ID, protein, or symbol (e.g. rnf213a)"
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 focus:bg-white transition-all"
            />
            {dropdownOpen && hits.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-40 max-h-72 overflow-y-auto divide-y divide-slate-100">
                {hits.map((h) => (
                  <button
                    key={h.gene_id}
                    type="button"
                    onMouseDown={() => {
                      onSelectGene(h.gene_id);
                      setQuery('');
                      setDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 hover:bg-sky-50 transition-colors ${
                      h.gene_id === selectedGeneId ? 'bg-amber-50/70' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {h.gene_id}
                        {h.gene_symbol && (
                          <span className="ml-1.5 font-sans font-medium text-sky-700">
                            [{h.gene_symbol}]
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                        {h.total_features} DM
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate mt-0.5">
                      {h.product || 'Uncharacterized locus'}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
          {selectedGeneLabel && (
            <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-amber-50/80 border border-amber-200/80 text-xs text-amber-950">
              <span className="font-semibold">Active:</span> {selectedGeneLabel}
            </div>
          )}
        </div>

        {/* Flank Slider */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Flank Around Gene
            </label>
            <span className="font-mono text-xs font-semibold text-sky-700 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-200">
              ±{flankKb} kb
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={50}
            step={1}
            value={flankKb}
            onChange={(e) => onChangeFlank(Number(e.target.value))}
            className="w-full accent-sky-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-0.5">
            <span>0 kb</span>
            <span>25 kb</span>
            <span>50 kb</span>
          </div>
        </div>

        {/* Jump to Region / Gene ID */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (regionInput.trim()) onJumpInput(regionInput.trim());
          }}
        >
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Go to Region or Gene ID
          </label>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={regionInput}
              onChange={(e) => setRegionInput(e.target.value)}
              placeholder="NC_035786.1:768,279-1,030,319"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 focus:bg-white"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors inline-flex items-center gap-1 shrink-0"
            >
              <Compass className="w-3.5 h-3.5" /> Go
            </button>
          </div>
          {jumpError && <p className="text-xs text-rose-600 mt-1">{jumpError}</p>}
        </form>

        {/* Viewport Navigation & Share */}
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Viewport Controls
          </label>
          <div className="grid grid-cols-5 gap-1.5">
            <button
              onClick={() => onPan(-0.3)}
              title="Pan left"
              className="flex items-center justify-center py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => onZoom(0.5)}
              title="Zoom in"
              className="flex items-center justify-center py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              onClick={() => onZoom(2)}
              title="Zoom out"
              className="flex items-center justify-center py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              onClick={() => onPan(0.3)}
              title="Pan right"
              className="flex items-center justify-center py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={handleCopyShare}
              title="Copy shareable link to this view"
              className={`flex items-center justify-center py-2 border rounded-lg transition-colors ${
                copied
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                  : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-700'
              }`}
            >
              {copied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
            </button>
          </div>
          {copied && (
            <p className="text-[11px] text-emerald-700 mt-1 flex items-center gap-1">
              <Copy className="w-3 h-3" /> Deep-link URL copied to clipboard
            </p>
          )}
        </div>

        {/* Track & Stage Options */}
        <div className="border-t border-slate-200 pt-4">
          <button
            type="button"
            onClick={() => setOptionsOpen((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-600 mb-3"
          >
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5" /> Track & Stage Options
            </span>
            <span className="text-slate-400">{optionsOpen ? '−' : '+'}</span>
          </button>

          {optionsOpen && (
            <div className="space-y-4">
              {/* Stage Checkboxes */}
              <div>
                <div className="text-xs font-medium text-slate-600 mb-2">Developmental Stages</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {ALL_STAGES.map((st) => {
                    const checked = activeStages.includes(st);
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => onToggleStage(st)}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all ${
                          checked
                            ? 'bg-white border-slate-300 text-slate-800 shadow-xs'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: checked ? STAGE_COLORS[st] : '#cbd5e1',
                          }}
                        />
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Extra Track Toggles */}
              <div className="space-y-2">
                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span className="inline-flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-sky-600" />
                    BAM &amp; bedGraph alignments
                  </span>
                  <input
                    type="checkbox"
                    checked={showAlignments}
                    onChange={(e) => onToggleAlignments(e.target.checked)}
                    className="rounded accent-sky-600 w-4 h-4"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-emerald-600" />
                    Shared parent–offspring track
                  </span>
                  <input
                    type="checkbox"
                    checked={showSharedTrack}
                    onChange={(e) => onToggleSharedTrack(e.target.checked)}
                    className="rounded accent-emerald-600 w-4 h-4"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span>Show DML smooth trend</span>
                  <input
                    type="checkbox"
                    checked={showSmoothTrend}
                    onChange={(e) => onToggleSmoothTrend(e.target.checked)}
                    className="rounded accent-sky-600 w-4 h-4"
                  />
                </label>
              </div>

              {showSmoothTrend && (
                <div>
                  <div className="flex justify-between text-xs text-slate-600 mb-1">
                    <span>Smoothing span</span>
                    <span className="font-mono text-sky-700">{smoothBandwidth.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={smoothBandwidth}
                    onChange={(e) => onChangeBandwidth(Number(e.target.value))}
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
