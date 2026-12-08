import type { GitProvider } from './diffFormatter';

/**
 * Infers the Git hosting provider from a Merge Request / Pull Request URL.
 */
export function detectProviderFromUrl(rawUrl: string): GitProvider | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl.trim());
    const pathname = parsed.pathname;
    const hostname = parsed.hostname.toLowerCase();

    if (/\/(?:-\/)?merge_requests\/\d+(?:\/|$)/i.test(pathname)) {
      return 'gitlab';
    }

    if (
      /\/(?:projects|users)\/[^/]+\/repos\/[^/]+\/pull-requests\/\d+(?:\/|$)/i.test(pathname) ||
      (hostname.includes('bitbucket') && /\/pull-requests\/\d+(?:\/|$)/i.test(pathname)) ||
      /\/pullrequests\/\d+(?:\/|$)/i.test(pathname)
    ) {
      return 'bitbucket';
    }

    if (hostname.includes('gitlab')) {
      return 'gitlab';
    }

    return null;
  } catch {
    return null;
  }
}
