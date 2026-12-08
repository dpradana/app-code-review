import { extractApiErrorMessage, performHttpGet } from '../httpClient';
import type { NormalizedFileChange, PullRequestContext } from '../diffFormatter';

export interface GitLabFetchParams {
  mrUrl: string;
  gitlabPrivateUrl: string;
  gitlabToken: string;
  bypassSsl: boolean;
}

interface GitLabRawChange {
  old_path?: string;
  new_path?: string;
  new_file?: boolean;
  deleted_file?: boolean;
  renamed_file?: boolean;
  diff?: string;
}

export function parseGitLabMrUrl(
  mrUrl: string,
  gitlabPrivateUrl: string
): { projectPath: string; mrIid: string } {
  try {
    const url = new URL(mrUrl);
    const privateUrlObj = new URL(gitlabPrivateUrl);

    if (url.hostname.toLowerCase() !== privateUrlObj.hostname.toLowerCase()) {
      console.warn(
        `MR URL host (${url.hostname}) does not match the configured GitLab URL host (${privateUrlObj.hostname}). Proceeding anyway.`
      );
    }

    const pathname = url.pathname;
    const mrMarkerIndex = pathname.indexOf('/merge_requests/');
    const altMrMarkerIndex = pathname.indexOf('/-/merge_requests/');

    let marker = '';
    let index = -1;

    if (altMrMarkerIndex !== -1) {
      marker = '/-/merge_requests/';
      index = altMrMarkerIndex;
    } else if (mrMarkerIndex !== -1) {
      marker = '/merge_requests/';
      index = mrMarkerIndex;
    } else {
      throw new Error("Could not find '/merge_requests/' or '/-/merge_requests/' in the MR URL path.");
    }

    let projectPath = pathname.substring(0, index);
    if (projectPath.startsWith('/')) {
      projectPath = projectPath.substring(1);
    }

    if (!projectPath) {
      throw new Error('Extracted project path is empty.');
    }

    const afterMarker = pathname.substring(index + marker.length);
    const mrIid = afterMarker.split('/')[0];

    if (!mrIid || isNaN(Number(mrIid))) {
      throw new Error(`Invalid Merge Request ID extracted: "${mrIid}"`);
    }

    return { projectPath, mrIid };
  } catch (err) {
    throw new Error(`Failed to parse GitLab MR URL: ${(err as Error).message}`);
  }
}

async function fetchGitLabJson(
  baseUrl: string,
  path: string,
  token: string,
  bypassSsl: boolean
): Promise<any> {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  const response = await performHttpGet(
    {
      url,
      headers: {
        'PRIVATE-TOKEN': token,
        Accept: 'application/json',
        'User-Agent': 'Code-Reviewer-Agent',
      },
      bypassSsl,
    },
    'GitLab API'
  );

  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(extractApiErrorMessage(response.statusCode, response.body, 'GitLab API'));
  }

  try {
    return JSON.parse(response.body);
  } catch (err) {
    throw new Error(`Failed to parse GitLab response JSON: ${(err as Error).message}`);
  }
}

export async function fetchGitLabMergeRequest(
  params: GitLabFetchParams
): Promise<PullRequestContext> {
  const { mrUrl, gitlabPrivateUrl, gitlabToken, bypassSsl } = params;
  const { projectPath, mrIid } = parseGitLabMrUrl(mrUrl, gitlabPrivateUrl);

  const encodedProjectPath = encodeURIComponent(projectPath);
  const changesEndpoint = `/api/v4/projects/${encodedProjectPath}/merge_requests/${mrIid}/changes`;

  const mrChanges = await fetchGitLabJson(gitlabPrivateUrl, changesEndpoint, gitlabToken, bypassSsl);

  const rawChanges: GitLabRawChange[] = Array.isArray(mrChanges?.changes) ? mrChanges.changes : [];
  const normalizedChanges: NormalizedFileChange[] = rawChanges.map((change) => ({
    oldPath: change.old_path || change.new_path || '',
    newPath: change.new_path || change.old_path || '',
    newFile: Boolean(change.new_file),
    deletedFile: Boolean(change.deleted_file),
    renamedFile: Boolean(change.renamed_file),
    diff: change.diff || '',
  }));

  return {
    provider: 'gitlab',
    requestTypeLabel: 'Merge Request',
    id: mrIid,
    projectLabel: projectPath,
    title: mrChanges?.title || 'Untitled',
    description: mrChanges?.description || '',
    author: mrChanges?.author?.name || mrChanges?.author?.username || 'Unknown',
    sourceBranch: mrChanges?.source_branch || 'unknown',
    targetBranch: mrChanges?.target_branch || 'unknown',
    changes: normalizedChanges,
  };
}
