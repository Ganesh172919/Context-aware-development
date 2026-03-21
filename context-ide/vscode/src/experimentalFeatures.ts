import * as vscode from 'vscode';
import { DaemonIPCClient } from './IPCClient';

type ExperimentalOptions = {
  getWorkspaceRoot: () => Promise<string | undefined>;
  outChannel: () => vscode.OutputChannel;
  setIpcClient: (client: DaemonIPCClient | null) => void;
};

function proactivePanelHtml(): string {
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <style>
         body { font-family: var(--vscode-font-family); padding: 20px; background-color: var(--vscode-editor-background); color: var(--vscode-editor-foreground);}
         h1 { color: var(--vscode-textLink-foreground); border-bottom: 1px solid var(--vscode-widget-border); padding-bottom: 10px; }
         .event-log { padding: 10px; background-color: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border); margin-top: 10px; border-radius: 4px; font-family: monospace; max-height: 400px; overflow-y: auto;}
         .event-item { padding: 5px; border-bottom: 1px solid var(--vscode-widget-border); }
         .event-tag { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 11px; font-weight: bold; margin-right: 8px;}
         .tag-started { background-color: var(--vscode-testing-iconQueued); color: #fff;}
         .tag-completed { background-color: var(--vscode-testing-iconPassed); color: #fff; }
         .tag-modified { background-color: var(--vscode-testing-iconFailed); color: #fff; }
      </style>
    </head>
    <body>
      <h1>ContextOS Experimental Panel</h1>
      <p>Listening for Local Daemon IPC events...</p>
      <div id="log" class="event-log">
         <div class="event-item" style="color: var(--vscode-descriptionForeground)">Waiting for swarm activity...</div>
      </div>

      <script>
        const logEl = document.getElementById('log');

        window.addEventListener('message', event => {
          const message = event.data;
          if (message.type !== 'daemon_event') {
            return;
          }

          const payload = message.event;
          const div = document.createElement('div');
          div.className = 'event-item';

          let tagClass = '';
          let label = '';
          let detail = '';

          if (payload.method === 'agent.progress') {
             tagClass = 'tag-started';
             label = 'AGENT PROGRESS';
             detail = payload.params.phase + ': ' + payload.params.message + ' (' + payload.params.pct + '%)';
          } else if (payload.method === 'agent.completed') {
             tagClass = 'tag-completed';
             label = 'AGENT DONE';
             detail = 'Run finished';
          } else if (payload.method === 'graph.updated') {
             tagClass = 'tag-modified';
             label = 'GRAPH SYNC';
             detail = payload.params.action + ': ' + payload.params.nodeId;
          } else {
             tagClass = 'tag-started';
             label = 'EVENT';
             detail = JSON.stringify(payload);
          }

          div.innerHTML = '<span class="event-tag ' + tagClass + '">' + label + '</span> ' + detail;

          if (logEl.children.length === 1 && logEl.children[0].innerText.includes('Waiting')) {
            logEl.innerHTML = '';
          }

          logEl.appendChild(div);
          logEl.scrollTop = logEl.scrollHeight;
        });
      </script>
    </body>
    </html>
  `;
}

export function experimentalFeaturesEnabled(): boolean {
  return vscode.workspace
    .getConfiguration('contextos')
    .get<boolean>('enableExperimentalFeatures', false);
}

export function registerExperimentalFeatures(
  context: vscode.ExtensionContext,
  options: ExperimentalOptions
): void {
  if (!experimentalFeaturesEnabled()) {
    options.setIpcClient(null);
    return;
  }

  let activePanel: vscode.WebviewPanel | null = null;
  let disposed = false;

  options
    .getWorkspaceRoot()
    .then((root) => {
      if (!root || disposed) {
        return;
      }
      const ipcClient = new DaemonIPCClient(root);
      options.setIpcClient(ipcClient);
      ipcClient
        .connect()
        .then((connected) => {
          if (connected || disposed) {
            return;
          }
          return vscode.window
            .showInformationMessage(
              'ContextOS experimental features need `cad daemon start`. Start it now?',
              'Start Daemon'
            )
            .then((selection) => {
              if (selection !== 'Start Daemon') {
                return;
              }
              const terminal = vscode.window.createTerminal('ContextOS Experimental Daemon');
              terminal.show();
              terminal.sendText('npx cad daemon start');
            });
        })
        .catch((error) => {
          options
            .outChannel()
            .appendLine(`Experimental daemon IPC connection failed: ${String(error)}`);
        });
      context.subscriptions.push({
        dispose: () => {
          ipcClient.close();
          options.setIpcClient(null);
        }
      });
    })
    .catch((error) => {
      options.outChannel().appendLine(`Experimental workspace resolution failed: ${String(error)}`);
    });

  context.subscriptions.push(
    vscode.languages.registerHoverProvider('*', {
      provideHover(document, position) {
        const wordRange = document.getWordRangeAtPosition(position);
        if (!wordRange) return null;
        const word = document.getText(wordRange);
        if (word.length > 5 && /[A-Z]/.test(word[0])) {
          return new vscode.Hover(
            `**ContextOS Experimental:** \`${word}\` matched a heuristic daemon-backed hover.`
          );
        }
        return null;
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'contextos.internal.handleDaemonMessage',
      (message: unknown) => {
        if (!activePanel || disposed) {
          return;
        }
        void activePanel.webview.postMessage({ type: 'daemon_event', event: message });
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.showProactivePanel', () => {
      activePanel = vscode.window.createWebviewPanel(
        'contextOsExperimentalPanel',
        'ContextOS Experimental Panel',
        vscode.ViewColumn.Two,
        { enableScripts: true }
      );

      activePanel.onDidDispose(() => {
        activePanel = null;
      });

      activePanel.webview.html = proactivePanelHtml();
    })
  );

  context.subscriptions.push({
    dispose: () => {
      disposed = true;
      activePanel?.dispose();
      options.setIpcClient(null);
    }
  });
}
