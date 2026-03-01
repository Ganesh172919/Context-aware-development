# Getting Started with ContextOS

Welcome to ContextOS! This 5-minute quickstart will guide you through installing the CLI, initializing a project, running your first context retrieval, and executing an agent run.

## 1. Installation

Install the ContextOS CLI globally using npm:

```bash
npm install -g context-aware-development
```

_(Note: Requires Node.js 18+)_

Verify the installation:

```bash
cad --version
```

## 2. Initialize a Project

Navigate to your project's root directory and run the initialization command to generate the ContextOS scaffolding (`.cad/` directory):

```bash
cd my-project
cad init
```

This creates:

- `.cad/config.json`: Configuration for LLM providers and agent settings.
- `.cad/Context/`: Your project's knowledge graph (goals, invariants, components).
- `.cad/Iterations/`: History of agent runs and project iterations.

## 3. Configure LLM Provider

You need an API key to use the ContextOS Agent. Let's configure it for Gemini:

1. Create a `.cad/secrets.json` file (ensure this is added to `.gitignore`!):
   ```json
   {
     "CAD_GEMINI_API_KEY": "your-api-key-here"
   }
   ```
2. Update `.cad/config.json` to specify your preferred provider:
   ```json
   {
     "llm": {
       "provider": "gemini",
       "model": "gemini-2.5-flash"
     }
   }
   ```

_(You can also use environment variables like `CAD_GEMINI_API_KEY` instead of `secrets.json`)_.

## 4. Seed Context

During `cad init`, a `seed_context.md` was created in `.cad/Context/`. Open it and define an invariant (a rule your project must follow) and a component description.

Example:

```markdown
# [INV] TypeScript Strict Mode

All new code must pass `tsc --strict` without suppressing type errors using `any`.
```

## 5. Retrieve Context (Context Provider API)

You can ask ContextOS to retrieve relevant context for a specific task.

```bash
cad context search "How do I add a new API endpoint?"
```

This queries your `.cad/Context/` graph and returns the most relevant goals, invariants, and components to guide development.

## 6. Run the ContextOS Agent

Now, let's ask the ContextOS Agent to implement a small change. It will automatically read your context, propose a patch, and validate it.

```bash
cad agent "Add a new utility function to src/utils.ts that pads a string to a specific length."
```

The agent will:

1. Search your project for relevant files.
2. Read the `Context/` graph to understand your project's invariant rules.
3. Propose a code change (Patch Plan).
4. Prompt you to approve the change before applying it.

## Next Steps

- **Framework Adapters:** Integrate ContextOS with [LangChain](../packages/adapters/langchain) or [CrewAI](../packages/adapters/crewai).
- **IDE Extension:** Install the [VS Code Extension](../context-ide/vscode) for proactive context suggestions while you type.
- **Daemon Server:** Start the daemon (`cad daemon start`) for real-time context streaming.
