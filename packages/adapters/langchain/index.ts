import { Tool } from '@langchain/core/tools';
import { BaseDocumentLoader } from '@langchain/core/document_loaders/base';
import { Document } from '@langchain/core/documents';
import { ContextProvider } from 'context-aware-development';

/**
 * ContextOSTool
 * Exposes ContextOS `ContextProvider.buildPackage` as a LangChain Tool.
 */
export class ContextOSTool extends Tool {
  name = 'contextos_search';
  description =
    'Searches ContextOS and returns a validated context package to help solve a task or answer a query.';

  constructor(private contextProvider: ContextProvider) {
    super();
  }

  protected async _call(query: string): Promise<string> {
    try {
      const pkg = await this.contextProvider.buildPackage({ task: query });
      if (pkg.units.length === 0) {
        return 'No context found in ContextOS for this query.';
      }
      return pkg.units.map((u) => `[${u.id}]\n${u.statement}`).join('\n\n');
    } catch (err) {
      return `Error retrieving context: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

/**
 * ContextOSLoader
 * Exposes ContextOS `ContextGraph` as a LangChain DocumentLoader.
 */
export class ContextOSLoader extends BaseDocumentLoader {
  constructor(private contextProvider: ContextProvider) {
    super();
  }

  async load(): Promise<Document[]> {
    const graph = await this.contextProvider.getGraph();
    const documents: Document[] = [];

    for (const node of graph.getAllNodes()) {
      if (node.type === 'context') {
        const unit = node.content as any;
        documents.push(
          new Document({
            pageContent: unit.statement,
            metadata: {
              id: unit.id,
              file: unit.__meta?.file,
              type: unit.type,
              level: unit.scope?.level
            }
          })
        );
      }
    }
    return documents;
  }
}
