import React, { useState } from 'react';
import { ExternalLink, ChevronDown, ChevronRight, Dna, Sparkles } from 'lucide-react';
import { STAGE_COLORS, type GeneDetail, type GoTerm, type Stage } from '../types';
import { formatBp, formatSpan } from '../api';

interface GeneDetailsPanelProps {
  gene: GeneDetail | null;
  loading: boolean;
  onFilterByGoslim: (term: string) => void;
}

const GoAccordion: React.FC<{ title: string; terms: GoTerm[] }> = ({ title, terms }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-semibold text-slate-700 transition-colors"
      >
        <span>
          {title}{' '}
          <span className="font-mono font-normal text-slate-500">({terms.length})</span>
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
      </button>
      {open && (
        <div className="p-2.5 bg-white max-h-48 overflow-y-auto">
          {terms.length === 0 ? (
            <p className="text-xs text-slate-400 italic">No annotations</p>
          ) : (
            <ul className="space-y-1">
              {terms.map((t, i) => (
                <li key={`${t.id}-${i}`} className="text-xs flex items-start justify-between gap-2">
                  <span className="text-slate-700">{t.name}</span>
                  {t.id && (
                    <a
                      href={`https://www.ebi.ac.uk/QuickGO/term/${t.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-sky-700 hover:underline shrink-0 inline-flex items-center gap-0.5"
                    >
                      {t.id}
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export const GeneDetailsPanel: React.FC<GeneDetailsPanelProps> = ({
  gene,
  loading,
  onFilterByGoslim,
}) => {
  if (loading && !gene) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-6 text-sm text-slate-500">
        Loading gene details...
      </div>
    );
  }
  if (!gene) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-6 text-sm text-slate-500 flex items-center gap-2">
        <Dna className="w-4 h-4 text-slate-400" />
        Click any gene in the genome tracks or search in the sidebar to inspect its annotations.
      </div>
    );
  }

  const stageRows: Array<{ stage: Stage; dml: number; dmr: number }> = [
    { stage: 'Zygote', dml: gene.zygote_dml, dmr: gene.zygote_dmr },
    { stage: 'Larvae', dml: gene.larvae_dml, dmr: gene.larvae_dmr },
    { stage: 'Egg', dml: gene.egg_dml, dmr: gene.egg_dmr },
    { stage: 'Sperm', dml: gene.sperm_dml, dmr: gene.sperm_dmr },
  ];
  const maxDml = Math.max(1, ...stageRows.map((r) => r.dml));
  const maxDmr = Math.max(1, ...stageRows.map((r) => r.dmr));

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200/90 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-amber-50/40 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {gene.ncbi_gene_id ? (
              <a
                href={`https://www.ncbi.nlm.nih.gov/gene/${gene.ncbi_gene_id}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-base font-bold text-sky-800 hover:underline inline-flex items-center gap-1"
              >
                {gene.gene_id}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : (
              <span className="font-mono text-base font-bold text-slate-900">{gene.gene_id}</span>
            )}
            {gene.gene_symbol && (
              <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-900 text-xs font-semibold">
                {gene.gene_symbol}
              </span>
            )}
            {gene.biotype && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium border border-slate-200">
                {gene.biotype}
              </span>
            )}
            {gene.shared_concordant > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 text-[11px] font-medium border border-emerald-200 inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> {gene.shared_concordant} concordant shared
              </span>
            )}
          </div>
          <p className="text-sm text-slate-700 font-medium mt-1">
            {gene.product || 'Uncharacterized locus'}
          </p>
          <p className="font-mono text-xs text-slate-500 mt-0.5">
            {gene.chr}:{formatBp(gene.start)}–{formatBp(gene.end)} ({gene.strand} strand) ·{' '}
            {formatSpan(gene.end - gene.start + 1)} · {gene.exons.length} collapsed exons
          </p>
        </div>
      </div>

      {/* Body Grid */}
      <div className="p-4 grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Col 1: Stage DML/DMR breakdown */}
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
            DMLs / DMRs (Gene Body + 2 kb Promoter)
          </h4>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-1.5 font-semibold">Stage</th>
                  <th className="text-right px-3 py-1.5 font-semibold">DMLs</th>
                  <th className="text-right px-3 py-1.5 font-semibold">DMRs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stageRows.map((r) => (
                  <tr key={r.stage}>
                    <td className="px-3 py-2 font-medium text-slate-800 flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: STAGE_COLORS[r.stage] }}
                      />
                      {r.stage}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      <div className="flex items-center justify-end gap-2">
                        <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${r.dml > 0 ? Math.max(8, (r.dml / maxDml) * 100) : 0}%`,
                              backgroundColor: STAGE_COLORS[r.stage],
                            }}
                          />
                        </div>
                        <span className={r.dml > 0 ? 'font-semibold text-slate-900' : 'text-slate-400'}>
                          {r.dml.toLocaleString()}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      <div className="flex items-center justify-end gap-2">
                        <div className="w-12 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-rose-500"
                            style={{
                              width: `${r.dmr > 0 ? Math.max(10, (r.dmr / maxDmr) * 100) : 0}%`,
                            }}
                          />
                        </div>
                        <span className={r.dmr > 0 ? 'font-semibold text-slate-900' : 'text-slate-400'}>
                          {r.dmr.toLocaleString()}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Col 2: Best SwissProt Hit + GOslim */}
        <div className="space-y-3">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Best SwissProt Hit (blastp)
            </h4>
            {gene.spid ? (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <a
                    href={`https://www.uniprot.org/uniprotkb/${gene.spid}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono font-bold text-sky-700 hover:underline inline-flex items-center gap-1"
                  >
                    {gene.spid} ({gene.entry_name})
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  {gene.pident !== null && (
                    <span className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-700">
                      {gene.pident.toFixed(1)}% id · e={gene.evalue?.toExponential(1)}
                    </span>
                  )}
                </div>
                <p className="text-slate-800 font-medium leading-snug">{gene.protein_names}</p>
                <p className="text-slate-500 italic">{gene.organism}</p>
              </div>
            ) : (
              <p className="text-xs text-slate-400 italic p-3 rounded-lg bg-slate-50 border border-slate-200">
                No SwissProt blastp hit for this locus.
              </p>
            )}
          </div>

          {gene.goslim_bp_list.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                GOslim Biological Process <span className="font-normal lowercase text-slate-400">(click to explore)</span>
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {gene.goslim_bp_list.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => onFilterByGoslim(term)}
                    className="px-2 py-0.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-medium transition-colors"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Col 3: GO Term Accordions */}
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
            Gene Ontology Terms
          </h4>
          <GoAccordion title="GO: Biological Process" terms={gene.go_bp_list} />
          <GoAccordion title="GO: Molecular Function" terms={gene.go_mf_list} />
          <GoAccordion title="GO: Cellular Component" terms={gene.go_cc_list} />
        </div>
      </div>
    </div>
  );
};
