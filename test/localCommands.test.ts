import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalStackUpResult } from '../src/local/localStack.js';

const resolveProjectLayoutMock = vi.fn();
const runDoctorMock = vi.fn();
const localStackUpMock = vi.fn();
const seedDemoDataMock = vi.fn();

vi.mock('../src/runtime/projectLayout.js', () => ({
  resolveProjectLayout: resolveProjectLayoutMock
}));

vi.mock('../src/runtime/doctor.js', () => ({
  runDoctor: runDoctorMock
}));

vi.mock('../src/local/localStack.js', () => ({
  localStackUp: localStackUpMock,
  localStackDown: vi.fn(),
  localStackStatus: vi.fn()
}));

vi.mock('../src/demo/seed.js', () => ({
  seedDemoData: seedDemoDataMock
}));

describe('local command JSON contracts', () => {
  const stdoutSpy = vi.spyOn(process.stdout, 'write');
  const stderrSpy = vi.spyOn(process.stderr, 'write');

  beforeEach(() => {
    stdoutSpy.mockImplementation(() => true);
    stderrSpy.mockImplementation(() => true);
    resolveProjectLayoutMock.mockResolvedValue({
      projectRoot: '/tmp/contextos',
      projectRootSource: 'cwd',
      manifestPath: '/tmp/contextos/.cad/project.json',
      cadRuntimeRoot: '/tmp/contextos/.cad',
      contextRoot: '/tmp/contextos/Context',
      iterationsRoot: '/tmp/contextos/Iterations',
      registriesRoot: '/tmp/contextos/.cad/registries'
    });
    runDoctorMock.mockResolvedValue({
      ok: true,
      summary: { pass: 3, warn: 0, fail: 0 },
      checks: []
    });
    seedDemoDataMock.mockResolvedValue({
      seeded_sessions: ['demo_codex_prefix'],
      uploaded_usage_events: 2
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    process.exitCode = undefined;
  });

  it('writes deterministic JSON for local up and includes demo payloads', async () => {
    const result: LocalStackUpResult = {
      ok: true,
      mode: 'lite',
      backend: 'lite',
      web_url: 'http://localhost:3000',
      processes: [],
      warnings: ['started in lite mode']
    };
    localStackUpMock.mockResolvedValue(result);

    const { createLocalCommands } = await import('../src/cli/localCommands.js');
    const command = createLocalCommands();
    await command.parseAsync(['node', 'local', 'up', '--lite', '--demo', '--json'], {
      from: 'node'
    });

    expect(stderrSpy).not.toHaveBeenCalled();
    expect(stdoutSpy).toHaveBeenCalledTimes(1);

    const payload = JSON.parse(String(stdoutSpy.mock.calls[0]?.[0])) as {
      ok: boolean;
      mode: string;
      backend: string;
      mode_selected: string;
      warnings: string[];
      demo: { seeded_sessions: string[]; uploaded_usage_events: number };
    };

    expect(payload.ok).toBe(true);
    expect(payload.mode).toBe('lite');
    expect(payload.backend).toBe('lite');
    expect(payload.mode_selected).toBe('lite');
    expect(payload.warnings).toEqual(['started in lite mode']);
    expect(payload.demo.seeded_sessions).toEqual(['demo_codex_prefix']);
    expect(payload.demo.uploaded_usage_events).toBe(2);
    expect(localStackUpMock).toHaveBeenCalledWith(
      expect.objectContaining({
        quietForeground: true
      })
    );
  });
});
