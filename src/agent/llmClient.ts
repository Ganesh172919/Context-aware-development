import { createHash } from 'node:crypto';
import fsSync, { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { estimateTextTokens } from './efficiency/tokens.js';

export type LlmProvider = 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'mock';

export type LlmMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type LlmResponse = {
  ok: boolean;
  provider: LlmProvider;
  model: string;
  content: string;
  inputTokens?: number;
  outputTokens?: number;
  error?: string;
  requestId?: string;
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : null;
}

// ---------------------------------------------------------------------------
// .cad/secrets.json credential store
// ---------------------------------------------------------------------------

let _cachedSecrets: Record<string, string> | null | undefined;

function loadSecretsFile(): Record<string, string> {
  if (_cachedSecrets !== undefined) return _cachedSecrets ?? {};
  const projectRoot = env('CAD_PROJECT_ROOT') ?? process.cwd();
  const secretsPath = path.join(projectRoot, '.cad', 'secrets.json');
  try {
    const raw = readFileSync(secretsPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      _cachedSecrets = parsed as Record<string, string>;
      return _cachedSecrets;
    }
  } catch {
    // file not found or invalid — that's fine
  }
  _cachedSecrets = null;
  return {};
}

/** Resolve a config value from env vars first, then .cad/secrets.json fallback. */
function secret(name: string): string | null {
  return env(name) ?? (loadSecretsFile()[name]?.trim() || null);
}

/** Reset cached secrets (useful for testing). */
export function resetSecretsCache(): void {
  _cachedSecrets = undefined;
}

function inferProvider(): LlmProvider | null {
  const explicit = env('CAD_LLM_PROVIDER');
  if (
    explicit === 'openai' ||
    explicit === 'anthropic' ||
    explicit === 'gemini' ||
    explicit === 'ollama' ||
    explicit === 'mock'
  )
    return explicit;
  if (secret('CAD_OPENAI_API_KEY') || env('OPENAI_API_KEY')) return 'openai';
  if (secret('CAD_ANTHROPIC_API_KEY') || env('ANTHROPIC_API_KEY')) return 'anthropic';
  if (secret('CAD_GEMINI_API_KEY') || env('GEMINI_API_KEY') || env('GOOGLE_API_KEY'))
    return 'gemini';
  if (env('CAD_OLLAMA_HOST') || env('OLLAMA_HOST')) return 'ollama';
  return null;
}

type KnownFileSnapshot = { path: string; sha256: string; content: string };

function parseKnownFilesFromPrompt(prompt: string): Map<string, KnownFileSnapshot> {
  const out = new Map<string, KnownFileSnapshot>();
  const idx = prompt.indexOf('KNOWN_FILES:');
  if (idx === -1) return out;

  const tail = prompt.slice(idx);
  const regex =
    /FILE:\s*([^\n]+)\nSHA256:\s*([^\n]+)\nCONTENT:\n([\s\S]*?)(?=\n\nFILE:|\n\nReturn next action JSON now\.|$)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(tail)) !== null) {
    const filePath = (match[1] ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
    const sha256 = (match[2] ?? '').trim();
    const content = (match[3] ?? '').trimEnd();
    if (!filePath || !sha256) continue;
    out.set(filePath, { path: filePath, sha256, content });
  }
  return out;
}

let mockCallIndex = 0;

function estimateTokens(text: string): number {
  return Math.max(1, estimateTextTokens(text));
}

type MockPatchTarget = {
  updatePath: string | null;
  helperPath: string;
  exportLine: string;
};

function normalizeMockPath(filePath: string): string {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

function mockProjectRoot(override?: string): string {
  return override?.trim() || env('CAD_PROJECT_ROOT') || process.cwd();
}

function readExistingMockSnapshot(relPath: string, projectRoot?: string): KnownFileSnapshot | null {
  const normalized = normalizeMockPath(relPath);
  const fullPath = path.join(mockProjectRoot(projectRoot), normalized);
  try {
    const content = fsSync.readFileSync(fullPath, 'utf8');
    return {
      path: normalized,
      sha256: sha256Hex(content),
      content
    };
  } catch {
    return null;
  }
}

function chooseExistingMockTarget(projectRoot?: string): string | null {
  const root = mockProjectRoot(projectRoot);
  const directCandidates = [
    'src/index.ts',
    'src/index.tsx',
    'src/index.js',
    'src/main.ts',
    'src/main.js',
    'src/cli.ts',
    'src/cli.js',
    'index.ts',
    'index.js'
  ];
  for (const candidate of directCandidates) {
    if (fsSync.existsSync(path.join(root, candidate))) return candidate;
  }

  const srcDir = path.join(root, 'src');
  try {
    const entries = fsSync.readdirSync(srcDir, { withFileTypes: true });
    const file = entries.find(
      (entry) =>
        entry.isFile() &&
        /\.(ts|tsx|js|jsx)$/.test(entry.name) &&
        !/(\.test|\.spec)\./.test(entry.name)
    );
    if (file) return normalizeMockPath(path.posix.join('src', file.name));
  } catch {
    // ignore
  }

  return null;
}

function resolveMockPatchTarget(user: string, projectRoot?: string): MockPatchTarget {
  const known = parseKnownFilesFromPrompt(user);
  const preferredKnown = [
    'src/index.ts',
    'src/index.tsx',
    'src/index.js',
    'src/main.ts',
    'src/main.js',
    'src/cli.ts',
    'src/cli.js',
    'index.ts',
    'index.js'
  ].find((candidate) => known.has(candidate));
  const fallbackKnown = [...known.keys()].find(
    (candidate) => /\.(ts|tsx|js|jsx)$/.test(candidate) && !/(\.test|\.spec)\./.test(candidate)
  );
  const updatePath = preferredKnown ?? fallbackKnown ?? chooseExistingMockTarget(projectRoot);

  if (!updatePath) {
    return {
      updatePath: null,
      helperPath: fsSync.existsSync(path.join(mockProjectRoot(projectRoot), 'src'))
        ? 'src/hello.ts'
        : 'hello.ts',
      exportLine: ''
    };
  }

  const normalizedUpdate = normalizeMockPath(updatePath);
  const dirname = path.posix.dirname(normalizedUpdate);
  const helperExt =
    normalizedUpdate.endsWith('.js') || normalizedUpdate.endsWith('.jsx') ? '.js' : '.ts';
  const helperPath =
    dirname === '.' ? `hello${helperExt}` : path.posix.join(dirname, `hello${helperExt}`);
  const helperImportPath = path.posix.relative(dirname, helperPath).replace(/\.(ts|tsx)$/i, '.js');
  const specifier = helperImportPath.startsWith('.') ? helperImportPath : `./${helperImportPath}`;

  return {
    updatePath: normalizedUpdate,
    helperPath: normalizeMockPath(helperPath),
    exportLine: `export { hello } from '${specifier}';`
  };
}

function mockLocalAgentSmokeV1(options: {
  messages: LlmMessage[];
  projectRoot?: string;
}): LlmResponse {
  const user = options.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
  const target = resolveMockPatchTarget(user, options.projectRoot);
  const existingHelper = readExistingMockSnapshot(target.helperPath, options.projectRoot);

  if (user.includes('PHASE: implement') && user.includes('ATTEMPT: 1')) {
    mockCallIndex = 0;
  }

  if (mockCallIndex === 0) {
    if (!target.updatePath && !existingHelper) {
      const helloFile = [
        'export function hello(name: string): string {',
        '  return `Hello, ${name}`;',
        '}',
        ''
      ].join('\n');
      const payload = {
        action: 'propose_patch',
        reason:
          'No entrypoint file was detected, so create a standalone helper as a safe fallback.',
        patch: {
          summary: 'Add hello helper',
          justification:
            'Provide a minimal helper without assuming a specific project entrypoint layout.',
          operations: [{ op: 'create', path: target.helperPath, content: helloFile }]
        }
      };
      const content = JSON.stringify(payload);
      return {
        ok: true,
        provider: 'mock',
        model: 'mock.local_agent_smoke_v1',
        content,
        inputTokens: estimateTokens(user),
        outputTokens: estimateTokens(content)
      };
    }

    mockCallIndex += 1;
    const paths = [target.updatePath, existingHelper?.path].filter(
      (value): value is string => typeof value === 'string' && value.length > 0
    );
    const payload = {
      action: 'read_files',
      paths,
      reason:
        existingHelper && target.updatePath
          ? 'Need to read the current entrypoint and helper so the update is safe and idempotent.'
          : existingHelper
            ? 'Need to read the current helper before updating it safely.'
            : 'Need to read the existing exports to update them safely.'
    };
    const content = JSON.stringify(payload);
    return {
      ok: true,
      provider: 'mock',
      model: 'mock.local_agent_smoke_v1',
      content,
      inputTokens: estimateTokens(user),
      outputTokens: estimateTokens(content)
    };
  }

  const known = parseKnownFilesFromPrompt(user);
  const targetSnap = target.updatePath ? known.get(target.updatePath) : undefined;
  const helperSnap = known.get(target.helperPath) ?? existingHelper ?? undefined;
  const originalSha = targetSnap?.sha256 ?? '';
  const priorContent = targetSnap?.content ?? 'export {};\n';
  let updatedTarget = priorContent;
  if (!updatedTarget.endsWith('\n')) updatedTarget += '\n';
  const needsExport = Boolean(target.exportLine) && !updatedTarget.includes(target.exportLine);
  if (needsExport && target.exportLine) {
    updatedTarget += `${target.exportLine}\n`;
  }

  const helloFile = [
    'export function hello(name: string): string {',
    '  return `Hello, ${name}`;',
    '}',
    ''
  ].join('\n');

  mockCallIndex += 1;
  const operations = [];
  if (helperSnap) {
    operations.push({
      op: 'update' as const,
      path: target.helperPath,
      original_sha256: helperSnap.sha256,
      content: helloFile
    });
  } else {
    operations.push({ op: 'create' as const, path: target.helperPath, content: helloFile });
  }
  if (target.updatePath && needsExport) {
    operations.push({
      op: 'update' as const,
      path: target.updatePath,
      original_sha256: originalSha,
      content: updatedTarget
    });
  }
  const patch = {
    summary: 'Add hello helper and export it',
    justification: 'Provide a minimal, testable helper and surface it from the package entrypoint.',
    operations
  };

  const payload = {
    action: 'propose_patch',
    reason: 'Implement the requested helper and ensure it is exported.',
    patch
  };

  const content = JSON.stringify(payload);
  return {
    ok: true,
    provider: 'mock',
    model: 'mock.local_agent_smoke_v1',
    content,
    inputTokens: estimateTokens(user),
    outputTokens: estimateTokens(content)
  };
}

function extractTextFromOpenAi(data: unknown): {
  text: string;
  usage?: { in?: number; out?: number };
} {
  if (!data || typeof data !== 'object') return { text: '' };
  const obj = data as Record<string, unknown>;
  const choices = obj.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown>;
    const message = first.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === 'string') {
      const usage = obj.usage as Record<string, unknown> | undefined;
      const inTokens = typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : undefined;
      const outTokens =
        typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : undefined;
      const usageOut: { in?: number; out?: number } = {};
      if (inTokens !== undefined) usageOut.in = inTokens;
      if (outTokens !== undefined) usageOut.out = outTokens;
      return {
        text: content,
        ...(Object.keys(usageOut).length > 0 ? { usage: usageOut } : {})
      };
    }
  }
  return { text: '' };
}

function extractTextFromAnthropic(data: unknown): {
  text: string;
  usage?: { in?: number; out?: number };
} {
  if (!data || typeof data !== 'object') return { text: '' };
  const obj = data as Record<string, unknown>;
  const content = obj.content;
  let text = '';
  if (Array.isArray(content)) {
    for (const item of content) {
      if (item && typeof item === 'object') {
        const t = (item as Record<string, unknown>).text;
        if (typeof t === 'string') text += t;
      }
    }
  }
  const usage = obj.usage as Record<string, unknown> | undefined;
  const inTokens = typeof usage?.input_tokens === 'number' ? usage.input_tokens : undefined;
  const outTokens = typeof usage?.output_tokens === 'number' ? usage.output_tokens : undefined;
  const usageOut: { in?: number; out?: number } = {};
  if (inTokens !== undefined) usageOut.in = inTokens;
  if (outTokens !== undefined) usageOut.out = outTokens;
  return { text, ...(Object.keys(usageOut).length > 0 ? { usage: usageOut } : {}) };
}

function extractTextFromOllama(data: unknown): {
  text: string;
  usage?: { in?: number; out?: number };
} {
  if (!data || typeof data !== 'object') return { text: '' };
  const obj = data as Record<string, unknown>;
  const message = obj.message;
  const content =
    message && typeof message === 'object'
      ? (message as Record<string, unknown>).content
      : undefined;
  const text = typeof content === 'string' ? content : '';
  const promptEval = typeof obj.prompt_eval_count === 'number' ? obj.prompt_eval_count : undefined;
  const evalCount = typeof obj.eval_count === 'number' ? obj.eval_count : undefined;
  const usageOut: { in?: number; out?: number } = {};
  if (promptEval !== undefined) usageOut.in = promptEval;
  if (evalCount !== undefined) usageOut.out = evalCount;
  return { text, ...(Object.keys(usageOut).length > 0 ? { usage: usageOut } : {}) };
}

function openAiBaseUrl(): string {
  return env('CAD_OPENAI_BASE_URL') ?? 'https://api.openai.com/v1';
}

function anthropicBaseUrl(): string {
  return env('CAD_ANTHROPIC_BASE_URL') ?? 'https://api.anthropic.com/v1';
}

function geminiBaseUrl(): string {
  return env('CAD_GEMINI_BASE_URL') ?? 'https://generativelanguage.googleapis.com/v1beta';
}

function ollamaBaseUrl(): string {
  return env('CAD_OLLAMA_HOST') ?? env('OLLAMA_HOST') ?? 'http://localhost:11434';
}

function extractTextFromGemini(data: unknown): {
  text: string;
  usage?: { in?: number; out?: number };
} {
  if (!data || typeof data !== 'object') return { text: '' };
  const obj = data as Record<string, unknown>;
  const candidates = obj.candidates;
  let text = '';
  if (Array.isArray(candidates) && candidates.length > 0) {
    const first = candidates[0] as Record<string, unknown>;
    const content = first.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part && typeof part === 'object') {
          const t = (part as Record<string, unknown>).text;
          if (typeof t === 'string') text += t;
        }
      }
    }
  }
  const usageMeta = obj.usageMetadata as Record<string, unknown> | undefined;
  const inTokens =
    typeof usageMeta?.promptTokenCount === 'number' ? usageMeta.promptTokenCount : undefined;
  const outTokens =
    typeof usageMeta?.candidatesTokenCount === 'number'
      ? usageMeta.candidatesTokenCount
      : undefined;
  const usageOut: { in?: number; out?: number } = {};
  if (inTokens !== undefined) usageOut.in = inTokens;
  if (outTokens !== undefined) usageOut.out = outTokens;
  return { text, ...(Object.keys(usageOut).length > 0 ? { usage: usageOut } : {}) };
}

export async function callLlm(options: {
  messages: LlmMessage[];
  jsonOnly?: boolean;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  provider?: LlmProvider;
  model?: string;
  temperature?: number;
  mockProjectRoot?: string;
}): Promise<LlmResponse> {
  const provider = options.provider ?? inferProvider();
  if (!provider) {
    return {
      ok: false,
      provider: 'openai',
      model: options.model ?? 'unknown',
      content: '',
      error:
        'No LLM provider configured. Set CAD_LLM_PROVIDER=openai|anthropic|ollama|mock and the corresponding API key env var.'
    };
  }

  if (provider === 'mock') {
    const scenario = env('CAD_MOCK_LLM_SCENARIO') ?? 'local_agent_smoke_v1';
    if (options.jsonOnly !== true) {
      return {
        ok: false,
        provider,
        model: options.model ?? 'mock',
        content: '',
        error: 'Mock provider requires jsonOnly=true.'
      };
    }

    if (scenario === 'local_agent_smoke_v1') {
      return mockLocalAgentSmokeV1({
        messages: options.messages,
        ...(options.mockProjectRoot ? { projectRoot: options.mockProjectRoot } : {})
      });
    }

    return {
      ok: false,
      provider,
      model: options.model ?? 'mock',
      content: '',
      error: `Unknown mock scenario: ${scenario}`
    };
  }

  if (provider === 'openai') {
    const apiKey = secret('CAD_OPENAI_API_KEY') ?? env('OPENAI_API_KEY');
    if (!apiKey) {
      return {
        ok: false,
        provider,
        model: options.model ?? 'unknown',
        content: '',
        error: 'Missing OpenAI API key. Set CAD_OPENAI_API_KEY or OPENAI_API_KEY.'
      };
    }

    const model =
      options.model ??
      (options.modelPreference === 'quality'
        ? env('CAD_OPENAI_MODEL_QUALITY')
        : options.modelPreference === 'cost'
          ? env('CAD_OPENAI_MODEL_COST')
          : env('CAD_OPENAI_MODEL')) ??
      env('CAD_OPENAI_MODEL') ??
      'gpt-4o-mini';

    let res: Response;
    try {
      res = await fetch(`${openAiBaseUrl()}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages: options.messages,
          temperature: options.temperature ?? 0.2,
          ...(options.jsonOnly ? { response_format: { type: 'json_object' } } : {})
        })
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, provider, model, content: '', error: message };
    }

    const requestId = res.headers.get('x-request-id') || undefined;
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const message =
        data && typeof data === 'object'
          ? JSON.stringify((data as Record<string, unknown>).error ?? data)
          : `HTTP ${res.status}`;
      return {
        ok: false,
        provider,
        model,
        content: '',
        error: message,
        ...(requestId ? { requestId } : {})
      };
    }
    const extracted = extractTextFromOpenAi(data);
    return {
      ok: true,
      provider,
      model,
      content: extracted.text,
      ...(extracted.usage?.in !== undefined ? { inputTokens: extracted.usage.in } : {}),
      ...(extracted.usage?.out !== undefined ? { outputTokens: extracted.usage.out } : {}),
      ...(requestId ? { requestId } : {})
    };
  }

  if (provider === 'anthropic') {
    const apiKey = secret('CAD_ANTHROPIC_API_KEY') ?? env('ANTHROPIC_API_KEY');
    if (!apiKey) {
      return {
        ok: false,
        provider,
        model: options.model ?? 'unknown',
        content: '',
        error: 'Missing Anthropic API key. Set CAD_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY.'
      };
    }

    const model =
      options.model ??
      (options.modelPreference === 'quality'
        ? env('CAD_ANTHROPIC_MODEL_QUALITY')
        : options.modelPreference === 'cost'
          ? env('CAD_ANTHROPIC_MODEL_COST')
          : env('CAD_ANTHROPIC_MODEL')) ??
      env('CAD_ANTHROPIC_MODEL') ??
      'claude-3-5-sonnet-latest';

    const system = options.messages.find((m) => m.role === 'system')?.content ?? '';
    const user = options.messages
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
      .join('\n\n');

    let res: Response;
    try {
      res = await fetch(`${anthropicBaseUrl()}/messages`, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          system,
          messages: [{ role: 'user', content: user }],
          temperature: options.temperature ?? 0.2
        })
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, provider, model, content: '', error: message };
    }

    const requestId = res.headers.get('request-id') || undefined;
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const message =
        data && typeof data === 'object'
          ? JSON.stringify((data as Record<string, unknown>).error ?? data)
          : `HTTP ${res.status}`;
      return {
        ok: false,
        provider,
        model,
        content: '',
        error: message,
        ...(requestId ? { requestId } : {})
      };
    }
    const extracted = extractTextFromAnthropic(data);
    return {
      ok: true,
      provider,
      model,
      content: extracted.text,
      ...(extracted.usage?.in !== undefined ? { inputTokens: extracted.usage.in } : {}),
      ...(extracted.usage?.out !== undefined ? { outputTokens: extracted.usage.out } : {}),
      ...(requestId ? { requestId } : {})
    };
  }

  // --- Google Gemini provider ---
  if (provider === 'gemini') {
    const apiKey = secret('CAD_GEMINI_API_KEY') ?? env('GEMINI_API_KEY') ?? env('GOOGLE_API_KEY');
    if (!apiKey) {
      return {
        ok: false,
        provider,
        model: options.model ?? 'unknown',
        content: '',
        error: 'Missing Gemini API key. Set CAD_GEMINI_API_KEY, GEMINI_API_KEY, or GOOGLE_API_KEY.'
      };
    }

    const model =
      options.model ??
      (options.modelPreference === 'quality'
        ? env('CAD_GEMINI_MODEL_QUALITY')
        : options.modelPreference === 'cost'
          ? env('CAD_GEMINI_MODEL_COST')
          : env('CAD_GEMINI_MODEL')) ??
      env('CAD_GEMINI_MODEL') ??
      'gemini-2.0-flash';

    const geminiMessages = options.messages.map((m) => {
      if (m.role === 'system')
        return { role: 'user' as const, parts: [{ text: `[SYSTEM INSTRUCTION]\n${m.content}` }] };
      return {
        role: m.role === 'assistant' ? ('model' as const) : ('user' as const),
        parts: [{ text: m.content }]
      };
    });

    // Gemini doesn't allow consecutive same-role messages, merge if needed
    const mergedMessages: typeof geminiMessages = [];
    for (const msg of geminiMessages) {
      const prev = mergedMessages[mergedMessages.length - 1];
      if (prev && prev.role === msg.role) {
        prev.parts.push(...msg.parts);
      } else {
        mergedMessages.push({ ...msg, parts: [...msg.parts] });
      }
    }

    let res: Response;
    try {
      res = await fetch(`${geminiBaseUrl()}/models/${model}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: mergedMessages,
          generationConfig: {
            temperature: options.temperature ?? 0.2,
            ...(options.jsonOnly ? { responseMimeType: 'application/json' } : {})
          }
        })
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, provider, model, content: '', error: message };
    }

    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const message =
        data && typeof data === 'object'
          ? JSON.stringify((data as Record<string, unknown>).error ?? data)
          : `HTTP ${res.status}`;
      return { ok: false, provider, model, content: '', error: message };
    }
    const extracted = extractTextFromGemini(data);
    return {
      ok: true,
      provider,
      model,
      content: extracted.text,
      ...(extracted.usage?.in !== undefined ? { inputTokens: extracted.usage.in } : {}),
      ...(extracted.usage?.out !== undefined ? { outputTokens: extracted.usage.out } : {})
    };
  }

  // --- Ollama provider ---
  const model = options.model ?? env('CAD_OLLAMA_MODEL') ?? 'llama3.1';
  const url = `${ollamaBaseUrl()}/api/chat`;
  const seedText = options.messages.map((m) => m.content).join('\n');

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: options.messages,
        stream: false,
        format: options.jsonOnly ? 'json' : undefined,
        options: {
          temperature: options.temperature ?? 0.2,
          seed: parseInt(sha256Hex(seedText).slice(0, 8), 16)
        }
      })
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, provider, model, content: '', error: message };
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object'
        ? JSON.stringify((data as Record<string, unknown>).error ?? data)
        : `HTTP ${res.status}`;
    return { ok: false, provider, model, content: '', error: message };
  }
  const extracted = extractTextFromOllama(data);
  return {
    ok: true,
    provider,
    model,
    content: extracted.text,
    ...(extracted.usage?.in !== undefined ? { inputTokens: extracted.usage.in } : {}),
    ...(extracted.usage?.out !== undefined ? { outputTokens: extracted.usage.out } : {})
  };
}
