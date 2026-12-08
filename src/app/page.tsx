'use client';

import React, { useState, useEffect, useMemo } from 'react';
import type { GitProvider } from '@/lib/diffFormatter';
import { detectProviderFromUrl } from '@/lib/urlDetector';

type ProviderSelection = 'auto' | GitProvider;

interface Improvement {
  file: string;
  severity: 'critical' | 'warning' | 'optimization';
  issue: string;
  suggested_code: string;
}

interface ReviewResponse {
  provider?: GitProvider;
  title: string;
  description?: string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  filesAnalyzed: number;
  filesSkipped: number;
  review: {
    summary: string;
    codeHealth?: number;
    improvements: Improvement[];
  };
  usage?: {
    promptTokens: number;
    candidateTokens: number;
    totalTokens: number;
  };
}

export default function CodeReviewerApp() {
  // State for Credentials & Settings (loaded from localStorage on mount)
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [gitlabPrivateUrl, setGitlabPrivateUrl] = useState('https://gitlab.com');
  const [gitlabToken, setGitlabToken] = useState('');
  const [bitbucketUrl, setBitbucketUrl] = useState('');
  const [bitbucketUsername, setBitbucketUsername] = useState('');
  const [bitbucketToken, setBitbucketToken] = useState('');
  const [bypassSsl, setBypassSsl] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<ProviderSelection>('auto');
  const [isClient, setIsClient] = useState(false);

  // UI state for inputs
  const [prUrl, setPrUrl] = useState('');
  const [activeTab, setActiveTab] = useState<'workspace' | 'settings'>('workspace');
  const [showApiKey, setShowApiKey] = useState(false);
  const [showGitlabToken, setShowGitlabToken] = useState(false);
  const [showBitbucketToken, setShowBitbucketToken] = useState(false);

  // Analysis state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState<number>(0); // 0: idle, 1: parsing, 2: fetching, 3: analyzing, 4: complete
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResponse | null>(null);

  // Success indicator states
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  // Load from localStorage on mount (prevents Next.js hydration mismatch)
  useEffect(() => {
    setIsClient(true);
    const cachedGeminiKey = localStorage.getItem('reviewer_gemini_key') || '';
    const cachedGitlabUrl = localStorage.getItem('reviewer_gitlab_url') || 'https://gitlab.com';
    const cachedGitlabToken = localStorage.getItem('reviewer_gitlab_token') || '';
    const cachedBitbucketUrl = localStorage.getItem('reviewer_bitbucket_url') || '';
    const cachedBitbucketUsername = localStorage.getItem('reviewer_bitbucket_username') || '';
    const cachedBitbucketToken = localStorage.getItem('reviewer_bitbucket_token') || '';
    const cachedBypassSsl = localStorage.getItem('reviewer_bypass_ssl') === 'true';
    const cachedProvider = localStorage.getItem('reviewer_provider') as ProviderSelection | null;

    setGeminiApiKey(cachedGeminiKey);
    setGitlabPrivateUrl(cachedGitlabUrl);
    setGitlabToken(cachedGitlabToken);
    setBitbucketUrl(cachedBitbucketUrl);
    setBitbucketUsername(cachedBitbucketUsername);
    setBitbucketToken(cachedBitbucketToken);
    setBypassSsl(cachedBypassSsl);
    if (cachedProvider === 'auto' || cachedProvider === 'gitlab' || cachedProvider === 'bitbucket') {
      setSelectedProvider(cachedProvider);
    }
  }, []);

  // Auto-save changes to localStorage as the user types
  const handleCredentialChange = (
    key:
      | 'gemini'
      | 'gitlabUrl'
      | 'gitlabToken'
      | 'bitbucketUrl'
      | 'bitbucketUsername'
      | 'bitbucketToken'
      | 'bypassSsl',
    value: string | boolean
  ) => {
    if (key === 'gemini') {
      setGeminiApiKey(value as string);
      localStorage.setItem('reviewer_gemini_key', value as string);
    } else if (key === 'gitlabUrl') {
      setGitlabPrivateUrl(value as string);
      localStorage.setItem('reviewer_gitlab_url', value as string);
    } else if (key === 'gitlabToken') {
      setGitlabToken(value as string);
      localStorage.setItem('reviewer_gitlab_token', value as string);
    } else if (key === 'bitbucketUrl') {
      setBitbucketUrl(value as string);
      localStorage.setItem('reviewer_bitbucket_url', value as string);
    } else if (key === 'bitbucketUsername') {
      setBitbucketUsername(value as string);
      localStorage.setItem('reviewer_bitbucket_username', value as string);
    } else if (key === 'bitbucketToken') {
      setBitbucketToken(value as string);
      localStorage.setItem('reviewer_bitbucket_token', value as string);
    } else if (key === 'bypassSsl') {
      setBypassSsl(value as boolean);
      localStorage.setItem('reviewer_bypass_ssl', value ? 'true' : 'false');
    }

    setSaveStatus('Draft autosaved');
    setTimeout(() => setSaveStatus(null), 1500);
  };

  const handleProviderSelect = (provider: ProviderSelection) => {
    setSelectedProvider(provider);
    localStorage.setItem('reviewer_provider', provider);
  };

  // Explicit Save & Cache button
  const triggerSaveAndCache = () => {
    localStorage.setItem('reviewer_gemini_key', geminiApiKey);
    localStorage.setItem('reviewer_gitlab_url', gitlabPrivateUrl);
    localStorage.setItem('reviewer_gitlab_token', gitlabToken);
    localStorage.setItem('reviewer_bitbucket_url', bitbucketUrl);
    localStorage.setItem('reviewer_bitbucket_username', bitbucketUsername);
    localStorage.setItem('reviewer_bitbucket_token', bitbucketToken);
    localStorage.setItem('reviewer_bypass_ssl', bypassSsl ? 'true' : 'false');
    localStorage.setItem('reviewer_provider', selectedProvider);

    setSaveStatus('Credentials securely cached!');
    setTimeout(() => setSaveStatus(null), 3000);
  };

  // Clear Cached credentials
  const clearCache = () => {
    if (window.confirm('Are you sure you want to clear all cached credentials?')) {
      localStorage.removeItem('reviewer_gemini_key');
      localStorage.removeItem('reviewer_gitlab_url');
      localStorage.removeItem('reviewer_gitlab_token');
      localStorage.removeItem('reviewer_bitbucket_url');
      localStorage.removeItem('reviewer_bitbucket_username');
      localStorage.removeItem('reviewer_bitbucket_token');
      localStorage.removeItem('reviewer_bypass_ssl');
      localStorage.removeItem('reviewer_provider');

      setGeminiApiKey('');
      setGitlabPrivateUrl('https://gitlab.com');
      setGitlabToken('');
      setBitbucketUrl('');
      setBitbucketUsername('');
      setBitbucketToken('');
      setBypassSsl(false);
      setSelectedProvider('auto');

      setSaveStatus('Cache cleared successfully!');
      setTimeout(() => setSaveStatus(null), 3000);
    }
  };

  const detectedProvider = useMemo(() => detectProviderFromUrl(prUrl), [prUrl]);

  const isGitlabReady = Boolean(gitlabPrivateUrl.trim() && gitlabToken.trim());
  const isBitbucketReady = Boolean(bitbucketToken.trim());
  const isConfigured = Boolean(geminiApiKey.trim()) && (isGitlabReady || isBitbucketReady);

  const effectiveProvider: GitProvider = useMemo(() => {
    if (selectedProvider === 'gitlab' || selectedProvider === 'bitbucket') {
      return selectedProvider;
    }
    if (detectedProvider) {
      return detectedProvider;
    }
    if (isBitbucketReady && !isGitlabReady) {
      return 'bitbucket';
    }
    return 'gitlab';
  }, [selectedProvider, detectedProvider, isBitbucketReady, isGitlabReady]);

  // Trigger PR/MR Analysis
  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prUrl.trim()) return;

    if (!geminiApiKey.trim()) {
      setAnalysisError('Gemini API Key is missing. Please configure it under the "API Configuration" tab.');
      setActiveTab('settings');
      return;
    }

    if (effectiveProvider === 'bitbucket' && !isBitbucketReady) {
      setAnalysisError(
        'Bitbucket credentials are incomplete. Please add your Bitbucket Access Token (and Server URL for on-premise instances) under the "API Configuration" tab.'
      );
      setActiveTab('settings');
      return;
    }

    if (effectiveProvider === 'gitlab' && !isGitlabReady) {
      setAnalysisError(
        'GitLab credentials are incomplete. Please configure your GitLab Server URL and Personal Access Token under the "API Configuration" tab.'
      );
      setActiveTab('settings');
      return;
    }

    setIsAnalyzing(true);
    setAnalysisError(null);
    setReviewResult(null);

    try {
      // Step 1: Parsing PR/MR URL
      setAnalysisStep(1);
      await new Promise((r) => setTimeout(r, 800));

      // Step 2: Fetching Diffs
      setAnalysisStep(2);

      const payload = {
        provider: selectedProvider,
        prUrl: prUrl.trim(),
        geminiApiKey: geminiApiKey.trim(),
        gitlabPrivateUrl: gitlabPrivateUrl.trim(),
        gitlabToken: gitlabToken.trim(),
        bitbucketUrl: bitbucketUrl.trim(),
        bitbucketUsername: bitbucketUsername.trim(),
        bitbucketToken: bitbucketToken.trim(),
        bypassSsl,
      };

      // Step 3: Performing AI Analysis
      setAnalysisStep(3);

      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'An error occurred during review analysis');
      }

      setReviewResult(data);
      setAnalysisStep(4);
    } catch (err) {
      console.error(err);
      setAnalysisError((err as Error).message || 'Failed to complete analysis.');
      setAnalysisStep(0);
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Helper to copy code snippets
  const copyToClipboard = (text: string, index: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  if (!isClient) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-950 text-white">
        <div className="text-center">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-500 border-t-transparent mx-auto mb-4"></div>
          <p className="text-zinc-400 font-medium">Initializing Workspace...</p>
        </div>
      </div>
    );
  }

  const providerDisplayName = effectiveProvider === 'bitbucket' ? 'Bitbucket' : 'GitLab';
  const requestLabel = effectiveProvider === 'bitbucket' ? 'Pull Request' : 'Merge Request';

  return (
    <div className="min-h-screen text-zinc-100 py-10 px-4 md:px-8 max-w-7xl mx-auto">
      {/* Header Panel */}
      <header className="mb-10 text-center animate-slide-up">
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full glass-panel text-xs text-indigo-400 font-medium border border-indigo-500/10 mb-4 glow-indigo">
          <svg className="w-4 h-4 animate-pulse-glow" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
          </svg>
          stateless & secure code reviewer
        </div>
        <h1 className="text-4xl md:text-5xl font-black tracking-tight bg-gradient-to-r from-white via-zinc-200 to-indigo-400 bg-clip-text text-transparent mb-3">
          On-Demand Code Reviewer
        </h1>
        <p className="text-zinc-400 max-w-2xl mx-auto text-sm md:text-base">
          Analyze logical errors, complexity flaws, security leaks, and anti-patterns from{' '}
          <span className="text-zinc-200 font-medium">GitLab Merge Requests</span> and{' '}
          <span className="text-zinc-200 font-medium">Bitbucket Pull Requests (On-Premise & Cloud)</span> using{' '}
          <span className="text-indigo-400 font-semibold">Gemini 2.5 Flash</span>.
        </p>
      </header>

      {/* Tabs Switcher */}
      <div className="flex justify-center mb-8 animate-slide-up">
        <div className="flex p-1 rounded-xl bg-zinc-900 border border-zinc-800/80 max-w-sm w-full">
          <button
            onClick={() => setActiveTab('workspace')}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all duration-300 ${
              activeTab === 'workspace'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/10'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            Review Workspace
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all duration-300 relative ${
              activeTab === 'settings'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/10'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            API Configuration
            {!isConfigured && (
              <span className="absolute top-1 right-2 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Save / Status Toast Banner */}
      {saveStatus && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 rounded-lg border border-indigo-500/20 bg-zinc-900/90 text-indigo-300 text-xs font-semibold shadow-2xl flex items-center gap-2 backdrop-blur-md animate-slide-up">
          <svg className="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {saveStatus}
        </div>
      )}

      {/* Main Container */}
      <main className="grid grid-cols-1 gap-8 animate-slide-up">
        {/* Tab 1: REVIEW WORKSPACE */}
        {activeTab === 'workspace' && (
          <div className="space-y-8">
            {/* Top Config Alert for Unconfigured states */}
            {!isConfigured && (
              <div className="glass-panel border-amber-500/20 bg-amber-500/5 p-4 rounded-xl flex items-start gap-3">
                <svg className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <div className="text-sm">
                  <h3 className="font-bold text-amber-400 mb-0.5">Missing API Settings</h3>
                  <p className="text-zinc-400 leading-normal">
                    You must input your Gemini API Key and at least one provider token (GitLab or Bitbucket) to request reviews. Click the
                    <button onClick={() => setActiveTab('settings')} className="text-indigo-400 font-semibold underline ml-1 hover:text-indigo-300">
                      API Configuration tab
                    </button>{' '}
                    to configure them now.
                  </p>
                </div>
              </div>
            )}

            {/* URL Input card */}
            <div className="glass-panel p-6 md:p-8 rounded-2xl glow-indigo border-zinc-800/80">
              <form onSubmit={handleAnalyze} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label htmlFor="pr-url" className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                    Pull / Merge Request URL
                  </label>

                  {/* Provider Switcher */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {selectedProvider === 'auto' && detectedProvider && (
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                        Detected: {detectedProvider === 'bitbucket' ? 'Bitbucket PR' : 'GitLab MR'}
                      </span>
                    )}
                    <div className="inline-flex p-0.5 rounded-lg bg-zinc-950 border border-zinc-800">
                      {(['auto', 'gitlab', 'bitbucket'] as const).map((prov) => (
                        <button
                          key={prov}
                          type="button"
                          onClick={() => handleProviderSelect(prov)}
                          disabled={isAnalyzing}
                          className={`px-3 py-1 rounded-md text-[11px] font-bold transition-all ${
                            selectedProvider === prov
                              ? 'bg-indigo-600 text-white shadow'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {prov === 'auto' ? 'Auto' : prov === 'gitlab' ? 'GitLab' : 'Bitbucket'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <input
                      type="url"
                      id="pr-url"
                      required
                      placeholder={
                        effectiveProvider === 'bitbucket'
                          ? 'e.g. https://bitbucket.company.com/projects/PROJ/repos/app/pull-requests/42'
                          : 'e.g. https://gitlab.company.com/group/project/-/merge_requests/42'
                      }
                      value={prUrl}
                      onChange={(e) => setPrUrl(e.target.value)}
                      disabled={isAnalyzing}
                      className="w-full pl-4 pr-10 py-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm placeholder-zinc-500 focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 transition-all duration-300"
                    />
                    {prUrl && (
                      <button
                        type="button"
                        onClick={() => setPrUrl('')}
                        className="absolute right-3 top-3.5 text-zinc-500 hover:text-zinc-300"
                      >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={isAnalyzing || !prUrl.trim()}
                    className="px-8 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm shadow-xl shadow-indigo-600/20 hover:shadow-indigo-600/35 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-w-[160px]"
                  >
                    {isAnalyzing ? (
                      <>
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></div>
                        Reviewing...
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        Analyze {effectiveProvider === 'bitbucket' ? 'PR' : 'MR'}
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-zinc-500">
                  Supports GitLab (<code className="text-zinc-400">/-/merge_requests/&lt;id&gt;</code>) and Bitbucket On-Premise / Cloud (<code className="text-zinc-400">/projects/&lt;key&gt;/repos/&lt;slug&gt;/pull-requests/&lt;id&gt;</code> or <code className="text-zinc-400">bitbucket.org/&lt;workspace&gt;/&lt;repo&gt;/pull-requests/&lt;id&gt;</code>).
                </p>
              </form>

              {/* Progress pipeline overlay */}
              {isAnalyzing && (
                <div className="mt-8 border-t border-zinc-800/80 pt-6 animate-slide-up">
                  <h4 className="text-xs uppercase font-bold tracking-wider text-zinc-400 mb-4">
                    Analysis Progress Pipeline
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Step 1 */}
                    <div className={`p-4 rounded-xl border flex items-center gap-3 transition-all duration-300 ${
                      analysisStep >= 1 ? 'bg-indigo-500/5 border-indigo-500/30' : 'bg-zinc-950/20 border-zinc-900 text-zinc-500'
                    }`}>
                      <div className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold ${
                        analysisStep > 1
                          ? 'bg-indigo-600 text-white'
                          : analysisStep === 1
                            ? 'bg-indigo-500 animate-pulse text-white'
                            : 'bg-zinc-900 border border-zinc-800'
                      }`}>
                        {analysisStep > 1 ? '✓' : '1'}
                      </div>
                      <div>
                        <p className="text-xs font-bold">1. Parsing {requestLabel} URL</p>
                        <p className="text-[10px] text-zinc-500">Extracting repository paths and ID</p>
                      </div>
                    </div>

                    {/* Step 2 */}
                    <div className={`p-4 rounded-xl border flex items-center gap-3 transition-all duration-300 ${
                      analysisStep >= 2 ? 'bg-indigo-500/5 border-indigo-500/30' : 'bg-zinc-950/20 border-zinc-900 text-zinc-500'
                    }`}>
                      <div className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold ${
                        analysisStep > 2
                          ? 'bg-indigo-600 text-white'
                          : analysisStep === 2
                            ? 'bg-indigo-500 animate-pulse text-white'
                            : 'bg-zinc-900 border border-zinc-800'
                      }`}>
                        {analysisStep > 2 ? '✓' : '2'}
                      </div>
                      <div>
                        <p className="text-xs font-bold">2. Fetching Diffs</p>
                        <p className="text-[10px] text-zinc-500">Retrieving code diffs via {providerDisplayName} REST API</p>
                      </div>
                    </div>

                    {/* Step 3 */}
                    <div className={`p-4 rounded-xl border flex items-center gap-3 transition-all duration-300 ${
                      analysisStep >= 3 ? 'bg-indigo-500/5 border-indigo-500/30' : 'bg-zinc-950/20 border-zinc-900 text-zinc-500'
                    }`}>
                      <div className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold ${
                        analysisStep > 3
                          ? 'bg-indigo-600 text-white'
                          : analysisStep === 3
                            ? 'bg-indigo-500 animate-pulse text-white'
                            : 'bg-zinc-900 border border-zinc-800'
                      }`}>
                        {analysisStep > 3 ? '✓' : '3'}
                      </div>
                      <div>
                        <p className="text-xs font-bold">3. Gemini Code Review</p>
                        <p className="text-[10px] text-zinc-500">Applying expert software engineering rules</p>
                      </div>
                    </div>
                  </div>

                  {/* Animated overall progress bar */}
                  <div className="mt-5 w-full h-1.5 bg-zinc-950 rounded-full overflow-hidden border border-zinc-900">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-purple-600 transition-all duration-500 ease-out shimmer-bg"
                      style={{ width: `${(analysisStep / 4) * 100}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Error alerts */}
            {analysisError && (
              <div className="glass-panel border-red-500/20 bg-red-500/5 p-5 rounded-2xl flex items-start gap-3 animate-slide-up">
                <svg className="w-5 h-5 text-red-500 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <div>
                  <h3 className="font-bold text-red-400 text-sm mb-1">Analysis Failed</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed font-mono whitespace-pre-wrap">{analysisError}</p>
                </div>
              </div>
            )}

            {/* Tab 1 Result display */}
            {reviewResult && (
              <div className="space-y-8 animate-slide-up">
                {/* PR/MR General Metadata card */}
                <div className="glass-panel p-6 rounded-2xl border-zinc-800/80">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-zinc-800/60 pb-5 mb-5">
                    <div>
                      <div className="flex items-center gap-2 mb-1.5">
                        {reviewResult.provider && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-500/10 border border-indigo-500/20 text-indigo-300">
                            {reviewResult.provider === 'bitbucket' ? 'Bitbucket PR' : 'GitLab MR'}
                          </span>
                        )}
                      </div>
                      <h2 className="text-xl font-extrabold text-white mb-1">
                        {reviewResult.title}
                      </h2>
                      <p className="text-xs text-zinc-400 flex items-center gap-1.5 flex-wrap">
                        <span>Submitted by <strong className="text-indigo-400">{reviewResult.author}</strong></span>
                        <span className="text-zinc-600">•</span>
                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-[10px]">{reviewResult.sourceBranch}</span>
                        <span className="text-zinc-600">→</span>
                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-[10px]">{reviewResult.targetBranch}</span>
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <div className="px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-900 text-center">
                        <p className="text-lg font-black text-indigo-400">{reviewResult.filesAnalyzed}</p>
                        <p className="text-[9px] text-zinc-500 uppercase font-semibold">Analyzed</p>
                      </div>
                      <div className="px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-900 text-center">
                        <p className="text-lg font-black text-zinc-400">{reviewResult.filesSkipped}</p>
                        <p className="text-[9px] text-zinc-500 uppercase font-semibold">Skipped</p>
                      </div>
                      {reviewResult.review.codeHealth !== undefined && (
                        <div className="px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-900 text-center">
                          <p className={`text-lg font-black ${
                            reviewResult.review.codeHealth >= 80 ? 'text-emerald-400' :
                            reviewResult.review.codeHealth >= 50 ? 'text-amber-400' : 'text-red-400'
                          }`}>
                            {reviewResult.review.codeHealth}%
                          </p>
                          <p className="text-[9px] text-zinc-500 uppercase font-semibold">Health</p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Summary Block */}
                  <div>
                    <h3 className="text-xs uppercase tracking-wider font-bold text-zinc-400 mb-3 flex items-center gap-1.5">
                      <svg className="w-3.5 h-3.5 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
                      </svg>
                      Executive Summary
                    </h3>
                    <div className="text-zinc-300 text-sm leading-relaxed whitespace-pre-line border border-zinc-800 bg-zinc-950/40 p-4 rounded-xl">
                      {reviewResult.review.summary}
                    </div>
                  </div>

                  {/* Quota & Token Usage Block */}
                  {reviewResult.usage && (
                    <div className="mt-5">
                      <h3 className="text-xs uppercase tracking-wider font-bold text-zinc-400 mb-3 flex items-center gap-1.5">
                        <svg className="w-3.5 h-3.5 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                        </svg>
                        Token Quota Usage
                      </h3>
                      <div className="flex flex-wrap gap-4 text-xs">
                        <div className="px-3 py-2 rounded bg-zinc-900 border border-zinc-800 flex items-center gap-2">
                          <span className="text-zinc-500 font-semibold">Prompt:</span>
                          <span className="text-zinc-300 font-mono">{reviewResult.usage.promptTokens}</span>
                        </div>
                        <div className="px-3 py-2 rounded bg-zinc-900 border border-zinc-800 flex items-center gap-2">
                          <span className="text-zinc-500 font-semibold">Response:</span>
                          <span className="text-zinc-300 font-mono">{reviewResult.usage.candidateTokens}</span>
                        </div>
                        <div className="px-3 py-2 rounded bg-zinc-900 border border-zinc-800 flex items-center gap-2">
                          <span className="text-zinc-500 font-semibold">Total:</span>
                          <span className="text-indigo-400 font-mono font-bold">{reviewResult.usage.totalTokens}</span>
                        </div>
                        <div className="px-3 py-2 rounded bg-zinc-900 border border-zinc-800 flex items-center gap-2">
                          <span className="text-zinc-500 font-semibold">Next Minute Reset:</span>
                          <span className="text-emerald-400 font-mono font-bold">{60 - new Date().getSeconds()}s</span>
                        </div>
                      </div>
                      <p className="text-[10px] text-zinc-500 mt-2 italic">
                        * Free tier API keys have a quota limit of 1M Tokens Per Minute and 15 Requests Per Minute. Timers are estimated based on local minute boundary.
                      </p>
                    </div>
                  )}
                </div>

                {/* Improvements Cards block */}
                <div>
                  <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                    <svg className="w-5 h-5 text-indigo-400 animate-pulse-glow" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                    </svg>
                    Actionable Improvements ({reviewResult.review.improvements.length})
                  </h3>

                  {reviewResult.review.improvements.length === 0 ? (
                    <div className="glass-panel p-8 rounded-2xl text-center border-emerald-500/20 bg-emerald-500/5 text-emerald-400">
                      <p className="font-bold text-base mb-1">Perfect Code Score! 🎉</p>
                      <p className="text-xs text-zinc-400">Gemini did not identify any logical errors or performance concerns in this diff.</p>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {reviewResult.review.improvements.map((imp, idx) => {
                        const isCritical = imp.severity === 'critical';
                        const isWarning = imp.severity === 'warning';

                        const severityBadgeColor = isCritical
                          ? 'bg-red-500/10 border-red-500/20 text-red-400'
                          : isWarning
                            ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                            : 'bg-sky-500/10 border-sky-500/20 text-sky-400';

                        const cardBorderColor = isCritical
                          ? 'border-red-500/20 hover:border-red-500/40 hover:shadow-red-950/10'
                          : isWarning
                            ? 'border-amber-500/20 hover:border-amber-500/40 hover:shadow-amber-950/10'
                            : 'border-sky-500/20 hover:border-sky-500/40 hover:shadow-sky-950/10';

                        const severityIcon = isCritical ? (
                          <svg className="w-5 h-5 text-red-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                          </svg>
                        ) : isWarning ? (
                          <svg className="w-5 h-5 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                          </svg>
                        ) : (
                          <svg className="w-5 h-5 text-sky-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                          </svg>
                        );

                        return (
                          <div
                            key={idx}
                            className={`glass-panel p-6 rounded-2xl border transition-all duration-300 shadow-xl ${cardBorderColor}`}
                          >
                            <div className="flex flex-wrap justify-between items-center gap-3 mb-4 pb-3 border-b border-zinc-800/40">
                              <div className="flex items-center gap-2">
                                {severityIcon}
                                <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wider ${severityBadgeColor}`}>
                                  {imp.severity}
                                </span>
                              </div>
                              <span className="font-mono text-xs text-zinc-400 flex items-center gap-1.5">
                                <svg className="w-4 h-4 text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                </svg>
                                {imp.file}
                              </span>
                            </div>

                            {/* Issue Text */}
                            <div className="text-zinc-300 text-sm leading-relaxed mb-4 whitespace-pre-wrap">
                              {imp.issue}
                            </div>

                            {/* Code recommendations */}
                            {imp.suggested_code && imp.suggested_code.trim() !== '' && (
                              <div className="mt-4 animate-slide-up">
                                <div className="flex justify-between items-center bg-zinc-950 border border-b-0 border-zinc-800/60 rounded-t-xl px-4 py-2 text-xs font-semibold text-zinc-400">
                                  <span>Suggested Fix / Refactored Code</span>
                                  <button
                                    onClick={() => copyToClipboard(imp.suggested_code, idx)}
                                    className="flex items-center gap-1 hover:text-indigo-300 text-[10px] uppercase font-bold py-1 px-2.5 rounded bg-zinc-900 border border-zinc-800 transition-colors"
                                  >
                                    {copiedIndex === idx ? (
                                      <>
                                        <svg className="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                        </svg>
                                        <span className="text-emerald-400">Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m-5 4h5m-5 4h5m-5 4h5" />
                                        </svg>
                                        Copy Code
                                      </>
                                    )}
                                  </button>
                                </div>
                                <pre className="!m-0 !rounded-t-none !rounded-b-xl max-h-[300px]">
                                  <code>{imp.suggested_code}</code>
                                </pre>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: API CONFIGURATION */}
        {activeTab === 'settings' && (
          <div className="glass-panel p-6 md:p-8 rounded-2xl border-zinc-800/80 max-w-3xl mx-auto w-full">
            <div className="flex justify-between items-center border-b border-zinc-800 pb-4 mb-6">
              <div>
                <h2 className="text-xl font-black text-white">
                  API & Token Configuration
                </h2>
                <p className="text-xs text-zinc-500 mt-1">
                  Credentials reside locally on your device in <code className="px-1 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-bold">localStorage</code>.
                </p>
              </div>
              <span className={`inline-flex items-center gap-1 text-[10px] uppercase font-black px-2.5 py-1 rounded-full border ${
                isConfigured
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                  : 'bg-amber-500/10 border-amber-500/20 text-amber-400'
              }`}>
                {isConfigured ? 'Ready' : 'Unconfigured'}
              </span>
            </div>

            <div className="space-y-6">
              {/* Gemini Key Input */}
              <div className="space-y-2">
                <label className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                  Google Gemini API Key
                </label>
                <div className="relative">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    required
                    placeholder="AIzaSy..."
                    value={geminiApiKey}
                    onChange={(e) => handleCredentialChange('gemini', e.target.value)}
                    className="w-full pl-4 pr-10 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="absolute right-3 top-3 text-zinc-500 hover:text-zinc-300"
                  >
                    {showApiKey ? (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
                <p className="text-[10px] text-zinc-500">
                  Obtain your key from the <a href="https://aistudio.google.com/" target="_blank" rel="noopener noreferrer" className="text-indigo-400 font-semibold underline">Google AI Studio</a>.
                </p>
              </div>

              {/* Bitbucket Configuration Section (On-Premise & Cloud) */}
              <div className="p-5 rounded-xl bg-zinc-950/50 border border-zinc-800/80 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-800/60 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Bitbucket (On-Premise & Cloud)</h3>
                    <p className="text-[10px] text-zinc-500 mt-0.5">
                      Supports Bitbucket Server / Data Center (On-Premise) and Bitbucket Cloud.
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    isBitbucketReady
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-500'
                  }`}>
                    {isBitbucketReady ? 'Configured' : 'Not Set'}
                  </span>
                </div>

                {/* Bitbucket Base URL */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                    Bitbucket Server / Cloud URL
                  </label>
                  <input
                    type="url"
                    placeholder="https://bitbucket.company.com or https://git.company.com/bitbucket"
                    value={bitbucketUrl}
                    onChange={(e) => handleCredentialChange('bitbucketUrl', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                  <p className="text-[10px] text-zinc-500">
                    Enter your On-Premise Bitbucket Server / Data Center base URL (including any context path such as <code className="font-bold">/bitbucket</code>), or <code className="font-bold">https://bitbucket.org</code> for Cloud. If left blank, it will be inferred from the PR URL.
                  </p>
                </div>

                {/* Bitbucket Username (Optional for Basic Auth) */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                    Bitbucket Username <span className="text-zinc-500 font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Leave blank for HTTP/Personal Access Token (Bearer auth)"
                    value={bitbucketUsername}
                    onChange={(e) => handleCredentialChange('bitbucketUsername', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                  <p className="text-[10px] text-zinc-500">
                    Leave empty when using a Bitbucket Server HTTP Access Token (Bearer). Fill in your username only if authenticating via Basic Auth (Username + Password / App Password).
                  </p>
                </div>

                {/* Bitbucket Token Input */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                    Bitbucket Access Token / App Password
                  </label>
                  <div className="relative">
                    <input
                      type={showBitbucketToken ? 'text' : 'password'}
                      placeholder="BBDC-... or HTTP Access Token / App Password"
                      value={bitbucketToken}
                      onChange={(e) => handleCredentialChange('bitbucketToken', e.target.value)}
                      className="w-full pl-4 pr-10 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBitbucketToken(!showBitbucketToken)}
                      className="absolute right-3 top-3 text-zinc-500 hover:text-zinc-300"
                    >
                      {showBitbucketToken ? (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-zinc-500">
                    Ensure the token has <code className="font-bold">Repository Read</code> permissions.
                  </p>
                </div>
              </div>

              {/* GitLab Configuration Section */}
              <div className="p-5 rounded-xl bg-zinc-950/50 border border-zinc-800/80 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-800/60 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">GitLab (Cloud & On-Premise)</h3>
                    <p className="text-[10px] text-zinc-500 mt-0.5">
                      Supports GitLab.com and self-hosted GitLab Enterprise instances.
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    isGitlabReady
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-500'
                  }`}>
                    {isGitlabReady ? 'Configured' : 'Not Set'}
                  </span>
                </div>

                {/* GitLab Private URL Input */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                    GitLab Server URL
                  </label>
                  <input
                    type="url"
                    placeholder="https://gitlab.company.com or https://gitlab.com"
                    value={gitlabPrivateUrl}
                    onChange={(e) => handleCredentialChange('gitlabUrl', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                  <p className="text-[10px] text-zinc-500">
                    Set this to your custom enterprise GitLab instance host or leave it as <code className="font-bold">https://gitlab.com</code>.
                  </p>
                </div>

                {/* GitLab Token Input */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase tracking-wider font-bold text-zinc-400">
                    GitLab Personal Access Token
                  </label>
                  <div className="relative">
                    <input
                      type={showGitlabToken ? 'text' : 'password'}
                      placeholder="glpat-..."
                      value={gitlabToken}
                      onChange={(e) => handleCredentialChange('gitlabToken', e.target.value)}
                      className="w-full pl-4 pr-10 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGitlabToken(!showGitlabToken)}
                      className="absolute right-3 top-3 text-zinc-500 hover:text-zinc-300"
                    >
                      {showGitlabToken ? (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-zinc-500">
                    Ensure token has scope <code className="font-bold">api</code> or <code className="font-bold">read_api</code> enabled.
                  </p>
                </div>
              </div>

              {/* SSL Bypass Toggle */}
              <div className="flex items-center gap-3 bg-zinc-950/40 p-4 rounded-xl border border-zinc-900">
                <input
                  type="checkbox"
                  id="bypass-ssl"
                  checked={bypassSsl}
                  onChange={(e) => handleCredentialChange('bypassSsl', e.target.checked)}
                  className="w-4 h-4 rounded accent-indigo-600 bg-zinc-950 border-zinc-800 cursor-pointer"
                />
                <label htmlFor="bypass-ssl" className="text-xs text-zinc-300 font-bold select-none cursor-pointer flex-1">
                  Disable SSL Certificate Verification (Self-Signed Certificates)
                  <span className="block font-medium text-zinc-500 text-[10px] mt-0.5">
                    Enable this if your on-premise/private GitLab or Bitbucket Server instance uses non-trusted or self-signed root certs.
                  </span>
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex justify-between items-center border-t border-zinc-800/80 pt-6">
                <button
                  type="button"
                  onClick={clearCache}
                  className="px-4 py-2.5 rounded-lg border border-red-500/20 text-red-400 hover:bg-red-500/5 text-xs font-bold transition-all duration-300"
                >
                  Clear Cached Settings
                </button>

                <button
                  type="button"
                  onClick={triggerSaveAndCache}
                  className="px-6 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all duration-300 shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/25"
                >
                  Commit & Cache Credentials
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
