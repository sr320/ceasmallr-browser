import React, { useMemo, useState } from 'react';
import { Download, Search, ArrowUpDown, Activity } from 'lucide-react';
import { STAGE_BG, type MethFeature, type RegionResponse, type Stage } from '../types';
import { formatBp, downloadRegionCsv } from '../api';

interface RegionTablesProps {
  region: RegionResponse | null;
  activeStages: Stage[];
  onSelectGene: (geneId: string) => void;
  onInspectDmr?: (dmr: MethFeature) => void;
}

type TableTab = 'features' | 'shared' | 'genes';

export const RegionTables: React.FC<RegionTablesProps> = ({
  region,
  activeStages,
  onSelectGene,
  onInspectDmr,
}) => {
  const [tab, setTab] = useState<TableTab>('features');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [concordantFilter, setConcordantFilter] = useState<'ALL' | 'TRUE' | 'FALSE'>('ALL');
  const [page, setPage] = useState(1);
  const [sortCol, setSortCol] = useState<string>('start');
  const [sortAsc, setSortAsc] = useState(true);
  const pageSize = 15;

  const allFeatures = useMemo(() => {
    if (!region) return [];
    return [...region.dmrs, ...region.dmls];
  }, [region]);

  const filteredFeatures = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allFeatures.filter((f) => {
      if (stageFilter !== 'ALL' && f.stage !== stageFilter) return false;
      if (typeFilter !== 'ALL' && f.type !== typeFilter) return false;
      if (q && !(f.gene_id.toLowerCase().includes(q) || f.context.toLowerCase().includes(q) || f.stage.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
    list.sort((a, b) => {
      const av = (a as unknown as Record<string, number | string>)[sortCol];
      const bv = (b as unknown as Record<string, number | string>)[sortCol];
      if (typeof av === 'number' && typeof bv === 'number') return sortAsc ? av - bv : bv - av;
      return sortAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
    });
    return list;
  }, [allFeatures, search, stageFilter, typeFilter, sortCol, sortAsc]);

  const filteredShared = useMemo(() => {
    if (!region) return [];
    const q = search.trim().toLowerCase();
    return region.shared.filter((s) => {
      if (concordantFilter === 'TRUE' && !s.concordant) return false;
      if (concordantFilter === 'FALSE' && s.concordant) return false;
      if (q && !(s.set_label.toLowerCase().includes(q) || s.details.toLowerCase().includes(q) || s.type.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [region, search, concordantFilter]);

  const filteredGenes = useMemo(() => {
    if (!region) return [];
    const q = search.trim().toLowerCase();
    return region.genes.filter((g) => {
      if (!q) return true;
      return (
        g.gene_id.toLowerCase().includes(q) ||
        g.product.toLowerCase().includes(q) ||
        g.gene_symbol.toLowerCase().includes(q)
      );
    });
  }, [region, search]);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortAsc((v) => !v);
    else {
      setSortCol(col);
      setSortAsc(col === 'start' || col === 'stage');
    }
    setPage(1);
  };

  if (!region) return null;

  const activeCount =
    tab === 'features'
      ? filteredFeatures.length
      : tab === 'shared'
      ? filteredShared.length
      : filteredGenes.length;
  const totalPages = Math.max(1, Math.ceil(activeCount / pageSize));
  const safePage = Math.min(page, totalPages);

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200/90 overflow-hidden">
      {/* Header Tabs + Controls */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-lg">
          {(
            [
              { id: 'features', label: 'DMLs / DMRs in view', count: allFeatures.length },
              { id: 'shared', label: 'Shared parent–offspring', count: region.shared.length },
              { id: 'genes', label: 'Genes in view', count: region.genes.length },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}{' '}
              <span className="ml-1 font-mono text-[11px] text-slate-500">
                ({t.count.toLocaleString()})
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Filter rows..."
              className="pl-8 pr-2.5 py-1 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 w-44"
            />
          </div>

          {tab === 'features' && (
            <>
              <select
                value={stageFilter}
                onChange={(e) => {
                  setStageFilter(e.target.value);
                  setPage(1);
                }}
                className="text-xs bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
              >
                <option value="ALL">All stages</option>
                {activeStages.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
                className="text-xs bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
              >
                <option value="ALL">DML + DMR</option>
                <option value="DMR">DMR only</option>
                <option value="DML">DML only</option>
              </select>
            </>
          )}

          {tab === 'shared' && (
            <select
              value={concordantFilter}
              onChange={(e) => {
                setConcordantFilter(e.target.value as 'ALL' | 'TRUE' | 'FALSE');
                setPage(1);
              }}
              className="text-xs bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
            >
              <option value="ALL">All overlaps</option>
              <option value="TRUE">Concordant only</option>
              <option value="FALSE">Discordant only</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => downloadRegionCsv(region, tab)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>

      {/* Table Body */}
      <div className="overflow-x-auto">
        {tab === 'features' && (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                {[
                  { key: 'stage', label: 'Stage' },
                  { key: 'type', label: 'Type' },
                  { key: 'start', label: 'Start' },
                  { key: 'end', label: 'End' },
                  { key: 'width', label: 'Width (bp)' },
                  { key: 'diff', label: 'Diff (Exp−Ctl)' },
                  { key: 'gene_id', label: 'Gene' },
                  { key: 'context', label: 'Context' },
                ].map((c) => (
                  <th
                    key={c.key}
                    onClick={() => toggleSort(c.key)}
                    className="px-3 py-2 text-left font-semibold cursor-pointer hover:text-slate-900 select-none"
                  >
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFeatures.slice((safePage - 1) * pageSize, safePage * pageSize).map((f) => (
                <tr key={f.id} className="hover:bg-slate-50/80">
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${STAGE_BG[f.stage]}`}>
                      {f.stage}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-700">{f.type}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">{formatBp(f.start)}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">{formatBp(f.end)}</td>
                  <td className="px-3 py-2 font-mono text-slate-600">{formatBp(f.width)}</td>
                  <td className="px-3 py-2 font-mono font-semibold">
                    <span className={f.diff >= 0 ? 'text-rose-700' : 'text-blue-700'}>
                      {f.diff >= 0 ? '+' : ''}
                      {f.diff.toFixed(3)}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {f.gene_id ? (
                      <button
                        type="button"
                        onClick={() => onSelectGene(f.gene_id)}
                        className="text-sky-700 hover:underline font-medium"
                      >
                        {f.gene_id}
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    <div className="flex items-center justify-between gap-2">
                      <span>{f.context}</span>
                      {f.type === 'DMR' && onInspectDmr && (
                        <button
                          type="button"
                          onClick={() => onInspectDmr(f)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-semibold shrink-0 transition-colors"
                        >
                          <Activity className="w-3 h-3" /> Alignments
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filteredFeatures.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No matching features in this window.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        {tab === 'shared' && (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Set</th>
                <th className="px-3 py-2 text-left font-semibold">Type</th>
                <th className="px-3 py-2 text-left font-semibold">Start</th>
                <th className="px-3 py-2 text-left font-semibold">End</th>
                <th className="px-3 py-2 text-left font-semibold">Concordant</th>
                <th className="px-3 py-2 text-left font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredShared.slice((safePage - 1) * pageSize, safePage * pageSize).map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/80">
                  <td className="px-3 py-2 font-semibold text-slate-800">{s.set_label}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">{s.type}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">{formatBp(s.start)}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">{formatBp(s.end)}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                        s.concordant
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {s.concordant ? 'Concordant' : 'Discordant'}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">{s.details}</td>
                </tr>
              ))}
              {filteredShared.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    No shared parent–offspring overlaps in this window.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        {tab === 'genes' && (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Gene ID</th>
                <th className="px-3 py-2 text-left font-semibold">Product</th>
                <th className="px-3 py-2 text-left font-semibold">Locus</th>
                <th className="px-3 py-2 text-left font-semibold">Symbol</th>
                <th className="px-3 py-2 text-right font-semibold">Zyg DMR</th>
                <th className="px-3 py-2 text-right font-semibold">Lar DMR</th>
                <th className="px-3 py-2 text-right font-semibold">Egg DMR</th>
                <th className="px-3 py-2 text-right font-semibold">Spm DMR</th>
                <th className="px-3 py-2 text-right font-semibold">Total DM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredGenes.slice((safePage - 1) * pageSize, safePage * pageSize).map((g) => (
                <tr
                  key={g.gene_id}
                  onClick={() => onSelectGene(g.gene_id)}
                  className="hover:bg-sky-50/60 cursor-pointer"
                >
                  <td className="px-3 py-2 font-mono font-semibold text-sky-700">{g.gene_id}</td>
                  <td className="px-3 py-2 text-slate-700 max-w-xs truncate">{g.product || '—'}</td>
                  <td className="px-3 py-2 font-mono text-slate-600">
                    {formatBp(g.start)}–{formatBp(g.end)} ({g.strand})
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-800">{g.gene_symbol || '—'}</td>
                  <td className="px-3 py-2 text-right font-mono">{g.zygote_dmr}</td>
                  <td className="px-3 py-2 text-right font-mono">{g.larvae_dmr}</td>
                  <td className="px-3 py-2 text-right font-mono">{g.egg_dmr}</td>
                  <td className="px-3 py-2 text-right font-mono">{g.sperm_dmr}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                    {g.total_features.toLocaleString()}
                  </td>
                </tr>
              ))}
              {filteredGenes.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    No annotated genes in this window.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/60 flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, activeCount)} of{' '}
            {activeCount.toLocaleString()} entries
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
            >
              Prev
            </button>
            <span className="font-mono px-2">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
