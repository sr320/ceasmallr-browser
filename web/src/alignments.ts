import { BamFile } from '@gmod/bam';
import { BlobFile } from 'generic-filehandle2';

export interface CpGCall {
  pos: number; // 1-based genomic coordinate
  meth: boolean; // true = methylated ('Z'), false = unmethylated ('z')
}

export interface AlignedRead {
  id: string;
  name: string;
  start: number; // 1-based inclusive
  end: number; // 1-based inclusive
  strand: 1 | -1;
  mq: number;
  cigar: string;
  isPaired: boolean;
  isRead1: boolean;
  isRead2: boolean;
  xr: string; // Bismark read conversion state (CT / GA)
  xg: string; // Bismark genome conversion state (CT / GA)
  cpgCalls: CpGCall[];
  methCount: number;
  unmethCount: number;
}

export interface CpGSiteSummary {
  pos: number; // 1-based genomic coordinate
  meth: number;
  unmeth: number;
  depth: number;
  pct: number; // 0..100
}

export interface SampleAlignmentData {
  sampleId: string;
  chr: string;
  start: number;
  end: number;
  reads: AlignedRead[];
  totalReadsInWindow: number;
  truncated: boolean;
  cpgSummary: CpGSiteSummary[];
  coverageBins: Array<{ start: number; end: number; depth: number }>;
  maxDepth: number;
  meanMethPct: number | null;
}

export interface BedGraphPoint {
  chr: string;
  start: number; // 1-based inclusive
  end: number; // 1-based inclusive
  value: number; // 0..100 methylation % or score
  meth?: number;
  unmeth?: number;
}

export interface LocalBedGraphTrack {
  id: string;
  name: string;
  format: 'bedgraph' | 'bismark_cov';
  byChr: Map<string, BedGraphPoint[]>;
  totalPoints: number;
}

export interface LocalBamTrack {
  id: string;
  name: string;
  bamFile: BamFile;
}

const DEFAULT_PROXY_BASE = 'https://ceasmallr-gannet-proxy.roberts-sbr.workers.dev/?url=';
const STORAGE_PROXY_KEY = 'ceasmallr_bam_proxy_base';

export function getSavedProxyBase(): string {
  try {
    const v = localStorage.getItem(STORAGE_PROXY_KEY);
    // Migrate older default '/api/proxy?url=' automatically on static hosts
    if (v !== null && v !== '/api/proxy?url=') return v;
  } catch {
    // ignore
  }
  return DEFAULT_PROXY_BASE;
}

export function saveProxyBase(proxyBase: string): void {
  try {
    localStorage.setItem(STORAGE_PROXY_KEY, proxyBase.trim());
  } catch {
    // ignore
  }
}

export function buildProxiedUrl(rawUrl: string, proxyBase: string): string {
  const base = proxyBase.trim();
  if (!base) return rawUrl;
  return `${base}${encodeURIComponent(rawUrl)}`;
}

// Cache BamFile instances (which internally cache headers + BAI index + BGZF chunks)
const remoteBamCache = new Map<string, BamFile>();

function getRemoteBamFile(bamUrl: string, baiUrl: string, proxyBase: string): BamFile {
  const proxiedBam = buildProxiedUrl(bamUrl, proxyBase);
  const proxiedBai = buildProxiedUrl(baiUrl, proxyBase);
  const key = `${proxiedBam}|${proxiedBai}`;
  let bf = remoteBamCache.get(key);
  if (!bf) {
    bf = new BamFile({
      bamUrl: proxiedBam,
      baiUrl: proxiedBai,
    });
    remoteBamCache.set(key, bf);
  }
  return bf;
}

export function createLocalBamTrack(bamBlob: File, baiBlob: File): LocalBamTrack {
  const bamFile = new BamFile({
    bamFilehandle: new BlobFile(bamBlob),
    baiFilehandle: new BlobFile(baiBlob),
  });
  return {
    id: `local-bam-${bamBlob.name}-${Date.now()}`,
    name: bamBlob.name.replace(/\.bam$/i, ''),
    bamFile,
  };
}

/**
 * Walk a BAM CIGAR string and Bismark XM:Z methylation call string to extract
 * exact 1-based genomic coordinates of methylated ('Z') and unmethylated ('z') CpGs.
 */
function extractBismarkCpGs(
  start0: number,
  cigar: string,
  xm: string | undefined
): CpGCall[] {
  if (!xm || !cigar) return [];
  const calls: CpGCall[] = [];
  let refPos = start0; // 0-based
  let qPos = 0;
  let num = 0;

  for (let i = 0; i < cigar.length; i++) {
    const ch = cigar.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      num = num * 10 + (ch - 48);
      continue;
    }
    const op = cigar[i];
    if (op === 'M' || op === '=' || op === 'X') {
      for (let k = 0; k < num; k++) {
        if (qPos < xm.length) {
          const m = xm[qPos];
          if (m === 'Z') {
            calls.push({ pos: refPos + 1, meth: true });
          } else if (m === 'z') {
            calls.push({ pos: refPos + 1, meth: false });
          }
        }
        refPos++;
        qPos++;
      }
    } else if (op === 'I' || op === 'S') {
      qPos += num;
    } else if (op === 'D' || op === 'N') {
      refPos += num;
    }
    // H and P consume neither
    num = 0;
  }
  return calls;
}

export async function fetchBamWindow(
  bamFile: BamFile,
  sampleId: string,
  chr: string,
  start1: number,
  end1: number,
  maxReads = 600
): Promise<SampleAlignmentData> {
  const s0 = Math.max(0, Math.floor(start1) - 1);
  const e0 = Math.max(s0 + 1, Math.ceil(end1));

  const records = await bamFile.getRecordsForRange(chr, s0, e0);

  const reads: AlignedRead[] = [];
  const cpgMap = new Map<number, { meth: number; unmeth: number }>();

  // Coverage histogram (up to 160 bins across the window)
  const span = Math.max(1, end1 - start1 + 1);
  const nBins = Math.min(160, Math.max(20, Math.ceil(span / Math.max(1, Math.floor(span / 160)))));
  const binSize = span / nBins;
  const binCounts = new Int32Array(nBins);

  let validCount = 0;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.isSegmentUnmapped() || rec.isSecondary() || rec.isFailedQc() || rec.isDuplicate()) {
      continue;
    }
    validCount++;

    const rStart1 = rec.start + 1;
    const rEnd1 = Math.max(rStart1, rec.end);
    const cigar = rec.CIGAR || '';
    const xmRaw = rec.getTag('XM');
    const xm = typeof xmRaw === 'string' ? xmRaw : undefined;
    const xrRaw = rec.getTag('XR');
    const xgRaw = rec.getTag('XG');

    const cpgCalls = extractBismarkCpGs(rec.start, cigar, xm);

    // Aggregate per-CpG methylation across ALL valid reads (even if pileup is capped)
    let methCount = 0;
    let unmethCount = 0;
    for (let j = 0; j < cpgCalls.length; j++) {
      const c = cpgCalls[j];
      if (c.meth) methCount++;
      else unmethCount++;
      if (c.pos >= start1 && c.pos <= end1) {
        let entry = cpgMap.get(c.pos);
        if (!entry) {
          entry = { meth: 0, unmeth: 0 };
          cpgMap.set(c.pos, entry);
        }
        if (c.meth) entry.meth++;
        else entry.unmeth++;
      }
    }

    // Accumulate coverage bins
    const b0 = Math.max(0, Math.floor((rStart1 - start1) / binSize));
    const b1 = Math.min(nBins - 1, Math.floor((rEnd1 - start1) / binSize));
    for (let b = b0; b <= b1; b++) {
      binCounts[b]++;
    }

    if (reads.length < maxReads) {
      reads.push({
        id: `${sampleId}-${i}-${rec.start}`,
        name: rec.name || `read_${i}`,
        start: rStart1,
        end: rEnd1,
        strand: rec.strand,
        mq: rec.mq ?? 0,
        cigar,
        isPaired: rec.isPaired(),
        isRead1: rec.isRead1(),
        isRead2: rec.isRead2(),
        xr: typeof xrRaw === 'string' ? xrRaw : '',
        xg: typeof xgRaw === 'string' ? xgRaw : '',
        cpgCalls,
        methCount,
        unmethCount,
      });
    }
  }

  reads.sort((a, b) => a.start - b.start || a.end - b.end);

  const cpgSummary: CpGSiteSummary[] = Array.from(cpgMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([pos, v]) => {
      const depth = v.meth + v.unmeth;
      return {
        pos,
        meth: v.meth,
        unmeth: v.unmeth,
        depth,
        pct: depth > 0 ? (100 * v.meth) / depth : 0,
      };
    });

  let maxDepth = 0;
  const coverageBins = Array.from(binCounts, (depth, i) => {
    if (depth > maxDepth) maxDepth = depth;
    return {
      start: Math.round(start1 + i * binSize),
      end: Math.round(start1 + (i + 1) * binSize),
      depth,
    };
  });

  let totalMeth = 0;
  let totalCalls = 0;
  for (const s of cpgSummary) {
    totalMeth += s.meth;
    totalCalls += s.depth;
  }

  return {
    sampleId,
    chr,
    start: start1,
    end: end1,
    reads,
    totalReadsInWindow: validCount,
    truncated: validCount > maxReads,
    cpgSummary,
    coverageBins,
    maxDepth,
    meanMethPct: totalCalls > 0 ? (100 * totalMeth) / totalCalls : null,
  };
}

export async function fetchRemoteSampleAlignments(
  sampleId: string,
  bamUrl: string,
  baiUrl: string,
  chr: string,
  start1: number,
  end1: number,
  proxyBase: string,
  maxReads = 600
): Promise<SampleAlignmentData> {
  const bamFile = getRemoteBamFile(bamUrl, baiUrl, proxyBase);
  return fetchBamWindow(bamFile, sampleId, chr, start1, end1, maxReads);
}

/**
 * Parse a local .bedgraph, .cov, or .cov.gz file into a chromosome-indexed map.
 * Supports:
 * - Standard 4-column bedGraph: chr start(0-based) end value
 * - Bismark 6-column coverage: chr start(1-based) end pct meth unmeth
 */
export async function parseLocalBedGraphFile(file: File): Promise<LocalBedGraphTrack> {
  let text: string;
  if (file.name.toLowerCase().endsWith('.gz')) {
    const ds = new DecompressionStream('gzip');
    const decompressed = file.stream().pipeThrough(ds);
    text = await new Response(decompressed).text();
  } else {
    text = await file.text();
  }

  const byChr = new Map<string, BedGraphPoint[]>();
  let totalPoints = 0;
  let detectedFormat: 'bedgraph' | 'bismark_cov' = 'bedgraph';

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('track') || line.startsWith('browser')) {
      continue;
    }
    const cols = line.split(/\t|\s+/);
    if (cols.length < 4) continue;
    const chr = cols[0];
    const startRaw = Number(cols[1]);
    const endRaw = Number(cols[2]);
    const val = Number(cols[3]);
    if (Number.isNaN(startRaw) || Number.isNaN(endRaw) || Number.isNaN(val)) continue;

    let pt: BedGraphPoint;
    if (cols.length >= 6 && !Number.isNaN(Number(cols[4])) && !Number.isNaN(Number(cols[5]))) {
      detectedFormat = 'bismark_cov';
      pt = {
        chr,
        start: startRaw,
        end: endRaw,
        value: val,
        meth: Number(cols[4]),
        unmeth: Number(cols[5]),
      };
    } else {
      // Standard bedGraph is 0-based half-open; convert to 1-based inclusive
      pt = {
        chr,
        start: startRaw + 1,
        end: Math.max(startRaw + 1, endRaw),
        value: val <= 1 && val >= 0 ? val * 100 : val,
      };
    }

    let arr = byChr.get(chr);
    if (!arr) {
      arr = [];
      byChr.set(chr, arr);
    }
    arr.push(pt);
    totalPoints++;
  }

  // Sort each chromosome by start for fast binary-search window slicing
  for (const arr of byChr.values()) {
    arr.sort((a, b) => a.start - b.start);
  }

  return {
    id: `local-bg-${file.name}-${Date.now()}`,
    name: file.name.replace(/\.(bedgraph|bg|cov\.gz|cov|txt)$/i, ''),
    format: detectedFormat,
    byChr,
    totalPoints,
  };
}

export function sliceBedGraphWindow(
  track: LocalBedGraphTrack,
  chr: string,
  start1: number,
  end1: number
): BedGraphPoint[] {
  const arr = track.byChr.get(chr);
  if (!arr || arr.length === 0) return [];

  // Binary search first element with end >= start1 (approximate by start)
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].end < start1) lo = mid + 1;
    else hi = mid;
  }

  const out: BedGraphPoint[] = [];
  for (let i = Math.max(0, lo - 2); i < arr.length; i++) {
    const p = arr[i];
    if (p.start > end1) break;
    if (p.end >= start1) out.push(p);
  }
  return out;
}
