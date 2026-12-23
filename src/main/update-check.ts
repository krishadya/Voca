const LATEST_RELEASE_URL = 'https://api.github.com/repos/krishadya/Voca/releases/latest'
const REQUEST_TIMEOUT_MS = 10_000

function parts(version: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match ? match.slice(1).map(Number) : null
}

export function isNewer(candidate: string, current: string): boolean {
  const next = parts(candidate)
  const now = parts(current)
  if (!next || !now) return false
  const index = next.findIndex((value, position) => value !== now[position])
  return index >= 0 && next[index]! > now[index]!
}

/** The newer public version, or null. Sends nothing about the user, and fails quietly. */
export async function findUpdate(current: string): Promise<string | null> {
  try {
    const response = await fetch(LATEST_RELEASE_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Voca' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!response.ok) return null
    const { tag_name: tag } = (await response.json()) as { tag_name?: unknown }
    return typeof tag === 'string' && isNewer(tag, current) ? tag.replace(/^v/, '') : null
  } catch {
    return null
  }
}
