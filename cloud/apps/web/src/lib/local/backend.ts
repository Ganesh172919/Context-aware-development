export type LocalBackendMode = 'lite' | 'supabase';

export function getLocalBackendMode(env: NodeJS.ProcessEnv = process.env): LocalBackendMode {
  return env.CONTEXTOS_LOCAL_BACKEND?.trim().toLowerCase() === 'lite' ? 'lite' : 'supabase';
}

export function isLocalLiteMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return getLocalBackendMode(env) === 'lite';
}
