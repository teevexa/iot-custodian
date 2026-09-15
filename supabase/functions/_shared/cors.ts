// Centralized CORS headers. Defaults to '*' (unchanged behavior) but can be
// locked to the app's real origin(s) in production by setting the
// ALLOWED_ORIGIN function secret (comma-separated list), without needing a
// code change per function.
const configuredOrigins = (Deno.env.get('ALLOWED_ORIGIN') ?? '*')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

export function corsHeadersFor(req: Request, extraAllowedHeaders = ''): Record<string, string> {
  const requestOrigin = req.headers.get('Origin') ?? ''
  const allowOrigin =
    configuredOrigins.includes('*')
      ? '*'
      : configuredOrigins.includes(requestOrigin)
        ? requestOrigin
        : configuredOrigins[0] ?? '*'

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': `authorization, x-client-info, apikey, content-type${extraAllowedHeaders ? `, ${extraAllowedHeaders}` : ''}`,
    Vary: 'Origin',
  }
}
