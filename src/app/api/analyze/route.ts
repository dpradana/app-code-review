import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import {
  formatDiffsForReview,
  type GitProvider,
  type PullRequestContext,
} from '@/lib/diffFormatter';
import { detectProviderFromUrl } from '@/lib/urlDetector';
import { fetchGitLabMergeRequest } from '@/lib/providers/gitlab';
import { fetchBitbucketPullRequest } from '@/lib/providers/bitbucket';

interface AnalyzeRequestBody {
  provider?: 'auto' | GitProvider;
  prUrl?: string;
  mrUrl?: string;
  geminiApiKey?: string;
  gitlabPrivateUrl?: string;
  gitlabToken?: string;
  bitbucketUrl?: string;
  bitbucketUsername?: string;
  bitbucketToken?: string;
  bypassSsl?: boolean;
}

function resolveProvider(body: AnalyzeRequestBody, targetUrl: string): GitProvider {
  if (body.provider === 'gitlab' || body.provider === 'bitbucket') {
    return body.provider;
  }

  const detected = detectProviderFromUrl(targetUrl);
  if (detected) {
    return detected;
  }

  if (body.bitbucketToken && !body.gitlabToken) {
    return 'bitbucket';
  }

  return 'gitlab';
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as AnalyzeRequestBody;
    const targetUrl = (body.prUrl || body.mrUrl || '').trim();
    const geminiApiKey = (body.geminiApiKey || '').trim();
    const bypassSsl = Boolean(body.bypassSsl);

    if (!targetUrl) {
      return NextResponse.json({ error: 'Pull / Merge Request URL is required' }, { status: 400 });
    }
    if (!geminiApiKey) {
      return NextResponse.json({ error: 'Gemini API Key is required' }, { status: 400 });
    }

    const resolvedProvider = resolveProvider(body, targetUrl);

    let prContext: PullRequestContext;

    if (resolvedProvider === 'bitbucket') {
      const bitbucketUrl = (body.bitbucketUrl || '').trim();
      const bitbucketUsername = (body.bitbucketUsername || '').trim();
      const bitbucketToken = (body.bitbucketToken || '').trim();

      if (!bitbucketToken) {
        return NextResponse.json(
          { error: 'Bitbucket Access Token or App Password is required' },
          { status: 400 }
        );
      }

      try {
        prContext = await fetchBitbucketPullRequest({
          prUrl: targetUrl,
          bitbucketUrl,
          bitbucketUsername,
          bitbucketToken,
          bypassSsl,
        });
      } catch (err) {
        const message = (err as Error).message;
        const isParseError = message.startsWith('Failed to parse Bitbucket PR URL');
        return NextResponse.json(
          { error: isParseError ? message : `Failed to fetch PR from Bitbucket: ${message}` },
          { status: isParseError ? 400 : 502 }
        );
      }
    } else {
      const gitlabPrivateUrl = (body.gitlabPrivateUrl || '').trim();
      const gitlabToken = (body.gitlabToken || '').trim();

      if (!gitlabPrivateUrl) {
        return NextResponse.json({ error: 'GitLab Private URL is required' }, { status: 400 });
      }
      if (!gitlabToken) {
        return NextResponse.json({ error: 'GitLab Private Token is required' }, { status: 400 });
      }

      try {
        prContext = await fetchGitLabMergeRequest({
          mrUrl: targetUrl,
          gitlabPrivateUrl,
          gitlabToken,
          bypassSsl,
        });
      } catch (err) {
        const message = (err as Error).message;
        const isParseError = message.startsWith('Failed to parse GitLab MR URL');
        return NextResponse.json(
          {
            error: isParseError
              ? message
              : `Failed to fetch MR changes from GitLab: ${message}`,
          },
          { status: isParseError ? 400 : 502 }
        );
      }
    }

    if (!prContext.changes || prContext.changes.length === 0) {
      return NextResponse.json(
        {
          error: `No files or changes were found in this ${prContext.requestTypeLabel}.`,
        },
        { status: 404 }
      );
    }

    const { formattedDiffs, filesAnalyzed, filesSkipped } = formatDiffsForReview(prContext.changes);

    if (filesAnalyzed === 0) {
      return NextResponse.json(
        {
          error: `All files in this ${prContext.requestTypeLabel} (${filesSkipped} skipped) are locks, assets, minified, or have empty diffs. Nothing to review.`,
        },
        { status: 400 }
      );
    }

    // Initialize Google Gen AI SDK
    let ai;
    try {
      ai = new GoogleGenAI({ apiKey: geminiApiKey });
    } catch (err) {
      return NextResponse.json(
        {
          error: `Failed to initialize Gemini Client: ${(err as Error).message}`,
        },
        { status: 400 }
      );
    }

    // Call Gemini 2.5 Flash
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are reviewing ${prContext.requestTypeLabel} #${prContext.id} ("${prContext.title || 'Untitled'}") in project "${prContext.projectLabel}".\n\nHere is the git diff:\n\n${formattedDiffs}`,
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'You are an expert Principal Software Engineer. Analyze the provided git diff text. Identify logical flaws, time/space complexity optimization opportunities, security leaks, or anti-patterns. Provide strict, highly technical feedback and code block recommendations. Do not use polite padding. Return your response strictly conforming to the requested JSON schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              summary: {
                type: 'STRING',
                description:
                  'A high-level markdown summary of the codebase quality changes, highlighted concerns, and strengths of this change.',
              },
              codeHealth: {
                type: 'NUMBER',
                description:
                  'A percentage score (0-100) representing the overall code health of the change based on best practices, performance, and security.',
              },
              improvements: {
                type: 'ARRAY',
                description: 'List of specific improvement points identified in the diff.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    file: {
                      type: 'STRING',
                      description: 'The exact path of the file containing the issue.',
                    },
                    severity: {
                      type: 'STRING',
                      description: 'Severity level representing the critical nature of the feedback.',
                      enum: ['critical', 'warning', 'optimization'],
                    },
                    issue: {
                      type: 'STRING',
                      description:
                        'Detailed, highly technical explanation of the issue, anti-pattern, or performance bottleneck in markdown format.',
                    },
                    suggested_code: {
                      type: 'STRING',
                      description:
                        'Corrected/refactored code block representing the solution. Write complete, valid code snippets. Leave empty if no code suggestion is appropriate.',
                    },
                  },
                  required: ['file', 'severity', 'issue', 'suggested_code'],
                },
              },
            },
            required: ['summary', 'codeHealth', 'improvements'],
          },
        },
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error('Empty response received from Gemini.');
      }

      const parsedReview = JSON.parse(responseText);
      const usageMetadata = response.usageMetadata || {};

      return NextResponse.json({
        provider: prContext.provider,
        title: prContext.title,
        description: prContext.description,
        author: prContext.author,
        sourceBranch: prContext.sourceBranch,
        targetBranch: prContext.targetBranch,
        filesAnalyzed,
        filesSkipped,
        review: parsedReview,
        usage: {
          promptTokens: usageMetadata.promptTokenCount || 0,
          candidateTokens: usageMetadata.candidatesTokenCount || 0,
          totalTokens: usageMetadata.totalTokenCount || 0,
        },
      });
    } catch (err) {
      return NextResponse.json(
        {
          error: `Gemini Analysis Error: ${(err as Error).message}`,
        },
        { status: 502 }
      );
    }
  } catch (err) {
    return NextResponse.json(
      {
        error: `Server Error: ${(err as Error).message}`,
      },
      { status: 500 }
    );
  }
}
