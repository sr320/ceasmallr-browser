import type {
  ExplorerGene,
  ExplorerResponse,
  GeneDetail,
  GeneSearchHit,
  GoTerm,
  MetaResponse,
  MethFeature,
  OverviewResponse,
  RegionGene,
  RegionResponse,
  SharedOverlap,
  Stage,
} from './types';

const IDX_TO_STAGE: Stage[] = ['Zygote', 'Larvae', 'Egg', 'Sperm'];
const IDX_TO_CTX = ['gene body', 'promoter', 'intergenic'];

// Compact static JSON types
type GeneIndexTuple = [
  string, // 0: gene_id
  string, // 1: chr
  number, // 2: start
  number, // 3: end
  string, // 4: strand
  string, // 5: biotype
  string, // 6: product
  string, // 7: spid
  string, // 8: gene_symbol
  number, // 9: zygote_dmr
  number, // 10: larvae_dmr
  number, // 11: egg_dmr
  number, // 12: sperm_dmr
  number, // 13: zygote_dml
  number, // 14: larvae_dml
  number, // 15: egg_dml
  number, // 16: sperm_dml
  number, // 17: n_stages_dmr
  number, // 18: n_stages_dml
  number, // 19: n_stages_any
  number, // 20: total_features
  number, // 21: has_shared_concordant
  string, // 22: goslim_bp_terms
];

interface RawChrGene {
  gene_id: string;
  ncbi_gene_id: string;
  start: number;
  end: number;
  strand: string;
  biotype: string;
  product: string;
  spid: string;
  pident: number | null;
  evalue: number | null;
  entry_name: string;
  protein_names: string;
  gene_symbol: string;
  organism: string;
  go_bp: string;
  go_mf: string;
  go_cc: string;
  goslim_bp_terms: string;
  counts: number[];
  exons: Array<[number, number]>;
}

interface RawChrShard {
  chr: string;
  length: number;
  genes: RawChrGene[];
  dmrs: Array<[number, number, number, number, number, string, number]>;
  dmls: Array<[number, number, number, number, string, number]>;
  shared: Array<[number, string, string, number, number, number, number, string, string]>;
}

// In-memory caches
let metaPromise: Promise<MetaResponse> | null = null;
let overviewPromise: Promise<OverviewResponse> | null = null;
let genesIndexPromise: Promise<GeneIndexTuple[]> | null = null;
let geneToChrMap: Map<string, string> | null = null;
const chrCache = new Map<string, Promise<RawChrShard>>();

function dataUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || './';
  return `${base.replace(/\/$/, '')}/data/${relPath}`;
}

async function fetchJson<T>(relPath: string): Promise<T> {
  const res = await fetch(dataUrl(relPath));
  if (!res.ok) {
    throw new Error(`Failed to load ${relPath} (${res.status})`);
  }
  return res.json();
}

function parseGoString(s: string): GoTerm[] {
  if (!s) return [];
  const items: GoTerm[] = [];
  for (const raw of s.split(';')) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(.*?)\s*\[(GO:\d+)\]$/);
    if (m) items.push({ name: m[1].trim(), id: m[2] });
    else items.push({ name: part, id: '' });
  }
  return items;
}

export function fetchMeta(): Promise<MetaResponse> {
  if (!metaPromise) {
    metaPromise = fetchJson<MetaResponse>('meta.json');
  }
  return metaPromise;
}

export function fetchOverview(): Promise<OverviewResponse> {
  if (!overviewPromise) {
    overviewPromise = fetchJson<{
      chromosomes: OverviewResponse['chromosomes'];
      chr_bins: Array<[string, number, number, number, number, number, number, number, number]>;
      stage_context: OverviewResponse['stage_context'];
      overlap_summaries: OverviewResponse['overlap_summaries'];
      shared_dml_stats: OverviewResponse['shared_dml_stats'];
      goslim_counts: OverviewResponse['goslim_counts'];
      goslim_terms: string[];
    }>('overview.json').then((raw) => ({
      ...raw,
      chr_bins: raw.chr_bins.map((b) => ({
        chr: b[0],
        bin_start: b[1],
        bin_end: b[2],
        stage: IDX_TO_STAGE[b[3]],
        dml_hyper: b[4],
        dml_hypo: b[5],
        dmr_hyper: b[6],
        dmr_hypo: b[7],
        mean_dmr_diff: b[8],
      })),
    }));
  }
  return overviewPromise;
}

function loadGenesIndex(): Promise<GeneIndexTuple[]> {
  if (!genesIndexPromise) {
    genesIndexPromise = fetchJson<GeneIndexTuple[]>('genes_index.json').then((rows) => {
      const m = new Map<string, string>();
      for (const r of rows) {
        m.set(r[0].toLowerCase(), r[1]);
      }
      geneToChrMap = m;
      return rows;
    });
  }
  return genesIndexPromise;
}

function loadChrShard(chr: string): Promise<RawChrShard> {
  let p = chrCache.get(chr);
  if (!p) {
    p = fetchJson<RawChrShard>(`chr/${encodeURIComponent(chr)}.json`);
    chrCache.set(chr, p);
  }
  return p;
}

export async function searchGenes(q: string, limit = 25): Promise<GeneSearchHit[]> {
  const rows = await loadGenesIndex();
  const query = q.trim().toLowerCase();
  if (!query) {
    return rows.slice(0, limit).map(tupleToSearchHit);
  }

  const scored: Array<{ rank: number; row: GeneIndexTuple }> = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const gid = r[0].toLowerCase();
    const sym = r[8].toLowerCase();
    const prod = r[6].toLowerCase();
    let rank = 99;
    if (gid === query) rank = 0;
    else if (sym === query) rank = 1;
    else if (gid.startsWith(query)) rank = 2;
    else if (sym.startsWith(query)) rank = 3;
    else if (gid.includes(query) || sym.includes(query) || prod.includes(query)) rank = 4;
    if (rank < 99) {
      scored.push({ rank, row: r });
    }
  }
  scored.sort((a, b) => a.rank - b.rank || b.row[20] - a.row[20]);
  return scored.slice(0, limit).map((s) => tupleToSearchHit(s.row));
}

function tupleToSearchHit(r: GeneIndexTuple): GeneSearchHit {
  return {
    gene_id: r[0],
    chr: r[1],
    start: r[2],
    end: r[3],
    strand: r[4],
    product: r[6],
    spid: r[7],
    gene_symbol: r[8],
    n_stages_dmr: r[17],
    n_stages_any: r[19],
    total_features: r[20],
  };
}

export async function fetchGene(geneId: string): Promise<GeneDetail> {
  await loadGenesIndex();
  const chr = geneToChrMap?.get(geneId.trim().toLowerCase());
  if (!chr) {
    throw new Error(`Gene '${geneId}' not found`);
  }
  const shard = await loadChrShard(chr);
  const g = shard.genes.find((x) => x.gene_id.toLowerCase() === geneId.trim().toLowerCase());
  if (!g) {
    throw new Error(`Gene '${geneId}' not found on ${chr}`);
  }
  const extS = g.strand === '+' ? Math.max(1, g.start - 2000) : g.start;
  const extE = g.strand === '+' ? g.end : g.end + 2000;
  let sharedTotal = 0;
  let sharedConcordant = 0;
  for (const s of shard.shared) {
    if (s[5] >= extS && s[4] <= extE) {
      sharedTotal++;
      if (s[6] === 1) sharedConcordant++;
    }
  }
  const c = g.counts;
  return {
    gene_id: g.gene_id,
    ncbi_gene_id: g.ncbi_gene_id,
    chr: shard.chr,
    start: g.start,
    end: g.end,
    strand: g.strand,
    biotype: g.biotype,
    product: g.product,
    spid: g.spid,
    pident: g.pident,
    evalue: g.evalue,
    entry_name: g.entry_name,
    protein_names: g.protein_names,
    gene_symbol: g.gene_symbol,
    organism: g.organism,
    go_bp_list: parseGoString(g.go_bp),
    go_mf_list: parseGoString(g.go_mf),
    go_cc_list: parseGoString(g.go_cc),
    goslim_bp_list: g.goslim_bp_terms
      ? g.goslim_bp_terms.split(';').map((t) => t.trim()).filter(Boolean)
      : [],
    zygote_dml: c[0],
    larvae_dml: c[1],
    egg_dml: c[2],
    sperm_dml: c[3],
    zygote_dmr: c[4],
    larvae_dmr: c[5],
    egg_dmr: c[6],
    sperm_dmr: c[7],
    n_stages_dmr: c[8],
    n_stages_dml: c[9],
    n_stages_any: c[10],
    total_features: c[11],
    has_shared_concordant: c[12],
    shared_total: sharedTotal,
    shared_concordant: sharedConcordant,
    exons: g.exons.map(([start, end]) => ({ start, end })),
  };
}

export async function fetchRegion(
  chr: string,
  start: number,
  end: number,
  stages: Stage[]
): Promise<RegionResponse> {
  const shard = await loadChrShard(chr);
  const s = Math.max(1, Math.round(Math.min(start, end)));
  const e = Math.min(shard.length, Math.round(Math.max(start, end)));
  const stageMask = new Set(stages.map((st) => IDX_TO_STAGE.indexOf(st)));

  // Genes overlapping [s, e]
  const genes: RegionGene[] = [];
  for (const g of shard.genes) {
    if (g.start > e) break;
    if (g.end >= s) {
      const c = g.counts;
      genes.push({
        gene_id: g.gene_id,
        ncbi_gene_id: g.ncbi_gene_id,
        chr: shard.chr,
        start: g.start,
        end: g.end,
        strand: g.strand,
        biotype: g.biotype,
        product: g.product,
        spid: g.spid,
        gene_symbol: g.gene_symbol,
        zygote_dml: c[0],
        larvae_dml: c[1],
        egg_dml: c[2],
        sperm_dml: c[3],
        zygote_dmr: c[4],
        larvae_dmr: c[5],
        egg_dmr: c[6],
        sperm_dmr: c[7],
        n_stages_dmr: c[8],
        total_features: c[11],
        has_shared_concordant: c[12],
        exons: g.exons,
      });
    }
  }

  // DMRs overlapping [s, e]
  const dmrs: MethFeature[] = [];
  for (const d of shard.dmrs) {
    if (d[2] > e) break;
    if (d[3] >= s && stageMask.has(d[1])) {
      dmrs.push({
        id: d[0],
        stage: IDX_TO_STAGE[d[1]],
        type: 'DMR',
        chr: shard.chr,
        start: d[2],
        end: d[3],
        width: Math.max(1, d[3] - d[2]),
        diff: d[4],
        gene_id: d[5],
        context: IDX_TO_CTX[d[6]] || 'intergenic',
      });
    }
  }

  // DMLs in [s, e] (sorted by start -> binary search start!)
  let lo = 0;
  let hi = shard.dmls.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (shard.dmls[mid][2] < s) lo = mid + 1;
    else hi = mid;
  }
  const matchedDmls: RawChrShard['dmls'] = [];
  for (let i = lo; i < shard.dmls.length; i++) {
    const d = shard.dmls[i];
    if (d[2] > e) break;
    if (stageMask.has(d[1])) matchedDmls.push(d);
  }

  const dmlTotal = matchedDmls.length;
  const maxDmls = 12000;
  const dmlDownsampled = dmlTotal > maxDmls;
  const step = dmlDownsampled ? Math.ceil(dmlTotal / maxDmls) : 1;
  const dmls: MethFeature[] = [];
  for (let i = 0; i < matchedDmls.length; i += step) {
    const d = matchedDmls[i];
    dmls.push({
      id: d[0],
      stage: IDX_TO_STAGE[d[1]],
      type: 'DML',
      chr: shard.chr,
      start: d[2],
      end: d[2] + 1,
      width: 1,
      diff: d[3],
      gene_id: d[4],
      context: IDX_TO_CTX[d[5]] || 'intergenic',
    });
  }

  // Shared overlaps in [s, e]
  const shared: SharedOverlap[] = [];
  for (const sh of shard.shared) {
    if (sh[4] > e) break;
    if (sh[5] >= s) {
      shared.push({
        id: sh[0],
        set_key: sh[1],
        set_label: sh[2],
        type: sh[3] === 0 ? 'DML' : 'DMR',
        chr: shard.chr,
        start: sh[4],
        end: sh[5],
        concordant: sh[6] === 1,
        details: sh[7],
        scores: JSON.parse(sh[8] || '{}'),
      });
    }
  }

  return {
    chr: shard.chr,
    chr_length: shard.length,
    start: s,
    end: e,
    width: e - s + 1,
    genes,
    dmrs,
    dmls,
    dml_total: dmlTotal,
    dml_downsampled: dmlDownsampled,
    shared,
    meth_bins: [],
  };
}

export function downloadRegionCsv(
  region: RegionResponse,
  kind: 'features' | 'shared' | 'genes'
): void {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [];
  if (kind === 'shared') {
    lines.push(['Set', 'Type', 'Chr', 'Start', 'End', 'Concordant', 'Details'].join(','));
    for (const s of region.shared) {
      lines.push([s.set_label, s.type, s.chr, s.start, s.end, s.concordant ? 'TRUE' : 'FALSE', s.details].map(esc).join(','));
    }
  } else if (kind === 'genes') {
    lines.push([
      'gene_id', 'chr', 'start', 'end', 'strand', 'product', 'SPID', 'symbol',
      'Zygote_DML', 'Larvae_DML', 'Egg_DML', 'Sperm_DML',
      'Zygote_DMR', 'Larvae_DMR', 'Egg_DMR', 'Sperm_DMR', 'n_stages_DMR',
    ].join(','));
    for (const g of region.genes) {
      lines.push([
        g.gene_id, g.chr, g.start, g.end, g.strand, g.product, g.spid, g.gene_symbol,
        g.zygote_dml, g.larvae_dml, g.egg_dml, g.sperm_dml,
        g.zygote_dmr, g.larvae_dmr, g.egg_dmr, g.sperm_dmr, g.n_stages_dmr,
      ].map(esc).join(','));
    }
  } else {
    lines.push(['Stage', 'Type', 'Chr', 'Start', 'End', 'Width_bp', 'Diff_Exp_minus_Ctl', 'Gene', 'Context'].join(','));
    for (const f of [...region.dmrs, ...region.dmls]) {
      lines.push([f.stage, f.type, f.chr, f.start, f.end, f.width, f.diff, f.gene_id, f.context].map(esc).join(','));
    }
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ceasmallr_${kind}_${region.chr}_${region.start}_${region.end}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface ExplorerParams {
  q?: string;
  stages?: Stage[];
  feature_type?: 'any' | 'dmr' | 'dml';
  swissprot_only?: boolean;
  concordant_only?: boolean;
  goslim?: string;
  chr?: string;
  only_dm?: boolean;
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

const SORT_COL_IDX: Record<string, number> = {
  gene_id: 0,
  chr: 1,
  product: 6,
  gene_symbol: 8,
  zygote_dmr: 9,
  larvae_dmr: 10,
  egg_dmr: 11,
  sperm_dmr: 12,
  zygote_dml: 13,
  larvae_dml: 14,
  egg_dml: 15,
  sperm_dml: 16,
  n_stages_dmr: 17,
  n_stages_dml: 18,
  n_stages_any: 19,
  total_features: 20,
};

export async function fetchExplorer(p: ExplorerParams): Promise<ExplorerResponse> {
  const rows = await loadGenesIndex();
  const q = (p.q || '').trim().toLowerCase();
  const goslim = (p.goslim || '').trim().toLowerCase();
  const chr = (p.chr || '').trim();
  const ftype = p.feature_type || 'any';
  const onlyDm = p.only_dm !== false;
  const reqStages = p.stages || [];

  const filtered: GeneIndexTuple[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (onlyDm) {
      if (ftype === 'dmr' && r[17] === 0) continue;
      if (ftype === 'dml' && r[18] === 0) continue;
      if (ftype === 'any' && r[20] === 0) continue;
    }
    if (p.swissprot_only && !r[7]) continue;
    if (p.concordant_only && r[21] !== 1) continue;
    if (chr && r[1] !== chr) continue;
    if (goslim && !r[22].toLowerCase().includes(goslim)) continue;

    if (reqStages.length > 0) {
      let ok = true;
      for (const st of reqStages) {
        const si = IDX_TO_STAGE.indexOf(st);
        const dmrVal = r[9 + si] as number;
        const dmlVal = r[13 + si] as number;
        if (ftype === 'dmr' && dmrVal === 0) { ok = false; break; }
        if (ftype === 'dml' && dmlVal === 0) { ok = false; break; }
        if (ftype === 'any' && dmrVal === 0 && dmlVal === 0) { ok = false; break; }
      }
      if (!ok) continue;
    }

    if (q) {
      if (
        !r[0].toLowerCase().includes(q) &&
        !r[6].toLowerCase().includes(q) &&
        !r[8].toLowerCase().includes(q) &&
        !r[22].toLowerCase().includes(q)
      ) {
        continue;
      }
    }
    filtered.push(r);
  }

  const sortIdx = SORT_COL_IDX[p.sort_by || 'total_features'] ?? 20;
  const asc = p.sort_dir === 'asc';
  filtered.sort((a, b) => {
    const av = a[sortIdx];
    const bv = b[sortIdx];
    if (typeof av === 'number' && typeof bv === 'number') {
      return (asc ? av - bv : bv - av) || b[20] - a[20];
    }
    return (asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av))) || b[20] - a[20];
  });

  const pageSize = Math.min(Math.max(10, p.page_size || 25), 100);
  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, p.page || 1), pages);
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize);

  const items: ExplorerGene[] = slice.map((r) => ({
    gene_id: r[0],
    chr: r[1],
    start: r[2],
    end: r[3],
    strand: r[4],
    biotype: r[5],
    product: r[6],
    spid: r[7],
    gene_symbol: r[8],
    organism: '',
    zygote_dmr: r[9],
    larvae_dmr: r[10],
    egg_dmr: r[11],
    sperm_dmr: r[12],
    zygote_dml: r[13],
    larvae_dml: r[14],
    egg_dml: r[15],
    sperm_dml: r[16],
    n_stages_dmr: r[17],
    n_stages_dml: r[18],
    n_stages_any: r[19],
    total_features: r[20],
    has_shared_concordant: r[21],
    goslim_bp_terms: r[22],
  }));

  return { total, page, page_size: pageSize, pages, items };
}

export function formatBp(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function formatSpan(bp: number): string {
  if (bp >= 1_000_000) return `${(bp / 1_000_000).toFixed(2)} Mb`;
  if (bp >= 1_000) return `${(bp / 1_000).toFixed(1)} kb`;
  return `${Math.round(bp)} bp`;
}
