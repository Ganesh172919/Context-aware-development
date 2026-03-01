import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnvConfig } from '@/lib/config/env';

export function createAdminClient(): SupabaseClient {
  const config = getEnvConfig();
  const url = config.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = config.SUPABASE_SERVICE_ROLE_KEY;
  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}
