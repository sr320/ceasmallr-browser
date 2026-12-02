import React, { useEffect, useState } from 'react';
import {
  Search,
  ArrowUpDown,
  Filter,
  Sparkles,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';
import {
  ALL_STAGES,
  STAGE_COLORS,
  type Chromosome,
  type ExplorerResponse,
  type Stage,
} from '../types';
import { fetchExplorer } from '../api';

interface GeneExplorerProps {
  chromosomes: Chromosome[];
  goslimTerms: string[];
  initialGoslim: string;
  onOpenGene: (geneId: string) => void;
}

export const GeneExplorer: React.FC<GeneExplorerProps> = ({
  chromosomes,
  goslimTerms,
  initialGoslim,
  onOpenGene,
}) => {
  const [q, setQ] = useState('');
  const [reqStages, setReqStages] = useState<Stage[]>([]);
  const [featureType, setFeatureType] = useState<'any' | 'dmr' | 'dml'>('any');
  const [swissprotOnly, setSwissprotOnly] = useState(false);
  const [concordantOnly, setConcordantOnly] = useState(false);
  const [chrFilter, setChrFilter] = useState('');
  const [goslim, setGoslim] = useState(initialGoslim);
  const [sortBy, setSortBy] = useState('total_features');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<ExplorerResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setGoslim(initialGoslim);
    setPage(1);
  }, [initialGoslim]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const t = setTimeout(() => {
      fetchExplorer({
        q,
        stages: reqStages,
        feature_type: featureType,
        swissprot_only: swissprotOnly,
        concordant_only: concordantOnly,
        goslim,
        chr: chrFilter,
        only_dm: true,
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: pageSize,
      })
        .then((res) => {
          if (active) setData(res);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 140);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [q, reqStages, featureType, swissprotOnly, concordantOnly, goslim, chrFilter, sortBy, sortDir, page, pageSize]);

  const toggleStage = (st: Stage) => {
    setReqStages((prev) => (prev.includes(st) ? prev.filter((s) => s !== st) : [...prev, st]));
    setPage(1);
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortBy(col);
      setSortDir(col === 'gene_id' || col === 'chr' || col === 'product' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const resetFilters = () => {
    setQ('');
    setReqStages([]);
    setFeatureType('any');
    setSwissprotOnly(false);
    setConcordantOnly(false);
    setChrFilter('');
    setGoslim('');
    setSortBy('total_features');
    setSortDir('desc');
    setPage(1);
  };

  return (
    <div className="max-w-[1440px] mx-auto p-4 lg:p-6 space-y-4">
      {/* Header & Filter Bar */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Gene Explorer</h2>
            <p className="text-xs text-slate-500">
              DML/DMR counts per gene (gene body + 2 kb upstream promoter). Click any row to inspect it in the Genome Browser.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <span className="text-xs font-mono font-semibold text-sky-800 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-full">
                {data.total.toLocaleString()} matching genes
              </span>
            )}
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </div>

        {/* Filter Controls Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          {/* Search */}
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Search Gene / Protein / GO
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="LOC ID, symbol, product, GO..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            </div>
          </div>

          {/* Required Stages */}
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Require in Stage(s)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_STAGES.map((st) => {
                const active = reqStages.includes(st);
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => toggleStage(st)}
                    className={`px-2 py-1 rounded-md text-xs font-medium border transition-all inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: STAGE_COLORS[st] }}
                    />
                    {st}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Feature Type & Chromosome */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Feature Type
              </label>
              <select
                value={featureType}
                onChange={(e) => {
                  setFeatureType(e.target.value as 'any' | 'dmr' | 'dml');
                  setPage(1);
                }}
                className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
              >
                <option value="any">DML or DMR</option>
                <option value="dmr">DMR only</option>
                <option value="dml">DML only</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Chromosome
              </label>
              <select
                value={chrFilter}
                onChange={(e) => {
                  setChrFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
              >
                <option value="">All chromosomes</option>
                {chromosomes.map((c) => (
                  <option key={c.chr} value={c.chr}>
                    {c.chr}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* GOslim BP filter */}
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              GOslim Biological Process
            </label>
            <select
              value={goslim}
              onChange={(e) => {
                setGoslim(e.target.value);
                setPage(1);
              }}
              className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All GOslim terms</option>
              {goslimTerms.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Toggle pills row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={swissprotOnly}
                onChange={(e) => {
                  setSwissprotOnly(e.target.checked);
                  setPage(1);
                }}
                className="rounded accent-sky-600 w-3.5 h-3.5"
              />
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              Only genes with SwissProt hit
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={concordantOnly}
                onChange={(e) => {
                  setConcordantOnly(e.target.checked);
                  setPage(1);
                }}
                className="rounded accent-emerald-600 w-3.5 h-3.5"
              />
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              Only concordant parent–offspring overlap genes
            </label>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Rows per page:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-md font-mono"
            >
              {[15, 25, 50, 100].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Results Table */}
      <div className={`bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden ${loading ? 'opacity-70' : ''}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                {[
                  { key: 'gene_id', label: 'Gene', align: 'left' },
                  { key: 'chr', label: 'Chr', align: 'left' },
                  { key: 'product', label: 'Product', align: 'left' },
                  { key: 'gene_symbol', label: 'Symbol', align: 'left' },
                  { key: 'zygote_dmr', label: 'Zyg DMR', align: 'right' },
                  { key: 'larvae_dmr', label: 'Lar DMR', align: 'right' },
                  { key: 'egg_dmr', label: 'Egg DMR', align: 'right' },
                  { key: 'sperm_dmr', label: 'Spm DMR', align: 'right' },
                  { key: 'zygote_dml', label: 'Zyg DML', align: 'right' },
                  { key: 'larvae_dml', label: 'Lar DML', align: 'right' },
                  { key: 'egg_dml', label: 'Egg DML', align: 'right' },
                  { key: 'sperm_dml', label: 'Spm DML', align: 'right' },
                  { key: 'n_stages_any', label: '# Stages', align: 'right' },
                ].map((c) => (
                  <th
                    key={c.key}
                    onClick={() => toggleSort(c.key)}
                    className={`px-3 py-2.5 font-semibold cursor-pointer hover:text-slate-900 select-none whitespace-nowrap ${
                      c.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      <ArrowUpDown className={`w-3 h-3 ${sortBy === c.key ? 'text-sky-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data?.items.map((g) => (
                <tr
                  key={g.gene_id}
                  onClick={() => onOpenGene(g.gene_id)}
                  className="hover:bg-sky-50/70 cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2 font-mono font-semibold text-sky-700 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      {g.gene_id}
                      {g.has_shared_concordant === 1 && (
                        <span title="Has concordant parent-offspring overlap">
                          <Sparkles className="w-3 h-3 text-emerald-600" />
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">{g.chr}</td>
                  <td className="px-3 py-2 text-slate-700 max-w-xs truncate" title={g.product}>
                    {g.product || <span className="text-slate-400 italic">uncharacterized</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {g.gene_symbol ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-medium">
                        {g.gene_symbol}
                        {g.spid && (
                          <a
                            href={`https://www.uniprot.org/uniprotkb/${g.spid}`}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-sky-600 hover:text-sky-800"
                            title={`UniProt ${g.spid}`}
                          >
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  <td className={`px-3 py-2 text-right font-mono ${g.zygote_dmr > 0 ? 'font-semibold text-violet-700' : 'text-slate-300'}`}>{g.zygote_dmr}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.larvae_dmr > 0 ? 'font-semibold text-teal-700' : 'text-slate-300'}`}>{g.larvae_dmr}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.egg_dmr > 0 ? 'font-semibold text-pink-700' : 'text-slate-300'}`}>{g.egg_dmr}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.sperm_dmr > 0 ? 'font-semibold text-sky-700' : 'text-slate-300'}`}>{g.sperm_dmr}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.zygote_dml > 0 ? 'text-slate-800' : 'text-slate-300'}`}>{g.zygote_dml}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.larvae_dml > 0 ? 'text-slate-800' : 'text-slate-300'}`}>{g.larvae_dml}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.egg_dml > 0 ? 'text-slate-800' : 'text-slate-300'}`}>{g.egg_dml}</td>
                  <td className={`px-3 py-2 text-right font-mono ${g.sperm_dml > 0 ? 'text-slate-800' : 'text-slate-300'}`}>{g.sperm_dml}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-slate-800">
                      {g.n_stages_any} / 4
                    </span>
                  </td>
                </tr>
              ))}
              {data && data.items.length === 0 && (
                <tr>
                  <td colSpan={13} className="px-4 py-10 text-center text-slate-400">
                    No genes match the active filter combination.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page <strong className="font-mono">{data.page}</strong> of{' '}
              <strong className="font-mono">{data.pages}</strong> ({data.total.toLocaleString()} genes)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={data.page <= 1}
                onClick={() => setPage(1)}
                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                First
              </button>
              <button
                type="button"
                disabled={data.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={data.page >= data.pages}
                onClick={() => setPage((p) => Math.min(data.pages, p + 1))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
              <button
                type="button"
                disabled={data.page >= data.pages}
                onClick={() => setPage(data.pages)}
                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                Last
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
