import { NextRequest, NextResponse } from 'next/server';
import https from 'https';
import { GoogleGenAI } from '@google/genai';

// Custom https fetch utility to support SSL bypass for self-signed certs
async function fetchFromGitLab(
  baseUrl: string,
  path: string,
  token: string,
  bypassSsl: boolean
): Promise<any> {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  
  return new Promise((resolve, reject) => {
    try {
      const urlObj = new URL(url);
      const options: https.RequestOptions = {
        hostname: urlObj.hostname,
        port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method: 'GET',
        headers: {
          'PRIVATE-TOKEN': token,
          'Accept': 'application/json',
          'User-Agent': 'GitLab-Code-Reviewer-Agent'
        },
        rejectUnauthorized: !bypassSsl
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });

        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(data));
            } catch (err) {
              reject(new Error(`Failed to parse GitLab response JSON: ${(err as Error).message}`));
            }
          } else {
            let errorMsg = `GitLab API returned status code ${res.statusCode}`;
            try {
              const errorObj = JSON.parse(data);
              if (errorObj.message || errorObj.error) {
                errorMsg += `: ${errorObj.message || errorObj.error}`;
              }
            } catch {
              if (data.trim()) {
                errorMsg += `: ${data.substring(0, 150)}`;
              }
            }
            reject(new Error(errorMsg));
          }
        });
      });

      req.on('error', (err) => {
        reject(new Error(`GitLab connection error: ${err.message}`));
      });

      req.setTimeout(15000, () => {
        req.destroy();
        reject(new Error('GitLab request timed out (15 seconds)'));
      });

      req.end();
    } catch (err) {
      reject(new Error(`Invalid URL or connection parameters: ${(err as Error).message}`));
    }
  });
}

// Robust GitLab MR URL Parser
function parseGitLabMrUrl(mrUrl: string, gitlabPrivateUrl: string): { projectPath: string; mrIid: string } {
  try {
    const url = new URL(mrUrl);
    const privateUrlObj = new URL(gitlabPrivateUrl);

    // Verify hostname matches (or generally falls back to handling hostname)
    if (url.hostname.toLowerCase() !== privateUrlObj.hostname.toLowerCase()) {
      console.warn(`MR URL host (${url.hostname}) does not match the configured GitLab URL host (${privateUrlObj.hostname}). Proceeding anyway.`);
    }

    const pathname = url.pathname;
    
    // Standard GitLab URL pattern: /group/project/-/merge_requests/42 or /group/project/merge_requests/42
    // We search for /merge_requests/ or /-/merge_requests/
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
    
    // Extract project path (everything before the marker, removing leading slash)
    let projectPath = pathname.substring(0, index);
    if (projectPath.startsWith('/')) {
      projectPath = projectPath.substring(1);
    }
    
    if (!projectPath) {
      throw new Error("Extracted project path is empty.");
    }

    // Extract MR IID (the number immediately following the marker)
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

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { mrUrl, geminiApiKey, gitlabPrivateUrl, gitlabToken, bypassSsl } = body;

    // Validate inputs
    if (!mrUrl) {
      return NextResponse.json({ error: 'GitLab MR URL is required' }, { status: 400 });
    }
    if (!geminiApiKey) {
      return NextResponse.json({ error: 'Gemini API Key is required' }, { status: 400 });
    }
    if (!gitlabPrivateUrl) {
      return NextResponse.json({ error: 'GitLab Private URL is required' }, { status: 400 });
    }
    if (!gitlabToken) {
      return NextResponse.json({ error: 'GitLab Private Token is required' }, { status: 400 });
    }

    // Parse the Merge Request URL
    let parsedMr;
    try {
      parsedMr = parseGitLabMrUrl(mrUrl, gitlabPrivateUrl);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }

    const { projectPath, mrIid } = parsedMr;
    const encodedProjectPath = encodeURIComponent(projectPath);

    // Fetch changes from GitLab API
    const changesEndpoint = `/api/v4/projects/${encodedProjectPath}/merge_requests/${mrIid}/changes`;
    
    let mrChanges;
    try {
      mrChanges = await fetchFromGitLab(gitlabPrivateUrl, changesEndpoint, gitlabToken, !!bypassSsl);
    } catch (err) {
      return NextResponse.json({ 
        error: `Failed to fetch MR changes from GitLab: ${(err as Error).message}` 
      }, { status: 502 });
    }

    if (!mrChanges || !mrChanges.changes || mrChanges.changes.length === 0) {
      return NextResponse.json({ 
        error: 'No files or changes were found in this Merge Request.' 
      }, { status: 404 });
    }

    // Process and filter diffs
    let formattedDiffs = '';
    let filesAnalyzed = 0;
    let filesSkipped = 0;

    for (const change of mrChanges.changes) {
      const filename = change.new_path || change.old_path;
      
      // Filter out files that don't need code review to save tokens and optimize speed
      const isLockFile = /package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|go\.sum/i.test(filename);
      const isMinified = /\.min\.(js|css)$/i.test(filename);
      const isAsset = /\.(png|jpe?g|gif|svg|ico|webp|mp4|webm|woff2?|eot|ttf|pdf|zip|tar|gz)$/i.test(filename);
      
      if (isLockFile || isMinified || isAsset) {
        filesSkipped++;
        continue;
      }

      if (!change.diff || change.diff.trim() === '') {
        continue;
      }

      formattedDiffs += `--- FILE: ${filename} ---\n`;
      if (change.new_file) {
        formattedDiffs += `[NEW FILE]\n`;
      } else if (change.deleted_file) {
        formattedDiffs += `[DELETED FILE]\n`;
      } else if (change.renamed_file) {
        formattedDiffs += `[RENAMED FROM: ${change.old_path}]\n`;
      }
      
      // Keep individual file diff size reasonable (e.g. max 15,000 characters per file) to prevent huge diff overload
      if (change.diff.length > 15000) {
        formattedDiffs += change.diff.substring(0, 15000) + '\n... [DIFF TRUNCATED due to size] ...\n';
      } else {
        formattedDiffs += change.diff + '\n';
      }
      formattedDiffs += `\n`;
      filesAnalyzed++;
    }

    if (filesAnalyzed === 0) {
      return NextResponse.json({ 
        error: `All files in this MR (${filesSkipped} skipped) are locks, assets, or minified files. Nothing to review.` 
      }, { status: 400 });
    }

    // Truncate total prompt diff text if it exceeds 120k characters to stay within quick API margins
    if (formattedDiffs.length > 120000) {
      formattedDiffs = formattedDiffs.substring(0, 120000) + '\n\n... [TOTAL DIFFS TRUNCATED TO OPTIMIZE RESPONSE TIME] ...';
    }

    // Initialize Google Gen AI SDK
    let ai;
    try {
      ai = new GoogleGenAI({ apiKey: geminiApiKey });
    } catch (err) {
      return NextResponse.json({ 
        error: `Failed to initialize Gemini Client: ${(err as Error).message}` 
      }, { status: 400 });
    }

    // Call Gemini 2.5 Flash
    let geminiResponse;
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are reviewing Merge Request #${mrIid} ("${mrChanges.title || 'Untitled'}") in project "${projectPath}".\n\nHere is the git diff:\n\n${formattedDiffs}`
              }
            ]
          }
        ],
        config: {
          systemInstruction: "You are an expert Principal Software Engineer. Analyze the provided git diff text. Identify logical flaws, time/space complexity optimization opportunities, security leaks, or anti-patterns. Provide strict, highly technical feedback and code block recommendations. Do not use polite padding. Return your response strictly conforming to the requested JSON schema.",
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              summary: {
                type: 'STRING',
                description: 'A high-level markdown summary of the codebase quality changes, highlighted concerns, and strengths of this MR.'
              },
              codeHealth: {
                type: 'NUMBER',
                description: 'A percentage score (0-100) representing the overall code health of the MR based on best practices, performance, and security.'
              },
              improvements: {
                type: 'ARRAY',
                description: 'List of specific improvement points identified in the diff.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    file: {
                      type: 'STRING',
                      description: 'The exact path of the file containing the issue.'
                    },
                    severity: {
                      type: 'STRING',
                      description: 'Severity level representing the critical nature of the feedback.',
                      enum: ['critical', 'warning', 'optimization']
                    },
                    issue: {
                      type: 'STRING',
                      description: 'Detailed, highly technical explanation of the issue, anti-pattern, or performance bottleneck in markdown format.'
                    },
                    suggested_code: {
                      type: 'STRING',
                      description: 'Corrected/refactored code block representing the solution. Write complete, valid code snippets. Leave empty if no code suggestion is appropriate.'
                    }
                  },
                  required: ['file', 'severity', 'issue', 'suggested_code']
                }
              }
            },
            required: ['summary', 'codeHealth', 'improvements']
          }
        }
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error('Empty response received from Gemini.');
      }
      
      const parsedReview = JSON.parse(responseText);
      
      const usageMetadata = response.usageMetadata || {};

      return NextResponse.json({
        title: mrChanges.title,
        description: mrChanges.description,
        author: mrChanges.author?.name || mrChanges.author?.username || 'Unknown',
        sourceBranch: mrChanges.source_branch,
        targetBranch: mrChanges.target_branch,
        filesAnalyzed,
        filesSkipped,
        review: parsedReview,
        usage: {
          promptTokens: usageMetadata.promptTokenCount || 0,
          candidateTokens: usageMetadata.candidatesTokenCount || 0,
          totalTokens: usageMetadata.totalTokenCount || 0
        }
      });

    } catch (err) {
      return NextResponse.json({ 
        error: `Gemini Analysis Error: ${(err as Error).message}` 
      }, { status: 502 });
    }

  } catch (err) {
    return NextResponse.json({ 
      error: `Server Error: ${(err as Error).message}` 
    }, { status: 500 });
  }
}
