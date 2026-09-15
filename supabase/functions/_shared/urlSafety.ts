// Partial SSRF mitigation for user-supplied webhook URLs: blocks the
// obvious/naive payloads (localhost, cloud metadata IP, private ranges)
// by literal host/IP inspection. This is NOT a full DNS-rebinding-proof
// check (it doesn't resolve hostnames), but combined with restricting
// which endpoints accept an arbitrary URL in the first place (admin-only,
// see notifications/index.ts) it meaningfully raises the bar.
const BLOCKED_HOSTNAMES = new Set(['localhost', '0.0.0.0'])

function isPrivateIPv4(host: string): boolean {
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return false
  const [a, b] = parts
  if (a === 127) return true // loopback
  if (a === 10) return true // RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true // RFC1918
  if (a === 192 && b === 168) return true // RFC1918
  if (a === 169 && b === 254) return true // link-local, incl. cloud metadata (169.254.169.254)
  return false
}

export function isSafeWebhookUrl(rawUrl: string): { safe: boolean; reason?: string } {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return { safe: false, reason: 'Not a valid URL' }
  }

  if (url.protocol !== 'https:') {
    return { safe: false, reason: 'Only https:// URLs are allowed' }
  }

  const hostname = url.hostname.toLowerCase()
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { safe: false, reason: 'That host is not allowed' }
  }
  if (hostname === '::1' || hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80')) {
    return { safe: false, reason: 'That host is not allowed' }
  }
  if (isPrivateIPv4(hostname)) {
    return { safe: false, reason: 'That host is not allowed' }
  }

  return { safe: true }
}
