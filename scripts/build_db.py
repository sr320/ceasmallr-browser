#!/usr/bin/env python3
"""
Build the indexed SQLite database for the C. virginica (ceasmallr) Methylation Browser
from raw data downloaded from https://github.com/shedurkin/ceasmallr.
"""

import bisect
import csv
import gzip
import json
import os
import re
import sqlite3
import sys
import time
import urllib.parse
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(ROOT, "data", "raw")
DB_PATH = os.path.join(ROOT, "data", "ceasmallr.db")

STAGES = [
    ("Zygote", "zygote_DML.bed", "zygote_DMR.bed"),
    ("Larvae", "larvae_DML.bed", "larvae_DMR.bed"),
    ("Egg", "female_DML.bed", "female_DMR.bed"),
    ("Sperm", "male_DML.bed", "male_DMR.bed"),
]

SHARED_DML_SETS = [
    ("zygote_sperm", "Zygote × Sperm", "shared_zygote_sperm_DML.bed"),
    ("zygote_egg", "Zygote × Egg", "shared_zygote_egg_DML.bed"),
    ("zygote_parents", "Parents × Zygote", "shared_zygote_parents_DML.bed"),
    ("larvae_sperm", "Larvae × Sperm", "shared_larvae_sperm_DML.bed"),
    ("larvae_egg", "Larvae × Egg", "shared_larvae_egg_DML.bed"),
    ("larvae_parents", "Parents × Larvae", "shared_larvae_parents_DML.bed"),
    ("egg_offspring", "Offspring × Egg", "shared_egg_offspring_DML.bed"),
    ("sperm_offspring", "Offspring × Sperm", "shared_sperm_offspring_DML.bed"),
]

SHARED_DMR_SETS = [
    ("zygote_sperm", "Zygote × Sperm", "shared_zygote_sperm_DMR.bed"),
    ("zygote_egg", "Zygote × Egg", "shared_zygote_egg_DMR.bed"),
    ("parents_zygote", "Parents × Zygote", "shared_parents_zygote_DMR.bed"),
    ("larvae_sperm", "Larvae × Sperm", "shared_larvae_sperm_DMR.bed"),
    ("larvae_egg", "Larvae × Egg", "shared_larvae_egg_DMR.bed"),
    ("parents_larvae", "Parents × Larvae", "shared_parents_larvae_DMR.bed"),
    ("offspring_egg", "Offspring × Egg", "shared_offspring_egg_DMR.bed"),
    ("offspring_sperm", "Offspring × Sperm", "shared_offspring_sperm_DMR.bed"),
    ("parents_offspring", "All 4 Stages", "shared_parents_offspring_DMR.bed"),
]


def parse_gff_attrs(attr_str):
    attrs = {}
    for part in attr_str.strip().split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            attrs[k] = urllib.parse.unquote(v)
    return attrs


def merge_intervals(intervals):
    if not intervals:
        return []
    intervals.sort()
    merged = [list(intervals[0])]
    for s, e in intervals[1:]:
        if s <= merged[-1][1] + 1:
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])
    return [(s, e) for s, e in merged]


def main():
    t0 = time.time()
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA journal_mode=OFF")
    conn.execute("PRAGMA synchronous=OFF")
    cur = conn.cursor()

    cur.executescript("""
        CREATE TABLE chromosomes (
            chr TEXT PRIMARY KEY,
            length INTEGER NOT NULL,
            order_idx INTEGER NOT NULL
        );

        CREATE TABLE genes (
            gene_id TEXT PRIMARY KEY,
            ncbi_gene_id TEXT,
            chr TEXT NOT NULL,
            start INTEGER NOT NULL,
            end INTEGER NOT NULL,
            strand TEXT NOT NULL,
            biotype TEXT,
            product TEXT,
            spid TEXT,
            pident REAL,
            evalue REAL,
            entry_name TEXT,
            protein_names TEXT,
            gene_symbol TEXT,
            organism TEXT,
            go_bp TEXT,
            go_cc TEXT,
            go_mf TEXT,
            go_ids TEXT,
            goslim_bp_ids TEXT,
            goslim_bp_terms TEXT,
            zygote_dml INTEGER DEFAULT 0,
            larvae_dml INTEGER DEFAULT 0,
            egg_dml INTEGER DEFAULT 0,
            sperm_dml INTEGER DEFAULT 0,
            zygote_dmr INTEGER DEFAULT 0,
            larvae_dmr INTEGER DEFAULT 0,
            egg_dmr INTEGER DEFAULT 0,
            sperm_dmr INTEGER DEFAULT 0,
            n_stages_dmr INTEGER DEFAULT 0,
            n_stages_dml INTEGER DEFAULT 0,
            n_stages_any INTEGER DEFAULT 0,
            has_shared_concordant INTEGER DEFAULT 0,
            total_features INTEGER DEFAULT 0
        );

        CREATE TABLE exons (
            gene_id TEXT NOT NULL,
            chr TEXT NOT NULL,
            start INTEGER NOT NULL,
            end INTEGER NOT NULL
        );

        CREATE TABLE features (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            stage TEXT NOT NULL,
            type TEXT NOT NULL,
            chr TEXT NOT NULL,
            start INTEGER NOT NULL,
            end INTEGER NOT NULL,
            width INTEGER NOT NULL,
            diff REAL NOT NULL,
            gene_id TEXT,
            context TEXT
        );

        CREATE TABLE shared_overlaps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            set_key TEXT NOT NULL,
            set_label TEXT NOT NULL,
            type TEXT NOT NULL,
            chr TEXT NOT NULL,
            start INTEGER NOT NULL,
            end INTEGER NOT NULL,
            concordant INTEGER NOT NULL,
            details TEXT,
            scores_json TEXT
        );

        CREATE TABLE chr_bins (
            chr TEXT NOT NULL,
            bin_start INTEGER NOT NULL,
            bin_end INTEGER NOT NULL,
            stage TEXT NOT NULL,
            dml_hyper INTEGER DEFAULT 0,
            dml_hypo INTEGER DEFAULT 0,
            dmr_hyper INTEGER DEFAULT 0,
            dmr_hypo INTEGER DEFAULT 0,
            mean_dmr_diff REAL DEFAULT 0
        );

        CREATE TABLE goslim_counts (
            set_name TEXT NOT NULL,
            goslim_term TEXT NOT NULL,
            n_genes INTEGER NOT NULL
        );

        CREATE TABLE overlap_summaries (
            kind TEXT NOT NULL,
            label TEXT NOT NULL,
            sets TEXT NOT NULL,
            n_any_overlap INTEGER,
            n_pass INTEGER,
            n_pass_concord INTEGER,
            pct_concordant REAL,
            n_off_dmrs INTEGER,
            n_par_dmrs INTEGER,
            pct_off_shared REAL
        );

        CREATE TABLE methylation_bins (
            chr TEXT NOT NULL,
            pos INTEGER NOT NULL,
            stage TEXT NOT NULL,
            ctl_meth REAL NOT NULL,
            exp_meth REAL NOT NULL
        );
    """)

    # 1. Chromosomes
    print("Loading chromosomes...")
    chrom_lengths = {}
    with open(os.path.join(RAW_DIR, "Cvirginica_v300.fa.fai")) as f:
        for idx, line in enumerate(f):
            parts = line.strip().split("\t")
            if len(parts) >= 2:
                chrom, length = parts[0], int(parts[1])
                chrom_lengths[chrom] = length
                cur.execute(
                    "INSERT INTO chromosomes (chr, length, order_idx) VALUES (?, ?, ?)",
                    (chrom, length, idx),
                )

    # 2. Functional annotations (SwissProt + GO)
    print("Loading functional annotations...")
    annot_map = {}
    with open(os.path.join(RAW_DIR, "Cvirginica_gene_annotation.tsv"), newline="") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            gid = row["gene_id"]
            if gid not in annot_map:
                # Extract primary symbol from gene_names
                gnames = (row.get("gene_names") or "").strip()
                symbol = gnames.split()[0] if gnames else ""
                try:
                    pident = float(row["pident"]) if row.get("pident") else None
                except ValueError:
                    pident = None
                try:
                    evalue = float(row["evalue"]) if row.get("evalue") else None
                except ValueError:
                    evalue = None
                annot_map[gid] = {
                    "spid": row.get("SPID") or "",
                    "pident": pident,
                    "evalue": evalue,
                    "entry_name": row.get("entry_name") or "",
                    "protein_names": row.get("protein_names") or "",
                    "gene_symbol": symbol,
                    "organism": row.get("organism") or "",
                    "go_bp": row.get("GO_BP") or "",
                    "go_cc": row.get("GO_CC") or "",
                    "go_mf": row.get("GO_MF") or "",
                    "go_ids": row.get("GO_IDs") or "",
                    "goslim_bp_ids": row.get("GOslim_BP_IDs") or "",
                    "goslim_bp_terms": row.get("GOslim_BP_terms") or "",
                }

    # 3. Parse GFF for genes, products, and collapsed exons
    print("Parsing GFF3 (genes & exons)...")
    genes = {}  # gene_id -> dict
    gene_exons = defaultdict(list)  # gene_id -> [(start, end)]
    gene_products = {}  # gene_id -> product

    with gzip.open(
        os.path.join(RAW_DIR, "GCF_002022765.2_C_virginica-3.0_genomic.gff.gz"),
        "rt",
        encoding="utf-8",
    ) as f:
        for line in f:
            if not line or line.startswith("#"):
                continue
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 9:
                continue
            chrom, _, ftype, start_s, end_s, _, strand, _, attr_s = parts
            if ftype not in ("gene", "mRNA", "lnc_RNA", "exon", "CDS"):
                continue
            attrs = parse_gff_attrs(attr_s)
            gid = attrs.get("gene") or attrs.get("Name")
            if not gid:
                continue
            start, end = int(start_s), int(end_s)
            if ftype == "gene":
                dbxref = attrs.get("Dbxref", "")
                m = re.search(r"GeneID:(\d+)", dbxref)
                ncbi_id = m.group(1) if m else ""
                biotype = attrs.get("gene_biotype", "")
                if gid not in genes:
                    genes[gid] = {
                        "gene_id": gid,
                        "ncbi_gene_id": ncbi_id,
                        "chr": chrom,
                        "start": start,
                        "end": end,
                        "strand": strand,
                        "biotype": biotype,
                    }
            elif ftype in ("mRNA", "lnc_RNA", "CDS"):
                prod = attrs.get("product")
                if prod and gid not in gene_products:
                    # strip ", transcript variant X1" for cleaner display
                    prod_clean = re.sub(r",?\s*transcript variant\s+\S+$", "", prod)
                    gene_products[gid] = prod_clean
            elif ftype == "exon":
                gene_exons[gid].append((start, end))
                prod = attrs.get("product")
                if prod and gid not in gene_products:
                    prod_clean = re.sub(r",?\s*transcript variant\s+\S+$", "", prod)
                    gene_products[gid] = prod_clean

    print(f"  Parsed {len(genes):,} genes, collapsing exons...")

    # Build per-chromosome sorted gene intervals (body + 2kb upstream promoter)
    # for fast feature-to-gene annotation
    chr_genes = defaultdict(list)  # chr -> list of (ext_start, ext_end, body_start, body_end, strand, gene_id)
    for gid, g in genes.items():
        if g["strand"] == "+":
            ext_start = max(1, g["start"] - 2000)
            ext_end = g["end"]
        else:
            ext_start = g["start"]
            ext_end = g["end"] + 2000
        chr_genes[g["chr"]].append((ext_start, ext_end, g["start"], g["end"], g["strand"], gid))

    chr_gene_starts = {}
    chr_gene_max_end = {}
    for chrom, glist in chr_genes.items():
        glist.sort(key=lambda x: x[0])
        chr_gene_starts[chrom] = [x[0] for x in glist]
        max_ends = []
        m = 0
        for x in glist:
            if x[1] > m:
                m = x[1]
            max_ends.append(m)
        chr_gene_max_end[chrom] = max_ends

    def find_overlapping_genes(chrom, fstart, fend):
        """Return list of (gene_id, context) overlapping [fstart, fend] in body or 2kb promoter."""
        glist = chr_genes.get(chrom)
        if not glist:
            return []
        starts = chr_gene_starts[chrom]
        max_ends = chr_gene_max_end[chrom]
        # rightmost gene with ext_start <= fend
        hi = bisect.bisect_right(starts, fend) - 1
        hits = []
        i = hi
        while i >= 0 and max_ends[i] >= fstart:
            ext_s, ext_e, body_s, body_e, strand, gid = glist[i]
            if ext_e >= fstart and ext_s <= fend:
                if body_s <= fend and body_e >= fstart:
                    ctx = "gene body"
                else:
                    ctx = "promoter"
                hits.append((gid, ctx))
            i -= 1
        return hits

    # Counters per gene
    gene_counts = defaultdict(lambda: {
        "Zygote_DML": 0, "Larvae_DML": 0, "Egg_DML": 0, "Sperm_DML": 0,
        "Zygote_DMR": 0, "Larvae_DMR": 0, "Egg_DMR": 0, "Sperm_DMR": 0,
        "has_shared_concordant": 0,
    })

    # 4. Load DMLs and DMRs + compute chromosome 500kb bins
    BIN_SIZE = 500_000
    bin_stats = defaultdict(lambda: [0, 0, 0, 0, 0.0, 0])  # dml_hi, dml_lo, dmr_hi, dmr_lo, dmr_diff_sum, dmr_n

    feature_rows = []
    print("Loading DMLs and DMRs...")
    for stage, dml_file, dmr_file in STAGES:
        for ftype, fname in (("DML", dml_file), ("DMR", dmr_file)):
            path = os.path.join(RAW_DIR, fname)
            count = 0
            with open(path) as f:
                for line in f:
                    if not line.strip():
                        continue
                    parts = line.strip().split("\t")
                    if len(parts) < 4:
                        continue
                    chrom = parts[0]
                    start = int(float(parts[1]))
                    end = int(float(parts[2]))
                    diff = float(parts[3])
                    width = max(1, end - start)
                    hits = find_overlapping_genes(chrom, start, end)
                    if hits:
                        # Prefer gene body over promoter for primary annotation
                        hits.sort(key=lambda h: (0 if h[1] == "gene body" else 1, h[0]))
                        primary_gid, primary_ctx = hits[0]
                        seen_g = set()
                        for gid, _ in hits:
                            if gid not in seen_g:
                                gene_counts[gid][f"{stage}_{ftype}"] += 1
                                seen_g.add(gid)
                    else:
                        primary_gid, primary_ctx = "", "intergenic"

                    feature_rows.append((stage, ftype, chrom, start, end, width, diff, primary_gid, primary_ctx))
                    count += 1

                    # Bin stats
                    b_idx = start // BIN_SIZE
                    bkey = (chrom, b_idx, stage)
                    bs = bin_stats[bkey]
                    if ftype == "DML":
                        if diff >= 0:
                            bs[0] += 1
                        else:
                            bs[1] += 1
                    else:
                        if diff >= 0:
                            bs[2] += 1
                        else:
                            bs[3] += 1
                        bs[4] += diff
                        bs[5] += 1
            print(f"  {stage} {ftype}: {count:,}")

    cur.executemany(
        "INSERT INTO features (stage, type, chr, start, end, width, diff, gene_id, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        feature_rows,
    )

    # Insert chr_bins
    chr_bin_rows = []
    for (chrom, b_idx, stage), bs in bin_stats.items():
        b_start = b_idx * BIN_SIZE
        b_end = min(chrom_lengths.get(chrom, b_start + BIN_SIZE), b_start + BIN_SIZE)
        mean_diff = bs[4] / bs[5] if bs[5] > 0 else 0.0
        chr_bin_rows.append((chrom, b_start, b_end, stage, bs[0], bs[1], bs[2], bs[3], round(mean_diff, 4)))
    cur.executemany(
        "INSERT INTO chr_bins (chr, bin_start, bin_end, stage, dml_hyper, dml_hypo, dmr_hyper, dmr_hypo, mean_dmr_diff) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        chr_bin_rows,
    )

    # 5. Load Shared Overlaps (DML & DMR)
    print("Loading shared parent-offspring overlaps...")
    shared_rows = []
    for set_key, set_label, fname in SHARED_DML_SETS:
        path = os.path.join(RAW_DIR, fname)
        with open(path, newline="") as f:
            reader = csv.DictReader(f, delimiter="\t")
            for row in reader:
                chrom = row["chr"]
                start = int(float(row["start"]))
                end = int(float(row["end"]))
                scores = {}
                vals = []
                for k, v in row.items():
                    if k not in ("chr", "start", "end") and v not in (None, ""):
                        fv = float(v)
                        scores[k] = round(fv, 4)
                        vals.append(fv)
                concordant = 1 if (all(v > 0 for v in vals) or all(v < 0 for v in vals)) else 0
                details = ", ".join(f"{k}={v:+.3f}" for k, v in scores.items())
                shared_rows.append((set_key, set_label, "DML", chrom, start, end, concordant, details, json.dumps(scores)))
                if concordant:
                    for gid, _ in find_overlapping_genes(chrom, start, end):
                        gene_counts[gid]["has_shared_concordant"] = 1

    for set_key, set_label, fname in SHARED_DMR_SETS:
        path = os.path.join(RAW_DIR, fname)
        with open(path, newline="") as f:
            reader = csv.DictReader(f, delimiter="\t")
            for row in reader:
                chrom = row["chr"]
                start = int(float(row["start"]))
                end = int(float(row["end"]))
                concordant = 1 if str(row.get("concordant", "")).upper() == "TRUE" else 0
                ov_bp = row.get("overlap_bp", "")
                ov_cg = row.get("overlap_nCG", "")
                scores = {}
                for k, v in row.items():
                    if k.endswith("_score") and v not in (None, ""):
                        scores[k.replace("_score", "")] = round(float(v), 4)
                score_str = ", ".join(f"{k}={v:+.3f}" for k, v in scores.items())
                details = f"{ov_bp} bp, {ov_cg} CpGs | {score_str}"
                shared_rows.append((set_key, set_label, "DMR", chrom, start, end, concordant, details, json.dumps(scores)))
                if concordant:
                    for gid, _ in find_overlapping_genes(chrom, start, end):
                        gene_counts[gid]["has_shared_concordant"] = 1

    cur.executemany(
        "INSERT INTO shared_overlaps (set_key, set_label, type, chr, start, end, concordant, details, scores_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        shared_rows,
    )
    print(f"  Loaded {len(shared_rows):,} shared overlap records.")

    # 6. Insert genes and collapsed exons
    print("Inserting genes and collapsed exons...")
    gene_rows = []
    exon_rows = []
    for gid, g in genes.items():
        an = annot_map.get(gid, {})
        gc = gene_counts[gid]
        n_dmr = sum(1 for st in ("Zygote", "Larvae", "Egg", "Sperm") if gc[f"{st}_DMR"] > 0)
        n_dml = sum(1 for st in ("Zygote", "Larvae", "Egg", "Sperm") if gc[f"{st}_DML"] > 0)
        n_any = sum(1 for st in ("Zygote", "Larvae", "Egg", "Sperm") if (gc[f"{st}_DMR"] > 0 or gc[f"{st}_DML"] > 0))
        total_f = sum(gc[f"{st}_{ft}"] for st in ("Zygote", "Larvae", "Egg", "Sperm") for ft in ("DML", "DMR"))

        gene_rows.append((
            gid,
            g["ncbi_gene_id"],
            g["chr"],
            g["start"],
            g["end"],
            g["strand"],
            g["biotype"],
            gene_products.get(gid, ""),
            an.get("spid", ""),
            an.get("pident"),
            an.get("evalue"),
            an.get("entry_name", ""),
            an.get("protein_names", ""),
            an.get("gene_symbol", ""),
            an.get("organism", ""),
            an.get("go_bp", ""),
            an.get("go_cc", ""),
            an.get("go_mf", ""),
            an.get("go_ids", ""),
            an.get("goslim_bp_ids", ""),
            an.get("goslim_bp_terms", ""),
            gc["Zygote_DML"],
            gc["Larvae_DML"],
            gc["Egg_DML"],
            gc["Sperm_DML"],
            gc["Zygote_DMR"],
            gc["Larvae_DMR"],
            gc["Egg_DMR"],
            gc["Sperm_DMR"],
            n_dmr,
            n_dml,
            n_any,
            gc["has_shared_concordant"],
            total_f,
        ))
        merged = merge_intervals(gene_exons.get(gid, []))
        for es, ee in merged:
            exon_rows.append((gid, g["chr"], es, ee))

    cur.executemany(
        """INSERT INTO genes VALUES (
            ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,
            ?,?,?,?,?,?,?,?,?,?,?,?,?
        )""",
        gene_rows,
    )
    cur.executemany("INSERT INTO exons (gene_id, chr, start, end) VALUES (?, ?, ?, ?)", exon_rows)
    print(f"  Inserted {len(gene_rows):,} genes and {len(exon_rows):,} collapsed exons.")

    # 7. GOslim counts
    with open(os.path.join(RAW_DIR, "GOslim_BP_counts_by_set.tsv"), newline="") as f:
        reader = csv.DictReader(f, delimiter="\t")
        rows = [(r["set"], r["GOslim_term"], int(r["n_genes"])) for r in reader]
        cur.executemany("INSERT INTO goslim_counts VALUES (?, ?, ?)", rows)

    # 8. Overlap summaries
    with open(os.path.join(RAW_DIR, "DMR_overlap_summary.tsv"), newline="") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for r in reader:
            label = f"{r['off_name']} × {r['par_name']}"
            cur.execute(
                "INSERT INTO overlap_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    "pairwise",
                    label,
                    label,
                    int(r["n_any_overlap"]),
                    int(r["n_pass"]),
                    int(r["n_pass_concord"]),
                    round(float(r["pct_concordant"]), 2),
                    int(r["n_off_DMRs"]),
                    int(r["n_par_DMRs"]),
                    round(float(r["pct_off_DMRs_shared"]), 2),
                ),
            )
    with open(os.path.join(RAW_DIR, "DMR_multi_overlap_summary.tsv"), newline="") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for r in reader:
            cur.execute(
                "INSERT INTO overlap_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    "multi",
                    r["comparison"],
                    r["sets"].replace(" x ", " × "),
                    int(r["n_any_overlap"]),
                    int(r["n_pass"]),
                    int(r["n_pass_concord"]),
                    round(float(r["pct_concordant"]), 2),
                    None,
                    None,
                    None,
                ),
            )

    # 9. Indexes
    print("Creating indexes...")
    cur.executescript("""
        CREATE INDEX idx_genes_chr_pos ON genes(chr, start, end);
        CREATE INDEX idx_genes_total ON genes(total_features DESC);
        CREATE INDEX idx_genes_symbol ON genes(gene_symbol);
        CREATE INDEX idx_exons_chr_pos ON exons(chr, start, end);
        CREATE INDEX idx_exons_gene ON exons(gene_id);
        CREATE INDEX idx_features_chr_pos ON features(chr, start, end);
        CREATE INDEX idx_features_stage_type ON features(stage, type);
        CREATE INDEX idx_shared_chr_pos ON shared_overlaps(chr, start, end);
        CREATE INDEX idx_chr_bins ON chr_bins(chr, stage, bin_start);
        CREATE INDEX idx_meth_bins ON methylation_bins(chr, stage, pos);
    """)

    conn.commit()
    conn.close()
    elapsed = time.time() - t0
    size_mb = os.path.getsize(DB_PATH) / (1024 * 1024)
    print(f"Done in {elapsed:.1f}s! Database: {DB_PATH} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
