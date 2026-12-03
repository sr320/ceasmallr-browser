import type { Stage } from './types';

export type Treatment = 'Control' | 'Exposed';

export interface SampleAlignmentMeta {
  id: string;
  label: string;
  stage: Stage;
  treatment: Treatment;
  parentId?: string;
  coverageX?: number;
  bamUrl: string;
  baiUrl: string;
  bedgraph5xUrl?: string;
  bedgraph10xUrl?: string;
  covUrl: string;
}

const PARENT_BAM_BASE = 'https://gannet.fish.washington.edu/seashell/bu-mox/scrubbed/120321-cvBS';
const PARENT_COV_BASE =
  'https://gannet.fish.washington.edu/kdurkin1/ravenbackups/ceasmallr/data/bismark-methyl-extraction-parents';
const OFFSPRING_BAM_BASE =
  'https://gannet.fish.washington.edu/kdurkin1/ravenbackups/ceasmallr/output/02.10-bismark-deduplication';
const OFFSPRING_COV_BASE =
  'https://gannet.fish.washington.edu/kdurkin1/ravenbackups/ceasmallr/data/bismark-methyl-extraction';

const REPAIRED_OFFSPRING = new Set([
  'CF01-CM01-Zygote',
  'CF08-CM04-Larvae',
  'EF03-EM03-Zygote',
]);

function makeParent(
  id: string,
  treatment: Treatment,
  sex: 'F' | 'M',
  parentId: string
): SampleAlignmentMeta {
  const stage: Stage = sex === 'F' ? 'Egg' : 'Sperm';
  return {
    id,
    label: `${id} (${parentId})`,
    stage,
    treatment,
    parentId,
    bamUrl: `${PARENT_BAM_BASE}/${id}_R1_val_1_bismark_bt2_pe.deduplicated.sorted.bam`,
    baiUrl: `${PARENT_BAM_BASE}/${id}_R1_val_1_bismark_bt2_pe.deduplicated.sorted.bam.bai`,
    bedgraph5xUrl: `${PARENT_BAM_BASE}/${id}_R1_val_1_5x.bedgraph`,
    bedgraph10xUrl: `${PARENT_BAM_BASE}/${id}_R1_val_1_10x.bedgraph`,
    covUrl: `${PARENT_COV_BASE}/${id}_R1_val_1_bismark_bt2_pe.deduplicated.bismark.cov.gz`,
  };
}

function makeOffspring(
  id: string,
  stage: 'Zygote' | 'Larvae',
  treatment: Treatment,
  coverageX: number
): SampleAlignmentMeta {
  const trimSuffix = REPAIRED_OFFSPRING.has(id) ? 'fastp-trim.REPAIRED' : 'fastp-trim';
  return {
    id,
    label: id,
    stage,
    treatment,
    coverageX,
    bamUrl: `${OFFSPRING_BAM_BASE}/${id}_dedup.sorted.bam`,
    baiUrl: `${OFFSPRING_BAM_BASE}/${id}_dedup.sorted.bam.bai`,
    covUrl: `${OFFSPRING_COV_BASE}/${id}_R1_001.${trimSuffix}_bismark_bt2_pe.deduplicated.bismark.cov.gz`,
  };
}

export const SAMPLE_CATALOG: SampleAlignmentMeta[] = [
  // Parents — Egg (Female) Control (8) & Exposed (8)
  makeParent('54F', 'Control', 'F', 'CF01'),
  makeParent('53F', 'Control', 'F', 'CF02'),
  makeParent('44F', 'Control', 'F', 'CF03'),
  makeParent('76F', 'Control', 'F', 'CF04'),
  makeParent('16F', 'Control', 'F', 'CF05'),
  makeParent('39F', 'Control', 'F', 'CF06'),
  makeParent('52F', 'Control', 'F', 'CF07'),
  makeParent('19F', 'Control', 'F', 'CF08'),
  makeParent('50F', 'Exposed', 'F', 'EF01'),
  makeParent('22F', 'Exposed', 'F', 'EF02'),
  makeParent('41F', 'Exposed', 'F', 'EF03'),
  makeParent('77F', 'Exposed', 'F', 'EF04'),
  makeParent('36F', 'Exposed', 'F', 'EF05'),
  makeParent('3F', 'Exposed', 'F', 'EF06'),
  makeParent('29F', 'Exposed', 'F', 'EF07'),
  makeParent('35F', 'Exposed', 'F', 'EF08'),

  // Parents — Sperm (Male) Control (4) & Exposed (6)
  makeParent('7M', 'Control', 'M', 'CM01'),
  makeParent('6M', 'Control', 'M', 'CM02'),
  makeParent('13M', 'Control', 'M', 'CM04'),
  makeParent('64M', 'Control', 'M', 'CM05'),
  makeParent('59M', 'Exposed', 'M', 'EM01'),
  makeParent('9M', 'Exposed', 'M', 'EM02'),
  makeParent('48M', 'Exposed', 'M', 'EM03'),
  makeParent('23M', 'Exposed', 'M', 'EM04'),
  makeParent('12M', 'Exposed', 'M', 'EM05'),
  makeParent('31M', 'Exposed', 'M', 'EM06'),

  // Offspring — Zygote Control (8) & Exposed (6)
  makeOffspring('CF01-CM01-Zygote', 'Zygote', 'Control', 14.2),
  makeOffspring('CF02-CM02-Zygote', 'Zygote', 'Control', 30.0),
  makeOffspring('CF03-CM03-Zygote', 'Zygote', 'Control', 28.8),
  makeOffspring('CF04-CM04-Zygote', 'Zygote', 'Control', 18.5),
  makeOffspring('CF05-CM05-Zygote', 'Zygote', 'Control', 32.5),
  makeOffspring('CF06-CM01-Zygote', 'Zygote', 'Control', 36.9),
  makeOffspring('CF07-CM02-Zygote', 'Zygote', 'Control', 27.0),
  makeOffspring('CF08-CM03-Zygote', 'Zygote', 'Control', 29.5),
  makeOffspring('EF01-EM01-Zygote', 'Zygote', 'Exposed', 21.4),
  makeOffspring('EF02-EM02-Zygote', 'Zygote', 'Exposed', 25.6),
  makeOffspring('EF03-EM03-Zygote', 'Zygote', 'Exposed', 60.2),
  makeOffspring('EF04-EM04-Zygote', 'Zygote', 'Exposed', 32.7),
  makeOffspring('EF05-EM05-Zygote', 'Zygote', 'Exposed', 21.7),
  makeOffspring('EF07-EM01-Zygote', 'Zygote', 'Exposed', 33.7),

  // Offspring — Larvae Control (7) & Exposed (11)
  makeOffspring('CF01-CM02-Larvae', 'Larvae', 'Control', 31.3),
  makeOffspring('CF03-CM04-Larvae', 'Larvae', 'Control', 25.8),
  makeOffspring('CF03-CM05-Larvae', 'Larvae', 'Control', 21.7),
  makeOffspring('CF05-CM02-Larvae', 'Larvae', 'Control', 23.9),
  makeOffspring('CF06-CM02-Larvae', 'Larvae', 'Control', 22.1),
  makeOffspring('CF08-CM04-Larvae', 'Larvae', 'Control', 24.3),
  makeOffspring('CF08-CM05-Larvae', 'Larvae', 'Control', 27.9),
  makeOffspring('EF03-EM04-Larvae', 'Larvae', 'Exposed', 32.9),
  makeOffspring('EF03-EM05-Larvae', 'Larvae', 'Exposed', 25.6),
  makeOffspring('EF04-EM05-Larvae', 'Larvae', 'Exposed', 20.1),
  makeOffspring('EF05-EM01-Larvae', 'Larvae', 'Exposed', 17.4),
  makeOffspring('EF05-EM06-Larvae', 'Larvae', 'Exposed', 27.6),
  makeOffspring('EF06-EM01-Larvae', 'Larvae', 'Exposed', 25.1),
  makeOffspring('EF06-EM02-Larvae', 'Larvae', 'Exposed', 23.6),
  makeOffspring('EF06-EM06-Larvae', 'Larvae', 'Exposed', 35.5),
  makeOffspring('EF07-EM03-Larvae', 'Larvae', 'Exposed', 21.5),
  makeOffspring('EF08-EM03-Larvae', 'Larvae', 'Exposed', 22.8),
  makeOffspring('EF08-EM04-Larvae', 'Larvae', 'Exposed', 28.2),
];

export const SAMPLE_BY_ID: Record<string, SampleAlignmentMeta> = Object.fromEntries(
  SAMPLE_CATALOG.map((s) => [s.id, s])
);

/** Pick 2 Control + 2 Exposed representative samples for a stage */
export function defaultSamplesForStage(stage: Stage): string[] {
  const byStage = SAMPLE_CATALOG.filter((s) => s.stage === stage);
  const ctl = byStage.filter((s) => s.treatment === 'Control').slice(0, 2);
  const exp = byStage.filter((s) => s.treatment === 'Exposed').slice(0, 2);
  return [...ctl, ...exp].map((s) => s.id);
}

/** Pick 1 Control + 1 Exposed sample from every stage (Zygote, Larvae, Egg, Sperm) */
export function defaultSamplesAllStages(): string[] {
  const stages: Stage[] = ['Zygote', 'Larvae', 'Egg', 'Sperm'];
  const ids: string[] = [];
  for (const st of stages) {
    const byStage = SAMPLE_CATALOG.filter((s) => s.stage === st);
    const ctl = byStage.find((s) => s.treatment === 'Control');
    const exp = byStage.find((s) => s.treatment === 'Exposed');
    if (ctl) ids.push(ctl.id);
    if (exp) ids.push(exp.id);
  }
  return ids;
}
