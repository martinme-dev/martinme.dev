# martinme.dev

Personal website, writings, bilingual interactive census cartograms of Mexico and Metro Monterrey, and Mexican open-data civic tools (`https://martinme.dev`).

## Stack

- **Site:** Astro 7 (static output), vanilla TypeScript, D3 + TopoJSON on HTML Canvas & WebGL, zero client trackers or cookies.
- **Data pipelines:** Python 3.12+ standard library (`scripts/sat-listas`, `scripts/licitaciones`, `scripts/visits`, `scripts/cartogram`) plus paired equal-area cartogram solver (`scripts/cartogram/paired`).
- **Infrastructure:** Private S3 bucket behind CloudFront with strict CSP & security headers, Route 53, ACM, managed with OpenTofu (`infra/`) and deployed via GitHub Actions OIDC (`.github/workflows/deploy.yml`).

## Commands

```sh
npm ci
npm test                 # TypeScript & data unit tests (Node 24.22.1+)
npm run build            # Static site build into dist/ (use TZ=UTC for parity)
npm run dev              # Local dev server (localhost only)
```

Python test suites (standard library only):

```sh
python3 -m unittest discover -s scripts/sat-listas
python3 -m unittest discover -s scripts/licitaciones
python3 -m unittest discover -s scripts/visits
python3 -m unittest discover -s scripts/cartogram
```

## Layout

- `src/pages/` — Static pages, bilingual directories (`/projects/`, `/projects/es/`), essays (`/writings/`), civic tools (`/listas-sat/`, `/licitaciones/`), visit counts (`/visits/`), and CSV/RSS/`llms.txt` endpoints.
- `src/maps/` & `src/map-*.ts` — Shared border decoding, equal-area projection, off-screen culling, camera-tracked morphing, dark-mode luminous color scales, and interpolated hit-testing.
- `src/rules/` — Public rules (`/rules/`, `/rules.md`).
- `scripts/cartogram/` — INEGI 2020 census processing and paired non-folding cartogram builders.
- `infra/` — OpenTofu configuration for AWS hosting and cookie-free CloudFront visit logs.

## License

MIT — see [LICENSE](LICENSE).
