import { createServerClient, type SetAllCookies } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getEnvConfig } from '@/lib/config/env';

export async function createSupabaseServerClient() {
  const config = getEnvConfig();
  const url = config.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = config.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Parameters<SetAllCookies>[0]) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components may throw when attempting to set cookies; middleware handles refresh.
        }
      }
    }
  });
}
