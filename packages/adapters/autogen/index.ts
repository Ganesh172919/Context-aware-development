import { ContextProvider } from 'context-aware-development';

// Define the interface for an AutoGen compatible tool
export interface AutoGenTool {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required: string[];
  };
  execute: (args: { query: string }) => Promise<string>;
}

/**
 * Creates an AutoGen-compatible tool for ContextOS retrieval.
 */
export function createContextOSAutoGenTool(contextProvider: ContextProvider): AutoGenTool {
  return {
    name: 'search_context_os',
    description:
      'Searches the ContextOS knowledge graph to retrieve relevant context for a given task or query.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The task description or search query to find context for.'
        }
      },
      required: ['query']
    },
    execute: async ({ query }: { query: string }) => {
      try {
        const pkg = await contextProvider.buildPackage({ task: query });
        if (pkg.units.length === 0) {
          return 'No context found in ContextOS for this query.';
        }
        return pkg.units.map((u: any) => `[${u.id}]\n${u.statement}`).join('\n\n');
      } catch (err) {
        return `Error retrieving ContextOS package: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  };
}
