const PACKAGE_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const TRUSTED_GOOGLE_IMAGE_HOST_PREFIXES = [
  'https://play-lh.googleusercontent.com/',
  'https://lh3.googleusercontent.com/',
];

export type FetchLike = typeof fetch;

export function isTrustedGooglePlayIconUrl(candidate: string): boolean {
  return (
    candidate.length <= 512 &&
    TRUSTED_GOOGLE_IMAGE_HOST_PREFIXES.some((prefix) => candidate.startsWith(prefix))
  );
}

/**
 * Fetches the official app icon URL from Google Play's public listing page
 * for a strictly validated reverse-DNS Android package name.
 * Never throws: returns null cleanly when unpublished or unreachable.
 */
export async function fetchGooglePlayStoreIconUrl(
  packageName: string | null | undefined,
  fetchFn: FetchLike = fetch,
): Promise<string | null> {
  const pkg = packageName?.trim();
  if (!pkg || !PACKAGE_REGEX.test(pkg)) {
    return null;
  }

  try {
    const storeUrl = `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}`;
    const response = await fetchFn(storeUrl, {
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': 'ESS-Publisher-Control-Center/1.0',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      return null;
    }

    const html = await response.text();
    const matchForward = html.match(
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    );
    const matchReverse = html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["'][^>]*>/i,
    );
    const rawUrl = (matchForward?.[1] ?? matchReverse?.[1] ?? '').replace(/&amp;/g, '&').trim();
    if (!rawUrl || !isTrustedGooglePlayIconUrl(rawUrl)) {
      return null;
    }

    return rawUrl;
  } catch {
    return null;
  }
}
