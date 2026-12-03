# *C. virginica* Methylation Browser (`ceasmallr`)

A **100% static**, interactive web application for exploring differential DNA methylation across Eastern oyster (*Crassostrea virginica*) parental gametes (**Egg**, **Sperm**) and offspring (**Zygote**, **Larvae**) under parental ocean-acidification exposure, built from the [`shedurkin/ceasmallr`](https://github.com/shedurkin/ceasmallr) dataset and ready for **GitHub Pages**.

## Features

- **Direct-Manipulation Multi-Track Genome Browser**: Smooth drag-to-pan, double-click zoom, clickable chromosome ideogram minimap, vertical coordinate crosshair, rich hover tooltips on every gene/exon/DMR/DML/shared overlap, and instant **SVG & 2× PNG export**.
- **Individual Bismark Alignment & CpG BedGraph Inspector**: Click any DMR (in the genome tracks, DMR chips, or region table) to zoom directly to the DMR and stream live sorted BAM slices via HTTP Range requests across all **58 `ceasmallr` samples** (16 Egg, 10 Sperm, 14 Zygote, 18 Larvae — Control vs. Exposed). Displays per-CpG methylation bedGraph bars + read coverage silhouettes alongside IGV-style individual read pileups with Bismark `XM:Z` methylated (`Z`, crimson) and unmethylated (`z`, royal blue) CpG ticks, plus Control vs. Exposed group methylation summaries and local `.bam`+`.bai` / `.bedgraph` / `.cov.gz` file upload.
- **Parent–Offspring Shared Overlaps Track**: Dedicated genome track highlighting concordant vs. discordant shared DMRs and DMLs right along the genomic coordinates.
- **Genome Overview & Analytics**: Interactive 10-chromosome methylation density landscape (500 kb bins — click any bin to jump straight into the Browser), stage hyper/hypo-methylation and genomic context summaries, parent–offspring concordance bars, and an interactive **GOslim Biological Process** explorer.
- **Instant Client-Side Gene Explorer**: Fast filtering, sorting, and pagination across all 38,322 annotated genes (12,355 differentially methylated) by stage, DML/DMR type, SwissProt hit, concordant parent–offspring overlap, chromosome, GOslim BP term, or free-text search, plus one-click CSV export.
- **Deep-Link Compatible**: Supports `?gene=LOC111104061&flank=5` and `?region=NC_035786.1:768279-1030319`.

## Deploy to GitHub Pages (2 Steps)

All chromosome-sharded static JSON datasets (`web/public/data/`, 48 MB total, max file 6.6 MB) and the GitHub Actions workflow (`.github/workflows/deploy-pages.yml`) are pre-packaged in this repository:

1. Create a new GitHub repository and push this repo:
   ```bash
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
2. On GitHub, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
   The workflow will automatically build `web/` and publish the live site at `https://<your-username>.github.io/<your-repo>/?gene=LOC111104061&flank=5`.

## Local Development

```bash
cd web
npm install
npm run dev
```

Or build and preview the exact static bundle deployed to GitHub Pages:

```bash
cd web
npm run build
npm run preview
```

## Rebuilding Data from `shedurkin/ceasmallr`

If upstream `ceasmallr` files are updated, rebuild the SQLite index and re-export the static JSON shards:

```bash
python3 scripts/build_db.py
python3 scripts/export_static_data.py
```
