import React from 'react';
import { ExternalLink, Database, FlaskConical, Code2 } from 'lucide-react';
import type { MetaResponse } from '../types';

interface AboutViewProps {
  meta: MetaResponse | null;
}

export const AboutView: React.FC<AboutViewProps> = ({ meta }) => {
  return (
    <div className="max-w-4xl mx-auto p-4 lg:p-6 space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              <em>Crassostrea virginica</em> Methylation Browser (ceasmallr)
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Interactive genome-wide explorer for differential DNA methylation across Eastern oyster parental gametes (Egg, Sperm) and offspring (Zygote, Larvae) under parental ocean-acidification (OA) exposure.
            </p>
          </div>
          <a
            href="https://github.com/shedurkin/ceasmallr"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
          >
            shedurkin/ceasmallr <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-1">
              <Database className="w-4 h-4 text-sky-700" /> Reference Assembly
            </div>
            <p className="text-xs text-slate-600">
              NCBI RefSeq <em>C. virginica</em> 3.0 (<code className="font-mono">GCF_002022765.2</code>), 38,322 annotated genes with collapsed isoform exons.
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-1">
              <FlaskConical className="w-4 h-4 text-rose-700" /> Differential Methylation
            </div>
            <p className="text-xs text-slate-600">
              CT-masked Bismark calls (BS-Snper C/T & G/A SNPs removed) tested via DSS <code className="font-mono">DMLtest(smoothing=TRUE)</code>.
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-1">
              <Code2 className="w-4 h-4 text-emerald-700" /> Deep-Link Compatible
            </div>
            <p className="text-xs text-slate-600">
              Supports <code className="font-mono">?gene=LOC111104061&amp;flank=5</code> and <code className="font-mono">?region=NC_035786.1:768279-1030319</code> URL parameters.
            </p>
          </div>
        </div>
      </div>

      {/* Methods & Thresholds */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
        <h3 className="text-base font-bold text-slate-900">Methods Summary</h3>
        <ul className="list-disc pl-5 text-sm text-slate-700 space-y-2">
          <li>
            <strong>SNP Masking & Calling:</strong> Bismark CpG methylation calls filtered against BS-Snper C/T &amp; G/A SNPs (<code className="text-xs bg-slate-100 px-1 py-0.5 rounded">code/10.01</code>, <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">code/10.11</code>).
          </li>
          <li>
            <strong>DML &amp; DMR Thresholds:</strong> DSS <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">callDML(delta = 0.25, p.threshold = 0.01)</code> and <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">callDMR(delta = 0.10, p.threshold = 0.01, minlen = 50, minCG = 3)</code>. Differences are reported as <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">Exposed − Control</code>.
          </li>
          <li>
            <strong>Parent–Offspring Overlaps:</strong> Shared DMLs require the exact same CpG locus; shared DMRs require ≥50 bp overlap spanning ≥3 tested CpGs (<code className="text-xs bg-slate-100 px-1 py-0.5 rounded">code/13</code>). Concordance indicates identical direction of methylation shift across overlapping stages.
          </li>
          <li>
            <strong>Gene &amp; Functional Annotation:</strong> Features are assigned to gene bodies or 2 kb upstream promoters (strand-aware). Protein homology uses SwissProt <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">blastp</code> with UniProt Gene Ontology and generic GOslim Biological Process mappings (<code className="text-xs bg-slate-100 px-1 py-0.5 rounded">code/14</code>).
          </li>
        </ul>
      </div>

      {/* Sample Counts Table */}
      {meta && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <h3 className="text-sm font-bold text-slate-900">Samples Analyzed by Stage &amp; Parental OA Treatment</h3>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
              <tr>
                <th className="px-6 py-2.5 text-left font-semibold">Stage</th>
                <th className="px-6 py-2.5 text-right font-semibold">Control (Ambient)</th>
                <th className="px-6 py-2.5 text-right font-semibold">Exposed (OA)</th>
                <th className="px-6 py-2.5 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {meta.sample_counts.map((s) => (
                <tr key={s.stage}>
                  <td className="px-6 py-2.5 font-semibold text-slate-800">{s.stage}</td>
                  <td className="px-6 py-2.5 text-right font-mono text-slate-700">{s.control}</td>
                  <td className="px-6 py-2.5 text-right font-mono text-slate-700">{s.exposed}</td>
                  <td className="px-6 py-2.5 text-right font-mono font-semibold text-slate-900">{s.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
