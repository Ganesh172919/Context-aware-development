# ContextOS Research Paper

This folder contains a research-style case study of the ContextOS repository as a CLI-first productionization effort.

Artifacts:

- `contextos_cli_first_case_study.html`: paper source in printable HTML
- `contextos_cli_first_case_study.pdf`: rendered PDF deliverable
- `data/research_metrics.json`: measured repository and release metrics used by the paper
- `assets/*.svg`: generated diagrams used by the paper

Regenerate the paper:

```powershell
node research/generate_research_paper.mjs
python research/render_research_paper.py
```

The generator reads local repository artifacts, including:

- `docs/FILE_INVENTORY.md`
- `docs/ARCHITECTURE.md`
- `docs/API_REFERENCE.md`
- `.github/workflows/ci.yml`
- `.github/workflows/cd.yml`
- `coverage/index.html`
- `package.json`

The PDF renderer uses the local Python Playwright installation already available in this environment.
