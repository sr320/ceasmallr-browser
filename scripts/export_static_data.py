#!/usr/bin/env python3
"""
Export the indexed SQLite database (data/ceasmallr.db) into compact,
chromosome-sharded static JSON files in web/public/data/ for 100% static
GitHub Pages hosting (no backend server required).
"""

import json
import os
import re
import sqlite3
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(ROOT, "data", "ceasmallr.db")
OUT_DIR = os.path.join(ROOT, "web", "public", "data")
CHR_DIR = os.path.join(OUT_DIR, "chr")

STAGE_TO_IDX = {"Zygote": 0, "Larvae": 1, "Egg": 2, "Sperm": 3}
CTX_TO_IDX = {"gene body": 0, "promoter": 1, "intergenic": 2}

SAMPLE_COUNTS = [
    {"stage": "Egg", "control": 8, "exposed": 8, "total": 16},
    {"stage": "Sperm", "control": 4, "exposed": 6, "total": 10},
    {"stage": "Zygote", "control": 7, "exposed": 4, "total": 11},
    {"stage": "Larvae", "control": 5, "exposed": 11, "total": 16},
]


def write_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    return os.path.getsize(path)


def main():
    t0 = time.time()
    os.makedirs(CHR_DIR, exist_ok=True)

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    # 1. meta.json
    chroms = [dict(r) for r in conn.execute("SELECT chr, length, order_idx FROM chromosomes ORDER BY order_idx")]
    feature_counts = [
        dict(r)
        for r in conn.execute(
            """SELECT stage, type,
                      COUNT(*) AS total,
                      SUM(CASE WHEN diff >= 0 THEN 1 ELSE 0 END) AS hyper,
                      SUM(CASE WHEN diff < 0 THEN 1 ELSE 0 END) AS hypo
               FROM features GROUP BY stage, type"""
        )
    ]
    total_genes = conn.execute("SELECT COUNT(*) FROM genes").fetchone()[0]
    dm_genes = conn.execute("SELECT COUNT(*) FROM genes WHERE total_features > 0").fetchone()[0]
    meta = {
        "chromosomes": chroms,
        "feature_counts": feature_counts,
        "total_genes": total_genes,
        "dm_genes": dm_genes,
        "has_meth_bins": False,
        "sample_counts": SAMPLE_COUNTS,
    }
    sz = write_json(os.path.join(OUT_DIR, "meta.json"), meta)
    print(f"meta.json: {sz / 1024:.1f} KB")

    # 2. overview.json
    chr_bins = [
        [
            r["chr"],
            r["bin_start"],
            r["bin_end"],
            STAGE_TO_IDX[r["stage"]],
            r["dml_hyper"],
            r["dml_hypo"],
            r["dmr_hyper"],
            r["dmr_hypo"],
            r["mean_dmr_diff"],
        ]
        for r in conn.execute(
            """SELECT chr, bin_start, bin_end, stage, dml_hyper, dml_hypo, dmr_hyper, dmr_hypo, mean_dmr_diff
               FROM chr_bins ORDER BY chr, bin_start"""
        )
    ]
    stage_context = [
        dict(r)
        for r in conn.execute(
            """SELECT stage, type, context,
                      COUNT(*) AS count,
                      SUM(CASE WHEN diff >= 0 THEN 1 ELSE 0 END) AS hyper,
                      SUM(CASE WHEN diff < 0 THEN 1 ELSE 0 END) AS hypo
               FROM features GROUP BY stage, type, context"""
        )
    ]
    overlap_summaries = [dict(r) for r in conn.execute("SELECT * FROM overlap_summaries")]
    shared_dml_stats = [
        dict(r)
        for r in conn.execute(
            """SELECT set_key, set_label, COUNT(*) AS total, SUM(concordant) AS concordant
               FROM shared_overlaps WHERE type = 'DML'
               GROUP BY set_key, set_label ORDER BY total DESC"""
        )
    ]
    goslim_counts = [
        dict(r)
        for r in conn.execute("SELECT set_name, goslim_term, n_genes FROM goslim_counts ORDER BY n_genes DESC")
    ]
    goslim_terms = [
        r[0] for r in conn.execute("SELECT DISTINCT goslim_term FROM goslim_counts ORDER BY goslim_term")
    ]
    overview = {
        "chromosomes": chroms,
        "chr_bins": chr_bins,
        "stage_context": stage_context,
        "overlap_summaries": overlap_summaries,
        "shared_dml_stats": shared_dml_stats,
        "goslim_counts": goslim_counts,
        "goslim_terms": goslim_terms,
    }
    sz = write_json(os.path.join(OUT_DIR, "overview.json"), overview)
    print(f"overview.json: {sz / 1024:.1f} KB")

    # 3. genes_index.json — compact tuple array for ALL genes (fast search & explorer)
    # Schema:
    # [0:gene_id, 1:chr, 2:start, 3:end, 4:strand, 5:biotype, 6:product, 7:spid, 8:gene_symbol,
    #  9:zyg_dmr, 10:lar_dmr, 11:egg_dmr, 12:spm_dmr,
    #  13:zyg_dml, 14:lar_dml, 15:egg_dml, 16:spm_dml,
    #  17:n_stages_dmr, 18:n_stages_dml, 19:n_stages_any, 20:total_features,
    #  21:has_shared_concordant, 22:goslim_bp_terms]
    genes_index = [
        [
            r["gene_id"],
            r["chr"],
            r["start"],
            r["end"],
            r["strand"],
            r["biotype"] or "",
            r["product"] or "",
            r["spid"] or "",
            r["gene_symbol"] or "",
            r["zygote_dmr"],
            r["larvae_dmr"],
            r["egg_dmr"],
            r["sperm_dmr"],
            r["zygote_dml"],
            r["larvae_dml"],
            r["egg_dml"],
            r["sperm_dml"],
            r["n_stages_dmr"],
            r["n_stages_dml"],
            r["n_stages_any"],
            r["total_features"],
            r["has_shared_concordant"],
            r["goslim_bp_terms"] or "",
        ]
        for r in conn.execute(
            """SELECT gene_id, chr, start, end, strand, biotype, product, spid, gene_symbol,
                      zygote_dmr, larvae_dmr, egg_dmr, sperm_dmr,
                      zygote_dml, larvae_dml, egg_dml, sperm_dml,
                      n_stages_dmr, n_stages_dml, n_stages_any, total_features,
                      has_shared_concordant, goslim_bp_terms
               FROM genes ORDER BY total_features DESC, gene_id ASC"""
        )
    ]
    sz = write_json(os.path.join(OUT_DIR, "genes_index.json"), genes_index)
    print(f"genes_index.json ({len(genes_index):,} genes): {sz / (1024 * 1024):.2f} MB")

    # 4. Per-chromosome shards: web/public/data/chr/<chr>.json
    total_chr_bytes = 0
    for c in chroms:
        chrom = c["chr"]
        # Exons grouped by gene_id
        exons_map = {}
        for er in conn.execute("SELECT gene_id, start, end FROM exons WHERE chr = ? ORDER BY start", (chrom,)):
            exons_map.setdefault(er["gene_id"], []).append([er["start"], er["end"]])

        # Full gene records on this chromosome (including GO + SwissProt + exons)
        c_genes = []
        for r in conn.execute("SELECT * FROM genes WHERE chr = ? ORDER BY start", (chrom,)):
            c_genes.append({
                "gene_id": r["gene_id"],
                "ncbi_gene_id": r["ncbi_gene_id"] or "",
                "start": r["start"],
                "end": r["end"],
                "strand": r["strand"],
                "biotype": r["biotype"] or "",
                "product": r["product"] or "",
                "spid": r["spid"] or "",
                "pident": r["pident"],
                "evalue": r["evalue"],
                "entry_name": r["entry_name"] or "",
                "protein_names": r["protein_names"] or "",
                "gene_symbol": r["gene_symbol"] or "",
                "organism": r["organism"] or "",
                "go_bp": r["go_bp"] or "",
                "go_mf": r["go_mf"] or "",
                "go_cc": r["go_cc"] or "",
                "goslim_bp_terms": r["goslim_bp_terms"] or "",
                "counts": [
                    r["zygote_dml"], r["larvae_dml"], r["egg_dml"], r["sperm_dml"],
                    r["zygote_dmr"], r["larvae_dmr"], r["egg_dmr"], r["sperm_dmr"],
                    r["n_stages_dmr"], r["n_stages_dml"], r["n_stages_any"],
                    r["total_features"], r["has_shared_concordant"],
                ],
                "exons": exons_map.get(r["gene_id"], []),
            })

        # DMRs: [id, stageIdx, start, end, diff, gene_id, ctxIdx]
        dmrs = [
            [
                r["id"],
                STAGE_TO_IDX[r["stage"]],
                r["start"],
                r["end"],
                round(r["diff"], 4),
                r["gene_id"] or "",
                CTX_TO_IDX.get(r["context"], 2),
            ]
            for r in conn.execute(
                "SELECT id, stage, start, end, diff, gene_id, context FROM features WHERE chr = ? AND type = 'DMR' ORDER BY start",
                (chrom,),
            )
        ]

        # DMLs: [id, stageIdx, start, diff, gene_id, ctxIdx]
        dmls = [
            [
                r["id"],
                STAGE_TO_IDX[r["stage"]],
                r["start"],
                round(r["diff"], 4),
                r["gene_id"] or "",
                CTX_TO_IDX.get(r["context"], 2),
            ]
            for r in conn.execute(
                "SELECT id, stage, start, diff, gene_id, context FROM features WHERE chr = ? AND type = 'DML' ORDER BY start",
                (chrom,),
            )
        ]

        # Shared overlaps
        shared = [
            [
                r["id"],
                r["set_key"],
                r["set_label"],
                0 if r["type"] == "DML" else 1,
                r["start"],
                r["end"],
                r["concordant"],
                r["details"] or "",
                r["scores_json"] or "{}",
            ]
            for r in conn.execute(
                "SELECT id, set_key, set_label, type, start, end, concordant, details, scores_json FROM shared_overlaps WHERE chr = ? ORDER BY start",
                (chrom,),
            )
        ]

        shard = {
            "chr": chrom,
            "length": c["length"],
            "genes": c_genes,
            "dmrs": dmrs,
            "dmls": dmls,
            "shared": shared,
        }
        sz = write_json(os.path.join(CHR_DIR, f"{chrom}.json"), shard)
        total_chr_bytes += sz
        print(f"  chr/{chrom}.json: {sz / (1024 * 1024):.2f} MB ({len(c_genes)} genes, {len(dmrs)} DMRs, {len(dmls)} DMLs)")

    conn.close()
    print(f"Export complete in {time.time() - t0:.1f}s! Total chr shards: {total_chr_bytes / (1024 * 1024):.2f} MB")


if __name__ == "__main__":
    main()
