import { extractApiErrorMessage, performHttpGet } from '../httpClient';
import {
  parseUnifiedDiff,
  type NormalizedFileChange,
  type PullRequestContext,
} from '../diffFormatter';

export interface BitbucketFetchParams {
  prUrl: string;
  bitbucketUrl: string;
  bitbucketUsername?: string;
  bitbucketToken: string;
  bypassSsl: boolean;
}

export type ParsedBitbucketPr =
  | {
      deployment: 'server';
      apiBaseUrl: string;
      projectKey: string;
      repoSlug: string;
      prId: string;
      projectLabel: string;
    }
  | {
      deployment: 'cloud';
      apiBaseUrl: string;
      workspace: string;
      repoSlug: string;
      prId: string;
      projectLabel: string;
    };

interface BitbucketServerJsonDiffSegment {
  type?: string;
  lines?: Array<{ line?: string }>;
}

interface BitbucketServerJsonDiffHunk {
  sourceLine?: number;
  sourceSpan?: number;
  destinationLine?: number;
  destinationSpan?: number;
  segments?: BitbucketServerJsonDiffSegment[];
}

interface BitbucketServerJsonDiffEntry {
  source?: { toString?: string } | null;
  destination?: { toString?: string } | null;
  hunks?: BitbucketServerJsonDiffHunk[];
}

/**
 * Parses both Bitbucket Server / Data Center (On-Premise) PR URLs and Bitbucket Cloud PR URLs.
 *
 * Supported On-Premise formats:
 * - https://bitbucket.company.com/projects/PROJ/repos/my-repo/pull-requests/42
 * - https://git.company.com/bitbucket/projects/PROJ/repos/my-repo/pull-requests/42/overview
 * - https://bitbucket.company.com/users/jdoe/repos/my-repo/pull-requests/42
 *
 * Supported Cloud format:
 * - https://bitbucket.org/workspace/my-repo/pull-requests/42
 */
export function parseBitbucketPrUrl(
  prUrl: string,
  bitbucketBaseUrl?: string
): ParsedBitbucketPr {
  try {
    const url = new URL(prUrl);
    const configuredBase = bitbucketBaseUrl?.trim() ? new URL(bitbucketBaseUrl.trim()) : null;

    if (configuredBase && url.hostname.toLowerCase() !== configuredBase.hostname.toLowerCase()) {
      console.warn(
        `PR URL host (${url.hostname}) does not match the configured Bitbucket URL host (${configuredBase.hostname}). Proceeding anyway.`
      );
    }

    const pathname = url.pathname;

    // 1. Check Bitbucket Server / Data Center (On-Premise) pattern first
    // Matches optional context path prefix followed by /projects/<key>/repos/<slug>/pull-requests/<id>
    // or /users/<user>/repos/<slug>/pull-requests/<id>
    const serverMatch = pathname.match(
      /^(.*?)\/(projects|users)\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/i
    );

    if (serverMatch) {
      const detectedContextPath = serverMatch[1].replace(/\/+$/, '');
      const scopeType = serverMatch[2].toLowerCase();
      const rawKey = decodeURIComponent(serverMatch[3]);
      const repoSlug = decodeURIComponent(serverMatch[4]);
      const prId = serverMatch[5];

      const projectKey = scopeType === 'users' && !rawKey.startsWith('~') ? `~${rawKey}` : rawKey;

      let apiBaseUrl: string;
      if (configuredBase) {
        const basePath = configuredBase.pathname.replace(/\/+$/, '');
        // If the configured base URL didn't include a context path but the PR URL has one, adopt it
        const effectivePath = basePath || detectedContextPath;
        apiBaseUrl = `${configuredBase.origin}${effectivePath}`;
      } else {
        apiBaseUrl = `${url.origin}${detectedContextPath}`;
      }

      return {
        deployment: 'server',
        apiBaseUrl,
        projectKey,
        repoSlug,
        prId,
        projectLabel: `${projectKey}/${repoSlug}`,
      };
    }

    // 2. Check Bitbucket Cloud pattern: /{workspace}/{repo_slug}/pull-requests/{id}
    const isCloudHost =
      url.hostname.toLowerCase() === 'bitbucket.org' ||
      url.hostname.toLowerCase() === 'api.bitbucket.org' ||
      configuredBase?.hostname.toLowerCase() === 'bitbucket.org';

    const cloudMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/i);

    if (isCloudHost && cloudMatch) {
      const workspace = decodeURIComponent(cloudMatch[1]);
      const repoSlug = decodeURIComponent(cloudMatch[2]);
      const prId = cloudMatch[3];

      return {
        deployment: 'cloud',
        apiBaseUrl: 'https://api.bitbucket.org/2.0',
        workspace,
        repoSlug,
        prId,
        projectLabel: `${workspace}/${repoSlug}`,
      };
    }

    throw new Error(
      "Could not recognize Bitbucket Pull Request URL format. Expected '/projects/<KEY>/repos/<REPO>/pull-requests/<ID>' (On-Premise) or '/<workspace>/<repo>/pull-requests/<ID>' (Cloud)."
    );
  } catch (err) {
    throw new Error(`Failed to parse Bitbucket PR URL: ${(err as Error).message}`);
  }
}

function buildBitbucketAuthHeader(token: string, username?: string): string {
  const trimmedUser = username?.trim();
  if (trimmedUser) {
    const encoded = Buffer.from(`${trimmedUser}:${token}`).toString('base64');
    return `Basic ${encoded}`;
  }
  return `Bearer ${token}`;
}

async function fetchBitbucketResource(
  url: string,
  authHeader: string,
  accept: string,
  bypassSsl: boolean
): Promise<{ statusCode: number; body: string; contentType: string }> {
  const response = await performHttpGet(
    {
      url,
      headers: {
        Authorization: authHeader,
        Accept: accept,
        'User-Agent': 'Code-Reviewer-Agent',
      },
      bypassSsl,
    },
    'Bitbucket API'
  );

  const rawContentType = response.headers['content-type'];
  const contentType = Array.isArray(rawContentType)
    ? rawContentType[0] || ''
    : rawContentType || '';

  return {
    statusCode: response.statusCode,
    body: response.body,
    contentType: contentType.toLowerCase(),
  };
}

function convertBitbucketServerJsonDiffs(diffs: BitbucketServerJsonDiffEntry[]): NormalizedFileChange[] {
  const changes: NormalizedFileChange[] = [];

  for (const entry of diffs) {
    const oldPath = entry.source?.toString || '';
    const newPath = entry.destination?.toString || '';
    const newFile = !oldPath && Boolean(newPath);
    const deletedFile = Boolean(oldPath) && !newPath;
    const renamedFile = Boolean(oldPath && newPath && oldPath !== newPath);

    const hunks = Array.isArray(entry.hunks) ? entry.hunks : [];
    const hunkLines: string[] = [];

    for (const hunk of hunks) {
      const srcLine = hunk.sourceLine ?? 0;
      const srcSpan = hunk.sourceSpan ?? 0;
      const dstLine = hunk.destinationLine ?? 0;
      const dstSpan = hunk.destinationSpan ?? 0;
      hunkLines.push(`@@ -${srcLine},${srcSpan} +${dstLine},${dstSpan} @@`);

      const segments = Array.isArray(hunk.segments) ? hunk.segments : [];
      for (const segment of segments) {
        const prefix =
          segment.type === 'ADDED' ? '+' : segment.type === 'REMOVED' ? '-' : ' ';
        const lines = Array.isArray(segment.lines) ? segment.lines : [];
        for (const lineObj of lines) {
          hunkLines.push(`${prefix}${lineObj.line ?? ''}`);
        }
      }
    }

    changes.push({
      oldPath: oldPath || newPath,
      newPath: newPath || oldPath,
      newFile,
      deletedFile,
      renamedFile,
      diff: hunkLines.join('\n'),
    });
  }

  return changes;
}

export async function fetchBitbucketPullRequest(
  params: BitbucketFetchParams
): Promise<PullRequestContext> {
  const { prUrl, bitbucketUrl, bitbucketUsername, bitbucketToken, bypassSsl } = params;
  const parsed = parseBitbucketPrUrl(prUrl, bitbucketUrl);
  const authHeader = buildBitbucketAuthHeader(bitbucketToken, bitbucketUsername);

  if (parsed.deployment === 'server') {
    const basePrEndpoint = `${parsed.apiBaseUrl}/rest/api/1.0/projects/${encodeURIComponent(
      parsed.projectKey
    )}/repos/${encodeURIComponent(parsed.repoSlug)}/pull-requests/${parsed.prId}`;

    // 1. Fetch PR metadata
    const metaRes = await fetchBitbucketResource(
      basePrEndpoint,
      authHeader,
      'application/json',
      bypassSsl
    );

    if (metaRes.statusCode < 200 || metaRes.statusCode >= 300) {
      throw new Error(extractApiErrorMessage(metaRes.statusCode, metaRes.body, 'Bitbucket API'));
    }

    let meta: any;
    try {
      meta = JSON.parse(metaRes.body);
    } catch (err) {
      throw new Error(`Failed to parse Bitbucket PR metadata JSON: ${(err as Error).message}`);
    }

    // 2. Fetch raw unified diff (.diff), falling back to structured JSON /diff if needed
    let changes: NormalizedFileChange[] = [];
    const rawDiffRes = await fetchBitbucketResource(
      `${basePrEndpoint}.diff`,
      authHeader,
      'text/plain, */*',
      bypassSsl
    );

    if (
      rawDiffRes.statusCode >= 200 &&
      rawDiffRes.statusCode < 300 &&
      !rawDiffRes.contentType.includes('application/json')
    ) {
      changes = parseUnifiedDiff(rawDiffRes.body);
    } else if (rawDiffRes.statusCode === 406 || rawDiffRes.statusCode === 415 || rawDiffRes.contentType.includes('application/json')) {
      const jsonDiffRes = await fetchBitbucketResource(
        `${basePrEndpoint}/diff?contextLines=3`,
        authHeader,
        'application/json',
        bypassSsl
      );
      if (jsonDiffRes.statusCode < 200 || jsonDiffRes.statusCode >= 300) {
        throw new Error(
          extractApiErrorMessage(jsonDiffRes.statusCode, jsonDiffRes.body, 'Bitbucket Diff API')
        );
      }
      const jsonDiffData = JSON.parse(jsonDiffRes.body);
      changes = convertBitbucketServerJsonDiffs(
        Array.isArray(jsonDiffData?.diffs) ? jsonDiffData.diffs : []
      );
    } else {
      throw new Error(
        extractApiErrorMessage(rawDiffRes.statusCode, rawDiffRes.body, 'Bitbucket Diff API')
      );
    }

    return {
      provider: 'bitbucket',
      requestTypeLabel: 'Pull Request',
      id: parsed.prId,
      projectLabel: parsed.projectLabel,
      title: meta?.title || 'Untitled',
      description: meta?.description || '',
      author:
        meta?.author?.user?.displayName ||
        meta?.author?.user?.name ||
        meta?.author?.user?.slug ||
        'Unknown',
      sourceBranch: meta?.fromRef?.displayId || meta?.fromRef?.id || 'unknown',
      targetBranch: meta?.toRef?.displayId || meta?.toRef?.id || 'unknown',
      changes,
    };
  }

  // Bitbucket Cloud (API 2.0)
  const cloudBasePrEndpoint = `${parsed.apiBaseUrl}/repositories/${encodeURIComponent(
    parsed.workspace
  )}/${encodeURIComponent(parsed.repoSlug)}/pullrequests/${parsed.prId}`;

  const [metaRes, diffRes] = await Promise.all([
    fetchBitbucketResource(cloudBasePrEndpoint, authHeader, 'application/json', bypassSsl),
    fetchBitbucketResource(`${cloudBasePrEndpoint}/diff`, authHeader, 'text/plain, */*', bypassSsl),
  ]);

  if (metaRes.statusCode < 200 || metaRes.statusCode >= 300) {
    throw new Error(extractApiErrorMessage(metaRes.statusCode, metaRes.body, 'Bitbucket Cloud API'));
  }
  if (diffRes.statusCode < 200 || diffRes.statusCode >= 300) {
    throw new Error(
      extractApiErrorMessage(diffRes.statusCode, diffRes.body, 'Bitbucket Cloud Diff API')
    );
  }

  let meta: any;
  try {
    meta = JSON.parse(metaRes.body);
  } catch (err) {
    throw new Error(`Failed to parse Bitbucket Cloud PR metadata JSON: ${(err as Error).message}`);
  }

  return {
    provider: 'bitbucket',
    requestTypeLabel: 'Pull Request',
    id: parsed.prId,
    projectLabel: parsed.projectLabel,
    title: meta?.title || 'Untitled',
    description: meta?.description || '',
    author:
      meta?.author?.display_name ||
      meta?.author?.nickname ||
      meta?.author?.username ||
      'Unknown',
    sourceBranch: meta?.source?.branch?.name || 'unknown',
    targetBranch: meta?.destination?.branch?.name || 'unknown',
    changes: parseUnifiedDiff(diffRes.body),
  };
}
