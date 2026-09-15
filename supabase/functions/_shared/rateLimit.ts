// Fixed-window rate limiting backed by the rate_limit_counters table /
// increment_rate_limit() RPC (see the security_hardening migration).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

export async function checkRateLimit(
  supabase: SupabaseClient,
  key: string,
  limit: number,
  windowSeconds: number
): Promise<boolean> {
  const windowMs = windowSeconds * 1000
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs).toISOString()

  const { data, error } = await supabase.rpc('increment_rate_limit', {
    p_key: key,
    p_window_start: windowStart,
    p_limit: limit,
  })

  // Fail open: if the rate-limit check itself errors (e.g. transient DB
  // issue), don't take down the real feature over it — just don't block.
  if (error) {
    console.error('Rate limit check failed, allowing request:', error)
    return true
  }

  return data === true
}

export function rateLimitResponse(corsHeaders: Record<string, string>): Response {
  return new Response(
    JSON.stringify({ error: 'Too many requests. Please slow down and try again shortly.' }),
    { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  )
}
