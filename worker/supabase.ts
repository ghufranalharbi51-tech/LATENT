export type SupabaseEnv = {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
};

export function projectOrigin(value?: string) {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'https:' && /^[a-z0-9-]+\.supabase\.co$/.test(url.hostname)
      && !url.username && !url.password && !url.port && url.pathname === '/' && !url.search && !url.hash) {
      return url.origin;
    }
  } catch {
    // The caller reports a sanitized configuration error.
  }
}

export function isSupabaseSecret(value?: string): value is string {
  return typeof value === 'string' && /^sb_secret_[A-Za-z0-9_-]+$/.test(value);
}
