export type GitProvider = 'gitlab' | 'bitbucket';

export interface NormalizedFileChange {
  oldPath: string;
  newPath: string;
  newFile: boolean;
  deletedFile: boolean;
  renamedFile: boolean;
  diff: string;
}

export interface PullRequestContext {
  provider: GitProvider;
  requestTypeLabel: 'Merge Request' | 'Pull Request';
  id: string;
  projectLabel: string;
  title: string;
  description?: string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  changes: NormalizedFileChange[];
}

export interface FormattedDiffResult {
  formattedDiffs: string;
  filesAnalyzed: number;
  filesSkipped: number;
}

const LOCK_FILE_REGEX = /package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|go\.sum/i;
const MINIFIED_FILE_REGEX = /\.min\.(js|css)$/i;
const ASSET_FILE_REGEX = /\.(png|jpe?g|gif|svg|ico|webp|mp4|webm|woff2?|eot|ttf|pdf|zip|tar|gz)$/i;

const MAX_FILE_DIFF_CHARS = 15000;
const MAX_TOTAL_DIFF_CHARS = 120000;

function stripDiffPrefix(rawPath: string): string {
  let cleaned = rawPath.trim();
  if (cleaned.startsWith('"') && cleaned.endsWith('"')) {
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned === '/dev/null') {
    return '';
  }
  cleaned = cleaned.replace(/^(?:a|b)\//, '');
  cleaned = cleaned.replace(/^(?:src|dst):\/\//, '');
  return cleaned;
}

function parseDiffGitHeaderPaths(headerLine: string): { oldPath: string; newPath: string } {
  const remainder = headerLine.slice('diff --git '.length).trim();

  // Handle quoted paths (e.g. "a/file with spaces.ts" "b/file with spaces.ts")
  const quotedMatch = remainder.match(/^"([^"]+)"\s+"([^"]+)"$/);
  if (quotedMatch) {
    return {
      oldPath: stripDiffPrefix(quotedMatch[1]),
      newPath: stripDiffPrefix(quotedMatch[2]),
    };
  }

  // Handle Bitbucket Server src://... dst://... or standard a/... b/...
  const prefixBoundaryMatch = remainder.match(/^(\S+)\s+((?:b\/|dst:\/\/|"b\/|"dst:\/\/).+)$/);
  if (prefixBoundaryMatch) {
    return {
      oldPath: stripDiffPrefix(prefixBoundaryMatch[1]),
      newPath: stripDiffPrefix(prefixBoundaryMatch[2]),
    };
  }

  const parts = remainder.split(/\s+/);
  if (parts.length >= 2) {
    const mid = Math.floor(parts.length / 2);
    return {
      oldPath: stripDiffPrefix(parts.slice(0, mid).join(' ')),
      newPath: stripDiffPrefix(parts.slice(mid).join(' ')),
    };
  }

  const single = stripDiffPrefix(remainder);
  return { oldPath: single, newPath: single };
}

/**
 * Parses a raw unified git diff (such as Bitbucket Server `.diff` or Bitbucket Cloud `/diff`)
 * into normalized per-file change objects.
 */
export function parseUnifiedDiff(rawDiff: string): NormalizedFileChange[] {
  if (!rawDiff || !rawDiff.trim()) {
    return [];
  }

  const normalizedText = rawDiff.replace(/\r\n/g, '\n');
  const blocks = normalizedText.split(/^diff --git /m).filter((b) => b.trim() !== '');
  const changes: NormalizedFileChange[] = [];

  for (const rawBlock of blocks) {
    const block = `diff --git ${rawBlock}`;
    const lines = block.split('\n');
    const headerPaths = parseDiffGitHeaderPaths(lines[0]);

    let oldPath = headerPaths.oldPath;
    let newPath = headerPaths.newPath;
    let newFile = false;
    let deletedFile = false;
    let renamedFile = false;
    let hunkStartIndex = -1;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('@@')) {
        hunkStartIndex = i;
        break;
      }
      if (line.startsWith('new file mode ')) {
        newFile = true;
      } else if (line.startsWith('deleted file mode ')) {
        deletedFile = true;
      } else if (line.startsWith('rename from ')) {
        renamedFile = true;
        oldPath = stripDiffPrefix(line.slice('rename from '.length));
      } else if (line.startsWith('rename to ')) {
        renamedFile = true;
        newPath = stripDiffPrefix(line.slice('rename to '.length));
      } else if (line.startsWith('--- ')) {
        const parsedOld = stripDiffPrefix(line.slice(4));
        if (!parsedOld) {
          newFile = true;
        } else {
          oldPath = parsedOld;
        }
      } else if (line.startsWith('+++ ')) {
        const parsedNew = stripDiffPrefix(line.slice(4));
        if (!parsedNew) {
          deletedFile = true;
        } else {
          newPath = parsedNew;
        }
      }
    }

    if (!renamedFile && oldPath && newPath && oldPath !== newPath && !newFile && !deletedFile) {
      renamedFile = true;
    }

    const diffBody = hunkStartIndex !== -1 ? lines.slice(hunkStartIndex).join('\n').trimEnd() : '';

    changes.push({
      oldPath: oldPath || newPath,
      newPath: newPath || oldPath,
      newFile,
      deletedFile,
      renamedFile,
      diff: diffBody,
    });
  }

  return changes;
}

/**
 * Filters out lockfiles, minified assets, and binaries, and formats diffs with size guards.
 */
export function formatDiffsForReview(changes: NormalizedFileChange[]): FormattedDiffResult {
  let formattedDiffs = '';
  let filesAnalyzed = 0;
  let filesSkipped = 0;

  for (const change of changes) {
    const filename = change.newPath || change.oldPath;
    if (!filename) {
      continue;
    }

    if (
      LOCK_FILE_REGEX.test(filename) ||
      MINIFIED_FILE_REGEX.test(filename) ||
      ASSET_FILE_REGEX.test(filename)
    ) {
      filesSkipped++;
      continue;
    }

    if (!change.diff || change.diff.trim() === '') {
      continue;
    }

    formattedDiffs += `--- FILE: ${filename} ---\n`;
    if (change.newFile) {
      formattedDiffs += `[NEW FILE]\n`;
    } else if (change.deletedFile) {
      formattedDiffs += `[DELETED FILE]\n`;
    } else if (change.renamedFile) {
      formattedDiffs += `[RENAMED FROM: ${change.oldPath}]\n`;
    }

    if (change.diff.length > MAX_FILE_DIFF_CHARS) {
      formattedDiffs +=
        change.diff.substring(0, MAX_FILE_DIFF_CHARS) +
        '\n... [DIFF TRUNCATED due to size] ...\n';
    } else {
      formattedDiffs += change.diff + '\n';
    }

    formattedDiffs += `\n`;
    filesAnalyzed++;
  }

  if (formattedDiffs.length > MAX_TOTAL_DIFF_CHARS) {
    formattedDiffs =
      formattedDiffs.substring(0, MAX_TOTAL_DIFF_CHARS) +
      '\n\n... [TOTAL DIFFS TRUNCATED TO OPTIMIZE RESPONSE TIME] ...';
  }

  return { formattedDiffs, filesAnalyzed, filesSkipped };
}
