#!/usr/bin/env python3
"""
Flask API + static frontend server for the C. virginica (ceasmallr) Methylation Browser.
"""

import csv
import io
import json
import os
import re
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
from flask import Flask, Response, jsonify, request, send_from_directory, stream_with_context

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(ROOT, "data", "ceasmallr.db")
DIST_DIR = os.path.join(ROOT, "web", "dist")

app = Flask(__name__, static_folder=DIST_DIR, static_url_path="")

VALID_STAGES = ["Zygote", "Larvae", "Egg", "Sperm"]
SAMPLE_COUNTS = [
    {"stage": "Egg", "control": 8, "exposed": 8, "total": 16},
    {"stage": "Sperm", "control": 4, "exposed": 6, "total": 10},
    {"stage": "Zygote", "control": 7, "exposed": 4, "total": 11},
    {"stage": "Larvae", "control": 5, "exposed": 11, "total": 16},
]


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def parse_go_string(s):
    """Parse 'term name [GO:0001234]; other [GO:0005678]' into [{id, name}]."""
    if not s:
        return []
    items = []
    for part in s.split(";"):
        part = part.strip()
        if not part:
            continue
        m = re.search(r"^(.*?)\s*\[(GO:\d+)\]$", part)
        if m:
            items.append({"name": m.group(1).strip(), "id": m.group(2)})
        else:
            items.append({"name": part, "id": ""})
    return items


@app.after_request
def add_cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Range"
    resp.headers["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Accept-Ranges, ETag"
    return resp


ALLOWED_PROXY_HOSTS = {"gannet.fish.washington.edu"}


@app.route("/api/proxy", methods=["GET", "HEAD", "OPTIONS"])
def api_proxy():
    if request.method == "OPTIONS":
        return Response(status=204)
    target = request.args.get("url", "").strip()
    if not target:
        return jsonify({"error": "Missing ?url= parameter"}), 400
    parsed = urllib.parse.urlparse(target)
    if parsed.scheme not in ("http", "https") or parsed.hostname not in ALLOWED_PROXY_HOSTS:
        return jsonify({"error": f"Host not allowed: {parsed.hostname}"}), 403

    req_headers = {"Accept-Encoding": "identity"}
    if "Range" in request.headers:
        req_headers["Range"] = request.headers["Range"]

    up_req = urllib.request.Request(target, headers=req_headers, method=request.method)
    try:
        up_resp = urllib.request.urlopen(up_req, timeout=30)
    except urllib.error.HTTPError as e:
        return Response(e.read(), status=e.code, content_type="text/plain")
    except Exception as e:
        return Response(f"Upstream proxy error: {e}", status=502, content_type="text/plain")

    out_headers = {}
    for h in ("Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"):
        v = up_resp.headers.get(h)
        if v is not None:
            out_headers[h] = v

    if request.method == "HEAD":
        up_resp.close()
        return Response(b"", status=up_resp.status, headers=out_headers, content_type="application/octet-stream")

    def generate():
        try:
            while True:
                chunk = up_resp.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            up_resp.close()

    return Response(
        stream_with_context(generate()),
        status=up_resp.status,
        headers=out_headers,
        content_type="application/octet-stream",
    )


@app.route("/api/meta")
def api_meta():
    conn = get_db()
    try:
        chroms = [dict(r) for r in conn.execute("SELECT chr, length, order_idx FROM chromosomes ORDER BY order_idx")]
        counts = [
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
        has_meth_bins = conn.execute("SELECT 1 FROM methylation_bins LIMIT 1").fetchone() is not None
        return jsonify({
            "chromosomes": chroms,
            "feature_counts": counts,
            "total_genes": total_genes,
            "dm_genes": dm_genes,
            "has_meth_bins": has_meth_bins,
            "sample_counts": SAMPLE_COUNTS,
        })
    finally:
        conn.close()


@app.route("/api/genes/search")
def api_genes_search():
    q = (request.args.get("q") or "").strip()
    limit = min(int(request.args.get("limit", 25)), 100)
    conn = get_db()
    try:
        if not q:
            rows = conn.execute(
                """SELECT gene_id, chr, start, end, strand, product, gene_symbol, spid,
                          total_features, n_stages_dmr, n_stages_any
                   FROM genes
                   ORDER BY total_features DESC
                   LIMIT ?""",
                (limit,),
            ).fetchall()
        else:
            like = f"%{q}%"
            prefix = f"{q}%"
            rows = conn.execute(
                """SELECT gene_id, chr, start, end, strand, product, gene_symbol, spid,
                          total_features, n_stages_dmr, n_stages_any
                   FROM genes
                   WHERE gene_id LIKE ? OR product LIKE ? OR gene_symbol LIKE ? OR protein_names LIKE ?
                   ORDER BY
                     CASE
                       WHEN LOWER(gene_id) = LOWER(?) THEN 0
                       WHEN LOWER(gene_symbol) = LOWER(?) THEN 1
                       WHEN gene_id LIKE ? THEN 2
                       WHEN gene_symbol LIKE ? THEN 3
                       ELSE 4
                     END,
                     total_features DESC
                   LIMIT ?""",
                (like, like, like, like, q, q, prefix, prefix, limit),
            ).fetchall()
        return jsonify([dict(r) for r in rows])
    finally:
        conn.close()


@app.route("/api/gene/<gene_id>")
def api_gene(gene_id):
    conn = get_db()
    try:
        row = conn.execute("SELECT * FROM genes WHERE gene_id = ? COLLATE NOCASE", (gene_id,)).fetchone()
        if not row:
            return jsonify({"error": f"Gene '{gene_id}' not found"}), 404
        g = dict(row)
        g["go_bp_list"] = parse_go_string(g.pop("go_bp", ""))
        g["go_mf_list"] = parse_go_string(g.pop("go_mf", ""))
        g["go_cc_list"] = parse_go_string(g.pop("go_cc", ""))
        g["goslim_bp_list"] = [t.strip() for t in (g.get("goslim_bp_terms") or "").split(";") if t.strip()]
        exons = [
            dict(r)
            for r in conn.execute(
                "SELECT start, end FROM exons WHERE gene_id = ? ORDER BY start", (g["gene_id"],)
            )
        ]
        g["exons"] = exons
        # Shared overlap count in gene body + 2kb promoter
        ext_s = max(1, g["start"] - 2000) if g["strand"] == "+" else g["start"]
        ext_e = g["end"] if g["strand"] == "+" else g["end"] + 2000
        sh = conn.execute(
            """SELECT COUNT(*) AS total,
                      SUM(CASE WHEN concordant = 1 THEN 1 ELSE 0 END) AS concordant
               FROM shared_overlaps
               WHERE chr = ? AND end >= ? AND start <= ?""",
            (g["chr"], ext_s, ext_e),
        ).fetchone()
        g["shared_total"] = sh["total"] or 0
        g["shared_concordant"] = sh["concordant"] or 0
        return jsonify(g)
    finally:
        conn.close()


@app.route("/api/region")
def api_region():
    chrom = (request.args.get("chr") or "").strip()
    try:
        start = max(1, int(request.args.get("start", 1)))
        end = int(request.args.get("end", 100000))
    except ValueError:
        return jsonify({"error": "Invalid start/end coordinates"}), 400
    if end < start:
        start, end = end, start

    stages_param = request.args.get("stages", "Zygote,Larvae,Egg,Sperm")
    stages = [s.strip() for s in stages_param.split(",") if s.strip() in VALID_STAGES]
    if not stages:
        stages = VALID_STAGES

    conn = get_db()
    try:
        ch_row = conn.execute("SELECT chr, length FROM chromosomes WHERE chr = ?", (chrom,)).fetchone()
        if not ch_row:
            return jsonify({"error": f"Unknown chromosome '{chrom}'"}), 404
        end = min(end, ch_row["length"])

        # Genes in view
        gene_rows = conn.execute(
            """SELECT gene_id, ncbi_gene_id, chr, start, end, strand, biotype, product,
                      spid, gene_symbol,
                      zygote_dml, larvae_dml, egg_dml, sperm_dml,
                      zygote_dmr, larvae_dmr, egg_dmr, sperm_dmr,
                      n_stages_dmr, total_features, has_shared_concordant
               FROM genes
               WHERE chr = ? AND end >= ? AND start <= ?
               ORDER BY start""",
            (chrom, start, end),
        ).fetchall()
        genes = [dict(r) for r in gene_rows]

        # Exons for genes in view (only fetch if <= 200 genes to keep payload crisp)
        exons_by_gene = {}
        if genes and len(genes) <= 250:
            gids = [g["gene_id"] for g in genes]
            placeholders = ",".join("?" * len(gids))
            for er in conn.execute(
                f"SELECT gene_id, start, end FROM exons WHERE gene_id IN ({placeholders}) ORDER BY start",
                gids,
            ):
                exons_by_gene.setdefault(er["gene_id"], []).append([er["start"], er["end"]])
        for g in genes:
            g["exons"] = exons_by_gene.get(g["gene_id"], [])

        # DMRs in view
        stage_ph = ",".join("?" * len(stages))
        dmr_rows = conn.execute(
            f"""SELECT id, stage, type, chr, start, end, width, diff, gene_id, context
                FROM features
                WHERE chr = ? AND type = 'DMR' AND stage IN ({stage_ph})
                  AND end >= ? AND start <= ?
                ORDER BY start""",
            [chrom, *stages, start, end],
        ).fetchall()
        dmrs = [dict(r) for r in dmr_rows]

        # DMLs in view (count first; cap returned points at 12,000 for huge multi-Mb windows)
        dml_total = conn.execute(
            f"""SELECT COUNT(*) FROM features
                WHERE chr = ? AND type = 'DML' AND stage IN ({stage_ph})
                  AND end >= ? AND start <= ?""",
            [chrom, *stages, start, end],
        ).fetchone()[0]

        max_dmls = 12000
        dml_downsampled = False
        if dml_total <= max_dmls:
            dml_rows = conn.execute(
                f"""SELECT id, stage, type, chr, start, end, width, diff, gene_id, context
                    FROM features
                    WHERE chr = ? AND type = 'DML' AND stage IN ({stage_ph})
                      AND end >= ? AND start <= ?
                    ORDER BY start""",
                [chrom, *stages, start, end],
            ).fetchall()
            dmls = [dict(r) for r in dml_rows]
        else:
            dml_downsampled = True
            step = max(2, dml_total // max_dmls)
            dml_rows = conn.execute(
                f"""SELECT id, stage, type, chr, start, end, width, diff, gene_id, context
                    FROM features
                    WHERE chr = ? AND type = 'DML' AND stage IN ({stage_ph})
                      AND end >= ? AND start <= ? AND (id % ?) = 0
                    ORDER BY start""",
                [chrom, *stages, start, end, step],
            ).fetchall()
            dmls = [dict(r) for r in dml_rows]

        # Shared parent-offspring overlaps in view
        shared_rows = conn.execute(
            """SELECT id, set_key, set_label, type, chr, start, end, concordant, details, scores_json
               FROM shared_overlaps
               WHERE chr = ? AND end >= ? AND start <= ?
               ORDER BY start""",
            (chrom, start, end),
        ).fetchall()
        shared = []
        for r in shared_rows:
            d = dict(r)
            d["concordant"] = bool(d["concordant"])
            d["scores"] = json.loads(d.pop("scores_json") or "{}")
            shared.append(d)

        # Optional 200 bp methylation bins
        meth_rows = conn.execute(
            f"""SELECT pos, stage, ctl_meth, exp_meth
                FROM methylation_bins
                WHERE chr = ? AND stage IN ({stage_ph}) AND pos >= ? AND pos <= ?
                ORDER BY pos""",
            [chrom, *stages, start, end],
        ).fetchall()
        meth_bins = [dict(r) for r in meth_rows]

        return jsonify({
            "chr": chrom,
            "chr_length": ch_row["length"],
            "start": start,
            "end": end,
            "width": end - start + 1,
            "genes": genes,
            "dmrs": dmrs,
            "dmls": dmls,
            "dml_total": dml_total,
            "dml_downsampled": dml_downsampled,
            "shared": shared,
            "meth_bins": meth_bins,
        })
    finally:
        conn.close()


@app.route("/api/region/csv")
def api_region_csv():
    chrom = (request.args.get("chr") or "").strip()
    start = max(1, int(request.args.get("start", 1)))
    end = int(request.args.get("end", 100000))
    kind = request.args.get("kind", "features")
    stages_param = request.args.get("stages", "Zygote,Larvae,Egg,Sperm")
    stages = [s.strip() for s in stages_param.split(",") if s.strip() in VALID_STAGES] or VALID_STAGES
    stage_ph = ",".join("?" * len(stages))

    conn = get_db()
    try:
        buf = io.StringIO()
        writer = csv.writer(buf)
        if kind == "shared":
            writer.writerow(["Set", "Type", "Chr", "Start", "End", "Concordant", "Details"])
            rows = conn.execute(
                """SELECT set_label, type, chr, start, end, concordant, details
                   FROM shared_overlaps WHERE chr = ? AND end >= ? AND start <= ? ORDER BY start""",
                (chrom, start, end),
            )
            for r in rows:
                writer.writerow([r["set_label"], r["type"], r["chr"], r["start"], r["end"], "TRUE" if r["concordant"] else "FALSE", r["details"]])
        elif kind == "genes":
            writer.writerow(["gene_id", "chr", "start", "end", "strand", "product", "SPID", "symbol",
                             "Zygote_DML", "Larvae_DML", "Egg_DML", "Sperm_DML",
                             "Zygote_DMR", "Larvae_DMR", "Egg_DMR", "Sperm_DMR", "n_stages_DMR"])
            rows = conn.execute(
                """SELECT gene_id, chr, start, end, strand, product, spid, gene_symbol,
                          zygote_dml, larvae_dml, egg_dml, sperm_dml,
                          zygote_dmr, larvae_dmr, egg_dmr, sperm_dmr, n_stages_dmr
                   FROM genes WHERE chr = ? AND end >= ? AND start <= ? ORDER BY start""",
                (chrom, start, end),
            )
            for r in rows:
                writer.writerow(list(r))
        else:
            writer.writerow(["Stage", "Type", "Chr", "Start", "End", "Width_bp", "Diff_Exp_minus_Ctl", "Gene", "Context"])
            rows = conn.execute(
                f"""SELECT stage, type, chr, start, end, width, diff, gene_id, context
                    FROM features WHERE chr = ? AND stage IN ({stage_ph}) AND end >= ? AND start <= ?
                    ORDER BY start""",
                [chrom, *stages, start, end],
            )
            for r in rows:
                writer.writerow(list(r))

        fname = f"ceasmallr_{kind}_{chrom}_{start}_{end}.csv"
        return Response(
            buf.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    finally:
        conn.close()


@app.route("/api/explorer")
def api_explorer():
    q = (request.args.get("q") or "").strip()
    stages_param = (request.args.get("stages") or "").strip()
    req_stages = [s.strip() for s in stages_param.split(",") if s.strip() in VALID_STAGES]
    ftype = request.args.get("feature_type", "any")  # any | dmr | dml
    swissprot_only = request.args.get("swissprot_only", "false").lower() == "true"
    concordant_only = request.args.get("concordant_only", "false").lower() == "true"
    goslim = (request.args.get("goslim") or "").strip()
    chr_filter = (request.args.get("chr") or "").strip()
    only_dm = request.args.get("only_dm", "true").lower() == "true"

    sort_by = request.args.get("sort_by", "total_features")
    allowed_sorts = {
        "gene_id", "chr", "product", "gene_symbol",
        "zygote_dmr", "larvae_dmr", "egg_dmr", "sperm_dmr",
        "zygote_dml", "larvae_dml", "egg_dml", "sperm_dml",
        "n_stages_dmr", "n_stages_any", "total_features",
    }
    if sort_by not in allowed_sorts:
        sort_by = "total_features"
    sort_dir = "ASC" if (request.args.get("sort_dir", "desc").lower() == "asc") else "DESC"

    page = max(1, int(request.args.get("page", 1)))
    page_size = min(max(10, int(request.args.get("page_size", 25))), 100)
    offset = (page - 1) * page_size

    where = []
    params = []

    if only_dm:
        if ftype == "dmr":
            where.append("n_stages_dmr > 0")
        elif ftype == "dml":
            where.append("n_stages_dml > 0")
        else:
            where.append("total_features > 0")

    for st in req_stages:
        stl = st.lower()
        if ftype == "dmr":
            where.append(f"{stl}_dmr > 0")
        elif ftype == "dml":
            where.append(f"{stl}_dml > 0")
        else:
            where.append(f"({stl}_dmr > 0 OR {stl}_dml > 0)")

    if swissprot_only:
        where.append("spid != ''")
    if concordant_only:
        where.append("has_shared_concordant = 1")
    if chr_filter:
        where.append("chr = ?")
        params.append(chr_filter)
    if goslim:
        where.append("goslim_bp_terms LIKE ?")
        params.append(f"%{goslim}%")
    if q:
        like = f"%{q}%"
        where.append("(gene_id LIKE ? OR product LIKE ? OR gene_symbol LIKE ? OR protein_names LIKE ? OR goslim_bp_terms LIKE ?)")
        params.extend([like, like, like, like, like])

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""

    conn = get_db()
    try:
        total = conn.execute(f"SELECT COUNT(*) FROM genes {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"""SELECT gene_id, chr, start, end, strand, biotype, product, spid, gene_symbol, organism,
                       zygote_dmr, larvae_dmr, egg_dmr, sperm_dmr,
                       zygote_dml, larvae_dml, egg_dml, sperm_dml,
                       n_stages_dmr, n_stages_dml, n_stages_any, total_features,
                       has_shared_concordant, goslim_bp_terms
                FROM genes
                {where_sql}
                ORDER BY {sort_by} {sort_dir}, total_features DESC
                LIMIT ? OFFSET ?""",
            [*params, page_size, offset],
        ).fetchall()
        return jsonify({
            "total": total,
            "page": page,
            "page_size": page_size,
            "pages": max(1, (total + page_size - 1) // page_size),
            "items": [dict(r) for r in rows],
        })
    finally:
        conn.close()


@app.route("/api/overview")
def api_overview():
    conn = get_db()
    try:
        chroms = [dict(r) for r in conn.execute("SELECT chr, length, order_idx FROM chromosomes ORDER BY order_idx")]
        bins = [
            dict(r)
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
                   FROM features
                   GROUP BY stage, type, context"""
            )
        ]
        overlaps = [dict(r) for r in conn.execute("SELECT * FROM overlap_summaries")]
        shared_dml_stats = [
            dict(r)
            for r in conn.execute(
                """SELECT set_key, set_label,
                          COUNT(*) AS total,
                          SUM(concordant) AS concordant
                   FROM shared_overlaps
                   WHERE type = 'DML'
                   GROUP BY set_key, set_label
                   ORDER BY total DESC"""
            )
        ]
        goslim_rows = [
            dict(r)
            for r in conn.execute("SELECT set_name, goslim_term, n_genes FROM goslim_counts ORDER BY n_genes DESC")
        ]
        goslim_terms = [
            r[0]
            for r in conn.execute("SELECT DISTINCT goslim_term FROM goslim_counts ORDER BY goslim_term")
        ]
        return jsonify({
            "chromosomes": chroms,
            "chr_bins": bins,
            "stage_context": stage_context,
            "overlap_summaries": overlaps,
            "shared_dml_stats": shared_dml_stats,
            "goslim_counts": goslim_rows,
            "goslim_terms": goslim_terms,
        })
    finally:
        conn.close()


# Serve React SPA in production
@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_spa(path):
    if path and os.path.exists(os.path.join(DIST_DIR, path)):
        return send_from_directory(DIST_DIR, path)
    index_path = os.path.join(DIST_DIR, "index.html")
    if os.path.exists(index_path):
        return send_from_directory(DIST_DIR, "index.html")
    return jsonify({"status": "API running. Build frontend in web/ or run Vite dev server."})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5050))
    app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
