# ContextOS Website

This folder contains a Docusaurus site that publishes the repository's Markdown as a multi-portal website:

- `/docs` mounts `../docs` (engineering docs + evals + governance)
- `/research` mounts `../agent-cognition-research` (cognition infrastructure)
- `/cloud` mounts `../cloud/README.md`
- `/project` syncs selected repo-root docs (`README.md`, `CHANGELOG.md`, etc.)
- `/playground` shows lightweight demos powered by generated JSON exports

## Requirements

- Node.js `>= 20`
- For Playground data generation: the repo-root CLI build output at `../dist/cli.js` (run `npm run build` at repo root)

## Install

```bash
npm ci
```

## Local development

```bash
npm start
```

Project docs are synced automatically before `npm start`/`npm run build`.

Playground data is generated automatically during `npm run build`, and can also be generated manually:

```bash
npm run export-data
```

## Build

From the repo root (recommended):

```bash
npm run build
npm run website:build
```

## GitHub Pages configuration

The site reads these env vars in `docusaurus.config.ts`:

- `SITE_URL` (e.g. `https://<owner>.github.io`)
- `BASE_URL` (e.g. `/<repo>/` for project pages)

The `.github/workflows/pages-website.yml` workflow sets these automatically.
