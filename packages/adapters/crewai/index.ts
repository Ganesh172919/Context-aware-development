import { ContextProvider } from 'context-aware-development';

export interface CrewAITool {
  name: string;
  description: string;
  func: (query: string) => Promise<string>;
}

export function createContextOSCrewAITool(contextProvider: ContextProvider): CrewAITool {
  return {
    name: 'ContextOS Search',
    description:
      'Searches the ContextOS knowledge graph and file context for the project. Use this tool passing a task description or query to get relevant context units.',
    func: async (query: string) => {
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
