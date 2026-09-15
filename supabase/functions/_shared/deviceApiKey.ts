// Device API keys are stored as a SHA-256 hash (+ last 4 chars for display)
// instead of plaintext — see the security_hardening migration. The raw key
// is only ever shown to the caller once, at creation/rotation time.
export function generateApiKey(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function hashApiKey(rawKey: string): Promise<string> {
  const data = new TextEncoder().encode(rawKey)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function lastFour(rawKey: string): string {
  return rawKey.slice(-4)
}
