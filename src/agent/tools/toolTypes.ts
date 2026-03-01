export type ToolParamType = 'string' | 'number' | 'boolean' | 'object' | 'array';

export interface ToolParameter {
  name: string;
  type: ToolParamType;
  description: string;
  required: boolean;
  default?: string | number | boolean;
  enum?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  category: string;
  parameters: ToolParameter[];
  timeoutMs?: number;
  mutates: boolean;
}

export interface ToolExecutionContext {
  projectRoot: string;
  runId?: string;
  userId?: string;
  orgId?: string;
}

export interface ToolExecutionResult {
  success: boolean;
  output: string;
  data?: unknown;
  error?: string;
  durationMs?: number;
  filesModified?: string[];
}

export type ToolHandler = (
  args: Record<string, unknown>,
  context: ToolExecutionContext,
) => Promise<ToolExecutionResult>;

