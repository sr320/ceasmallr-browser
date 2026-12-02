import React, { useMemo, useState } from 'react';
import { BarChart3, GitCompare, Layers, ArrowRight } from 'lucide-react';
import { ALL_STAGES, STAGE_COLORS, type OverviewResponse, type Stage } from '../types';
import { formatSpan } from '../api';

interface GenomeOverviewProps {
  overview: OverviewResponse | null;
  onJumpRegion: (chr: string, start: number, end: number) => void;
  onExploreGoslim: (term: string) => void;
}

export const GenomeOverview: React.FC<GenomeOverviewProps> = ({
  overview,
  onJumpRegion,
  onExploreGoslim,
}) => {
  const [selectedStage, setSelectedStage] = useState<Stage | 'ALL'>('ALL');
  const [metric, setMetric] = useState<'dmr' | 'dml'>('dmr');
  const [goslimSet, setGoslimSet] = useState('zygote_DMR');

  const mainChroms = useMemo(
    () => (overview ? overview.chromosomes.filter((c) => c.length > 1_000_000) : []),
    [overview]
  );

  // Aggregate 500kb bins per chromosome
  const binsByChr = useMemo(() => {
    if (!overview) return new Map<string, Array<{ bin_start: number; bin_end: number; hyper: number; hypo: number; total: number }>>();
    const map = new Map<string, Map<number, { bin_start: number; bin_end: number; hyper: number; hypo: number }>>();
    for (const b of overview.chr_bins) {
      if (selectedStage !== 'ALL' && b.stage !== selectedStage) continue;
      if (!map.has(b.chr)) map.set(b.chr, new Map());
      const cm = map.get(b.chr)!;
      const cur = cm.get(b.bin_start) || { bin_start: b.bin_start, bin_end: b.bin_end, hyper: 0, hypo: 0 };
      if (metric === 'dmr') {
        cur.hyper += b.dmr_hyper;
        cur.hypo += b.dmr_hypo;
      } else {
        cur.hyper += b.dml_hyper;
        cur.hypo += b.dml_hypo;
      }
      cm.set(b.bin_start, cur);
    }
    const out = new Map<string, Array<{ bin_start: number; bin_end: number; hyper: number; hypo: number; total: number }>>();
    for (const [chr, cm] of map.entries()) {
      const arr = Array.from(cm.values())
        .map((x) => ({ ...x, total: x.hyper + x.hypo }))
        .sort((a, b) => a.bin_start - b.bin_start);
      out.set(chr, arr);
    }
    return out;
  }, [overview, selectedStage, metric]);

  const maxBinVal = useMemo(() => {
    let m = 1;
    for (const arr of binsByChr.values()) {
      for (const b of arr) if (b.total > m) m = b.total;
    }
    return m;
  }, [binsByChr]);

  // Stage summary cards
  const stageTotals = useMemo(() => {
    if (!overview) return [];
    return ALL_STAGES.map((st) => {
      const rows = overview.stage_context.filter((r) => r.stage === st);
      const dmlRows = rows.filter((r) => r.type === 'DML');
      const dmrRows = rows.filter((r) => r.type === 'DMR');
      const dmlHyper = dmlRows.reduce((s, r) => s + r.hyper, 0);
      const dmlHypo = dmlRows.reduce((s, r) => s + r.hypo, 0);
      const dmrHyper = dmrRows.reduce((s, r) => s + r.hyper, 0);
      const dmrHypo = dmrRows.reduce((s, r) => s + r.hypo, 0);
      const bodyCount = dmrRows.filter((r) => r.context === 'gene body').reduce((s, r) => s + r.count, 0);
      const promCount = dmrRows.filter((r) => r.context === 'promoter').reduce((s, r) => s + r.count, 0);
      const interCount = dmrRows.filter((r) => r.context === 'intergenic').reduce((s, r) => s + r.count, 0);
      return {
        stage: st,
        dmlTotal: dmlHyper + dmlHypo,
        dmlHyper,
        dmlHypo,
        dmrTotal: dmrHyper + dmrHypo,
        dmrHyper,
        dmrHypo,
        bodyCount,
        promCount,
        interCount,
      };
    });
  }, [overview]);

  const goslimSets = useMemo(() => {
    if (!overview) return [];
    return Array.from(new Set(overview.goslim_counts.map((r) => r.set_name))).sort();
  }, [overview]);

  const topGoslim = useMemo(() => {
    if (!overview) return [];
    return overview.goslim_counts
      .filter((r) => r.set_name === goslimSet)
      .sort((a, b) => b.n_genes - a.n_genes)
      .slice(0, 15);
  }, [overview, goslimSet]);

  if (!overview) {
    return (
      <div className="max-w-[1440px] mx-auto p-6 text-sm text-slate-500">
        Loading genome-wide analytics...
      </div>
    );
  }

  const maxChrLen = Math.max(...mainChroms.map((c) => c.length));

  return (
    <div className="max-w-[1440px] mx-auto p-4 lg:p-6 space-y-6">
      {/* Stage Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stageTotals.map((s) => {
          const dmrHyperPct = s.dmrTotal > 0 ? Math.round((s.dmrHyper / s.dmrTotal) * 100) : 0;
          const bodyPct = s.dmrTotal > 0 ? Math.round((s.bodyCount / s.dmrTotal) * 100) : 0;
          return (
            <div key={s.stage} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="inline-flex items-center gap-2 font-bold text-slate-900">
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: STAGE_COLORS[s.stage] }} />
                  {s.stage}
                </span>
                <span className="text-[11px] font-mono text-slate-500">{bodyPct}% in gene body</span>
              </div>
              <div className="grid grid-cols-2 gap-2 my-2">
                <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">DMRs</div>
                  <div className="text-lg font-mono font-bold text-slate-900">{s.dmrTotal.toLocaleString()}</div>
                </div>
                <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">DMLs</div>
                  <div className="text-lg font-mono font-bold text-slate-900">{s.dmlTotal.toLocaleString()}</div>
                </div>
              </div>
              {/* Hyper vs Hypo bar */}
              <div className="mt-2">
                <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                  <span className="text-rose-700 font-medium">Hyper {dmrHyperPct}%</span>
                  <span className="text-blue-700 font-medium">Hypo {100 - dmrHyperPct}%</span>
                </div>
                <div className="h-2 rounded-full bg-blue-500/80 overflow-hidden flex">
                  <div className="bg-rose-500/90 h-full" style={{ width: `${dmrHyperPct}%` }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive 10-Chromosome Methylation Landscape */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-700" />
              Genome-Wide Methylation Landscape (500 kb Bins)
            </h3>
            <p className="text-xs text-slate-500">
              Click any 500 kb chromosome bin to jump straight into the interactive Genome Browser at that locus.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-slate-200/70 p-0.5 rounded-lg text-xs">
              {(['dmr', 'dml'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMetric(m)}
                  className={`px-2.5 py-1 rounded-md font-semibold uppercase ${
                    metric === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {m}s
                </button>
              ))}
            </div>
            <select
              value={selectedStage}
              onChange={(e) => setSelectedStage(e.target.value as Stage | 'ALL')}
              className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-medium text-slate-700"
            >
              <option value="ALL">All 4 stages combined</option>
              {ALL_STAGES.map((st) => (
                <option key={st} value={st}>{st} only</option>
              ))}
            </select>
          </div>
        </div>

        <div className="p-4 space-y-2.5">
          {mainChroms.map((c, idx) => {
            const bins = binsByChr.get(c.chr) || [];
            const widthPct = (c.length / maxChrLen) * 100;
            return (
              <div key={c.chr} className="flex items-center gap-3">
                <div className="w-28 shrink-0 text-right">
                  <div className="font-mono text-xs font-semibold text-slate-800">{c.chr}</div>
                  <div className="font-mono text-[10px] text-slate-400">
                    Chr {idx + 1} · {formatSpan(c.length)}
                  </div>
                </div>
                <div className="flex-1">
                  <div
                    className="relative h-7 bg-slate-100 rounded-md border border-slate-200 overflow-hidden"
                    style={{ width: `${widthPct}%` }}
                  >
                    {bins.map((b) => {
                      const left = (b.bin_start / c.length) * 100;
                      const w = Math.max(0.5, ((b.bin_end - b.bin_start) / c.length) * 100);
                      const intensity = Math.min(1, b.total / (maxBinVal * 0.75));
                      const hyperFrac = b.total > 0 ? b.hyper / b.total : 0.5;
                      const bg =
                        hyperFrac >= 0.5
                          ? `rgba(220, 38, 38, ${0.15 + intensity * 0.85})`
                          : `rgba(37, 99, 235, ${0.15 + intensity * 0.85})`;
                      return (
                        <button
                          key={b.bin_start}
                          type="button"
                          onClick={() => onJumpRegion(c.chr, b.bin_start, b.bin_end)}
                          title={`${c.chr}:${b.bin_start.toLocaleString()}-${b.bin_end.toLocaleString()} | ${b.total} ${metric.toUpperCase()}s (${b.hyper} hyper, ${b.hypo} hypo) — Click to open in Browser`}
                          className="absolute top-0 bottom-0 hover:ring-2 hover:ring-slate-900 hover:z-10 transition-all cursor-pointer"
                          style={{ left: `${left}%`, width: `${w}%`, backgroundColor: bg }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
          <div className="pt-2 flex items-center justify-end gap-4 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-rose-600/80" /> Predominantly hypermethylated (Exp &gt; Ctl)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-blue-600/80" /> Predominantly hypomethylated (Exp &lt; Ctl)
            </span>
          </div>
        </div>
      </div>

      {/* Bottom 2-Col Analytics: Parent-Offspring Concordance + GOslim BP Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Parent-Offspring Overlap Concordance */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-emerald-700" />
              Parent–Offspring Shared DMR Concordance
            </h3>
            <p className="text-xs text-slate-500">
              Overlapping DMRs (≥50 bp & ≥3 CpGs) and % showing the same direction of change (Exp − Ctl).
            </p>
          </div>
          <div className="p-4 space-y-3">
            {overview.overlap_summaries.map((o) => {
              const disc = o.n_pass - o.n_pass_concord;
              return (
                <div key={o.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">{o.sets}</span>
                    <span className="font-mono text-slate-600">
                      <strong className="text-emerald-700">{o.n_pass_concord}</strong> / {o.n_pass} concordant (
                      <strong>{o.pct_concordant.toFixed(1)}%</strong>)
                    </span>
                  </div>
                  <div className="h-2.5 bg-amber-300/80 rounded-full overflow-hidden flex">
                    <div
                      className="bg-emerald-600 h-full"
                      style={{ width: `${o.pct_concordant}%` }}
                      title={`${o.n_pass_concord} concordant, ${disc} discordant`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* GOslim BP Enrichment Explorer */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-indigo-700" />
                Top GOslim Biological Processes
              </h3>
              <p className="text-xs text-slate-500">Click any category to filter the Gene Explorer.</p>
            </div>
            <select
              value={goslimSet}
              onChange={(e) => setGoslimSet(e.target.value)}
              className="text-xs font-mono bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
            >
              {goslimSets.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="p-4 space-y-2 max-h-[380px] overflow-y-auto">
            {topGoslim.map((g) => {
              const maxN = topGoslim[0]?.n_genes || 1;
              return (
                <button
                  key={g.goslim_term}
                  type="button"
                  onClick={() => onExploreGoslim(g.goslim_term)}
                  className="w-full group text-left space-y-1 hover:bg-indigo-50/60 p-1.5 -mx-1.5 rounded-lg transition-colors"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700 group-hover:text-indigo-900 font-medium truncate pr-2 inline-flex items-center gap-1">
                      {g.goslim_term}
                      <ArrowRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity text-indigo-600" />
                    </span>
                    <span className="font-mono font-semibold text-slate-800 shrink-0">
                      {g.n_genes} genes
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 group-hover:bg-indigo-600 rounded-full transition-all"
                      style={{ width: `${(g.n_genes / maxN) * 100}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
