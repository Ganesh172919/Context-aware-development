import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docsSidebar: [
    {
      type: 'category',
      label: 'Start Here',
      collapsed: false,
      items: ['README', 'REPO_TOUR', 'LEARNING_PATH'],
    },
    {
      type: 'category',
      label: 'Audience Hubs',
      collapsed: false,
      items: ['hubs/engineers', 'hubs/researchers', 'hubs/stakeholders'],
    },
    {
      type: 'category',
      label: 'Reference',
      items: ['CLI_REFERENCE', 'API_REFERENCE', 'SCHEMA_REFERENCE', 'CONFIGURATION'],
    },
    {
      type: 'category',
      label: 'Engineering',
      items: [
        'ARCHITECTURE',
        'DEVELOPER_GUIDE',
        'VSCODE_EXTENSION',
        'TROUBLESHOOTING',
        'EDGE_CASES',
      ],
    },
    {
      type: 'category',
      label: 'Quality & Ops',
      items: ['CI_CD', 'RELEASE', 'QUALITY_REVIEW', 'DEPLOYMENT', 'ops/docs-health'],
    },
    {
      type: 'category',
      label: 'Research & Eval',
      items: [
        'THEORY_OVERVIEW',
        'THEORY_TO_PRACTICE',
        'EXPERIMENTS',
        'REPRODUCIBILITY',
        'BENCHMARKING',
        'eval/README',
        'eval/CONTEXT_BUDGET_CURVES',
        'traceability/README',
        'traceability/TRACEABILITY_MATRIX',
      ],
    },
    {
      type: 'category',
      label: 'Indexes',
      items: ['FILE_CATALOG', 'FILE_INVENTORY'],
    },
  ],
};

export default sidebars;
