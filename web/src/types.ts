export type Stage = 'Zygote' | 'Larvae' | 'Egg' | 'Sperm';

export const ALL_STAGES: Stage[] = ['Zygote', 'Larvae', 'Egg', 'Sperm'];

export const STAGE_COLORS: Record<Stage, string> = {
  Zygote: '#7c3aed', // violet
  Larvae: '#0d9488', // teal
  Egg: '#db2777',    // rose/magenta
  Sperm: '#0284c7',  // ocean blue
};

export const STAGE_BG: Record<Stage, string> = {
  Zygote: 'bg-violet-50 text-violet-800 border-violet-200',
  Larvae: 'bg-teal-50 text-teal-800 border-teal-200',
  Egg: 'bg-pink-50 text-pink-800 border-pink-200',
  Sperm: 'bg-sky-50 text-sky-800 border-sky-200',
};

export interface Chromosome {
  chr: string;
  length: number;
  order_idx: number;
}

export interface MetaResponse {
  chromosomes: Chromosome[];
  feature_counts: Array<{
    stage: Stage;
    type: 'DML' | 'DMR';
    total: number;
    hyper: number;
    hypo: number;
  }>;
  total_genes: number;
  dm_genes: number;
  has_meth_bins: boolean;
  sample_counts: Array<{
    stage: Stage;
    control: number;
    exposed: number;
    total: number;
  }>;
}

export interface GeneSearchHit {
  gene_id: string;
  chr: string;
  start: number;
  end: number;
  strand: string;
  product: string;
  gene_symbol: string;
  spid: string;
  total_features: number;
  n_stages_dmr: number;
  n_stages_any: number;
}

export interface GoTerm {
  id: string;
  name: string;
}

export interface GeneDetail {
  gene_id: string;
  ncbi_gene_id: string;
  chr: string;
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
  go_bp_list: GoTerm[];
  go_mf_list: GoTerm[];
  go_cc_list: GoTerm[];
  goslim_bp_list: string[];
  zygote_dml: number;
  larvae_dml: number;
  egg_dml: number;
  sperm_dml: number;
  zygote_dmr: number;
  larvae_dmr: number;
  egg_dmr: number;
  sperm_dmr: number;
  n_stages_dmr: number;
  n_stages_dml: number;
  n_stages_any: number;
  has_shared_concordant: number;
  total_features: number;
  shared_total: number;
  shared_concordant: number;
  exons: Array<{ start: number; end: number }>;
}

export interface RegionGene {
  gene_id: string;
  ncbi_gene_id: string;
  chr: string;
  start: number;
  end: number;
  strand: string;
  biotype: string;
  product: string;
  spid: string;
  gene_symbol: string;
  zygote_dml: number;
  larvae_dml: number;
  egg_dml: number;
  sperm_dml: number;
  zygote_dmr: number;
  larvae_dmr: number;
  egg_dmr: number;
  sperm_dmr: number;
  n_stages_dmr: number;
  total_features: number;
  has_shared_concordant: number;
  exons: Array<[number, number]>;
}

export interface MethFeature {
  id: number;
  stage: Stage;
  type: 'DML' | 'DMR';
  chr: string;
  start: number;
  end: number;
  width: number;
  diff: number;
  gene_id: string;
  context: string;
}

export interface SharedOverlap {
  id: number;
  set_key: string;
  set_label: string;
  type: 'DML' | 'DMR';
  chr: string;
  start: number;
  end: number;
  concordant: boolean;
  details: string;
  scores: Record<string, number>;
}

export interface MethBin {
  pos: number;
  stage: Stage;
  ctl_meth: number;
  exp_meth: number;
}

export interface RegionResponse {
  chr: string;
  chr_length: number;
  start: number;
  end: number;
  width: number;
  genes: RegionGene[];
  dmrs: MethFeature[];
  dmls: MethFeature[];
  dml_total: number;
  dml_downsampled: boolean;
  shared: SharedOverlap[];
  meth_bins: MethBin[];
}

export interface ExplorerGene {
  gene_id: string;
  chr: string;
  start: number;
  end: number;
  strand: string;
  biotype: string;
  product: string;
  spid: string;
  gene_symbol: string;
  organism: string;
  zygote_dmr: number;
  larvae_dmr: number;
  egg_dmr: number;
  sperm_dmr: number;
  zygote_dml: number;
  larvae_dml: number;
  egg_dml: number;
  sperm_dml: number;
  n_stages_dmr: number;
  n_stages_dml: number;
  n_stages_any: number;
  total_features: number;
  has_shared_concordant: number;
  goslim_bp_terms: string;
}

export interface ExplorerResponse {
  total: number;
  page: number;
  page_size: number;
  pages: number;
  items: ExplorerGene[];
}

export interface OverviewResponse {
  chromosomes: Chromosome[];
  chr_bins: Array<{
    chr: string;
    bin_start: number;
    bin_end: number;
    stage: Stage;
    dml_hyper: number;
    dml_hypo: number;
    dmr_hyper: number;
    dmr_hypo: number;
    mean_dmr_diff: number;
  }>;
  stage_context: Array<{
    stage: Stage;
    type: 'DML' | 'DMR';
    context: string;
    count: number;
    hyper: number;
    hypo: number;
  }>;
  overlap_summaries: Array<{
    kind: 'pairwise' | 'multi';
    label: string;
    sets: string;
    n_any_overlap: number;
    n_pass: number;
    n_pass_concord: number;
    pct_concordant: number;
    n_off_dmrs: number | null;
    n_par_dmrs: number | null;
    pct_off_shared: number | null;
  }>;
  shared_dml_stats: Array<{
    set_key: string;
    set_label: string;
    total: number;
    concordant: number;
  }>;
  goslim_counts: Array<{
    set_name: string;
    goslim_term: string;
    n_genes: number;
  }>;
  goslim_terms: string[];
}
