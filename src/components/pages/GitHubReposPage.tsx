import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  ExternalLink,
  Lock,
  Globe,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Sparkles,
  FolderGit2,
  Plus,
  PlayCircle,
  Sliders,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';
import { EmptyState } from '../common/EmptyState';
import { StatusBadge } from '../common/Badge';
import { DynamicConfigurationForm, DynamicConfigurationSchema, DynamicConfigSubmitMeta } from '../common/DynamicConfigurationForm';
import { EMPTY_CONFIGURATION_SCHEMA, saveEnvToDatabase, saveEnvAndStartTesting } from '../../api/agentConfigAndTest';

const GithubIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg className={className} fill="currentColor" viewBox="0 0 24 24">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
    />
  </svg>
);

interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  ownerAvatar?: string;
  isPrivate: boolean;
  description: string;
  defaultBranch: string;
  language: string;
  stars: number;
  updatedAt: string;
  htmlUrl: string;
}

interface GitHubCommit {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
}

interface ImportedProject {
  id: string;
  name: string;
  fullName: string;
  owner: string;
  repoName: string;
  repoUrl: string;
  branch: string;
  commitHash: string;
  commitMessage?: string;
  language: string;
  isPrivate: boolean;
  status: string;
  updatedAt?: string;
}

interface GitHubReposPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectProject: (projectId: string) => void;
  onSelectRun?: (runId: string) => void;
}

function formatRelativeTime(dateString: string): string {
  if (!dateString) return 'recently';
  const now = Date.now();
  const date = new Date(dateString).getTime();
  const diffSec = Math.floor((now - date) / 1000);
  if (isNaN(diffSec) || diffSec < 0) return 'recently';

  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const d = new Date(dateString);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export const GitHubReposPage: React.FC<GitHubReposPageProps> = ({
  onNavigate,
  onSelectProject,
  onSelectRun,
}) => {
  const [activeTab, setActiveTab] = useState<'provider' | 'public'>('provider');

  // Connection & User State
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [githubUser, setGithubUser] = useState<any>(null);
  const [_isCheckingStatus, setIsCheckingStatus] = useState<boolean>(true);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState<boolean>(false);
  const [_showCredentialsDropdown, setShowCredentialsDropdown] = useState<boolean>(false);
  const [_showTokenFallback, setShowTokenFallback] = useState<boolean>(false);
  const [patInput, setPatInput] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Repositories State with instant cache hydration
  const [repos, setRepos] = useState<GitHubRepo[]>(() => {
    try {
      const cached = sessionStorage.getItem('sss_cached_github_repos');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [isLoadingRepos, setIsLoadingRepos] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('sss_cached_github_repos');
    } catch {
      return false;
    }
  });
  const [repoSearch, setRepoSearch] = useState<string>('');
  const [repoFilter, setRepoFilter] = useState<'all' | 'connected' | 'not_onboarded'>('all');

  // Selected Repository & Configuration State
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepo | null>(null);
  const [lastConnectedAgentId, setLastConnectedAgentId] = useState<string>('');
  const [isConfiguring, setIsConfiguring] = useState<boolean>(false);
  const [projectName, setProjectName] = useState<string>('');
  const [pendingConfigSchema, setPendingConfigSchema] = useState<DynamicConfigurationSchema | null>(null);
  const [pendingConfigAgentId, setPendingConfigAgentId] = useState<string | null>(null);
  const [pendingSavedEnv, setPendingSavedEnv] = useState<Record<string, any>>({});
  const [configSubmitError, setConfigSubmitError] = useState<string | null>(null);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState<boolean>(false);
  const [isSubmittingConfig, setIsSubmittingConfig] = useState<boolean>(false);
  const [selectedBranch, setSelectedBranch] = useState<string>('main');
  const [selectedCommit, setSelectedCommit] = useState<string>('');
  const [rootDirectory, setRootDirectory] = useState<string>('');
  const [branches, setBranches] = useState<string[]>([]);
  const [commits, setCommits] = useState<GitHubCommit[]>([]);
  const [isLoadingBranches, setIsLoadingBranches] = useState<boolean>(false);
  const [_isLoadingCommits, setIsLoadingCommits] = useState<boolean>(false);

  // Public Git Repository state
  const [publicRepoUrl, setPublicRepoUrl] = useState<string>('');
  const [publicRepoError, setPublicRepoError] = useState<string | null>(null);

  // Import State
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Workspace Imported Projects with instant cache hydration
  const [importedProjects, setImportedProjects] = useState<ImportedProject[]>(() => {
    try {
      const cached = sessionStorage.getItem('sss_cached_imported_projects');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [_isLoadingImported, setIsLoadingImported] = useState<boolean>(false);

  const credentialsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (credentialsRef.current && !credentialsRef.current.contains(e.target as Node)) {
        setShowCredentialsDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    // Parallel fast initial loading
    checkConnectionStatus();
    loadImportedProjects();
    fetchRepositories(false);

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (code) {
      handleOAuthCodeExchange(code, state);
    }
  }, []);

  const handleOAuthCodeExchange = async (code: string, state?: string | null) => {
    setIsConnecting(true);
    setConnectError(null);
    try {
      const res = await apiFetch('/api/github/oauth-callback', {
        method: 'POST',
        body: JSON.stringify({ code, state }),
      });
      const data = await res.json();
      if (res.ok && data.connected) {
        setIsConnected(true);
        setGithubUser(data.githubUser);
        fetchRepositories();
        setIsConnectModalOpen(false);
        window.history.replaceState(null, '', window.location.pathname);
      } else {
        setConnectError(data.error || 'Failed to authenticate code with GitHub.');
      }
    } catch (err: any) {
      setConnectError(err.message || 'OAuth code exchange failed.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleLoginWithGitHub = async () => {
    setIsConnecting(true);
    setConnectError(null);
    try {
      const res = await apiFetch('/api/github/oauth-url');
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401 || data.isSessionError) {
          // App session expired, handled by global auth interceptor
          return;
        }
        if (data.error === 'OAUTH_NOT_CONFIGURED') {
          setIsConnectModalOpen(true);
          setShowTokenFallback(true);
          setConnectError(
            'GitHub OAuth is not configured on the local server. Please enter a Personal Access Token below to connect.'
          );
          return;
        }
        throw new Error(data.message || data.error || 'Failed to initialize GitHub OAuth.');
      }

      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err: any) {
      if (err.message && (err.message.includes('Session') || err.message.includes('session'))) {
        return;
      }
      setIsConnectModalOpen(true);
      setShowTokenFallback(true);
      setConnectError(err.message || 'Failed to start GitHub login.');
    } finally {
      setIsConnecting(false);
    }
  };

  const checkConnectionStatus = async () => {
    setIsCheckingStatus(true);
    try {
      const res = await apiFetch('/api/github/status');
      if (res.ok) {
        const data = await res.json();
        setIsConnected(data.connected);
        setGithubUser(data.githubUser || null);
      }
    } catch (err) {
      console.warn('Failed to check GitHub status:', err);
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const loadImportedProjects = async () => {
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.agents)) {
          const mapped = data.agents.map((ag: any) => ({
            id: ag.id,
            name: ag.name,
            fullName: ag.fullName || ag.name,
            owner: ag.owner || (ag.name?.includes('/') ? ag.name.split('/')[0] : 'Workspace'),
            repoName: ag.repoName || ag.name,
            repoUrl: ag.repoUrl || '',
            branch: ag.branch || 'main',
            commitHash: ag.commitHash || '',
            commitMessage: ag.commitMessage || '',
            language: ag.language || ag.runtime || 'Universal',
            isPrivate: !!ag.isPrivate,
            status: ag.status || 'READY',
            updatedAt: ag.updatedAt || '',
          }));
          setImportedProjects(mapped);
          try {
            sessionStorage.setItem('sss_cached_imported_projects', JSON.stringify(mapped));
          } catch {}
        }
      }
    } catch {
      /* offline or empty */
    } finally {
      setIsLoadingImported(false);
    }
  };

  const fetchRepositories = async (forceRefresh = false) => {
    if (repos.length === 0 || forceRefresh) {
      setIsLoadingRepos(true);
    }
    try {
      const url = forceRefresh ? '/api/github/repos?refresh=true' : '/api/github/repos';
      const res = await apiFetch(url);
      if (res.ok) {
        const data = await res.json();
        const repoList = data.repos || [];
        setRepos(repoList);
        try {
          sessionStorage.setItem('sss_cached_github_repos', JSON.stringify(repoList));
        } catch {}
      }
    } catch (err) {
      console.warn('Failed to fetch repos:', err);
    } finally {
      setIsLoadingRepos(false);
    }
  };

  const handleConnectWithToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim()) {
      setConnectError('Please enter a GitHub Personal Access Token.');
      return;
    }

    setIsConnecting(true);
    setConnectError(null);
    try {
      const res = await apiFetch('/api/github/connect', {
        method: 'POST',
        body: JSON.stringify({ token: patInput.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401 || data.isSessionError) {
          setConnectError('Your application session has expired. Please refresh the page and sign in again.');
          return;
        }
        const rawMsg = data.error || data.message;
        if (rawMsg === 'Invalid token' || rawMsg === 'invalid token') {
          throw new Error('Invalid or expired token. If this was your app session, please refresh and sign in again; if it was your GitHub PAT, please verify the token on GitHub.');
        }
        throw new Error(rawMsg || 'GitHub rejected this Personal Access Token. Please check token permissions.');
      }

      setIsConnected(true);
      setGithubUser(data.githubUser);
      setIsConnectModalOpen(false);
      setPatInput('');
      fetchRepositories();
    } catch (err: any) {
      setConnectError(err.message || 'Connection failed.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      await apiFetch('/api/github/disconnect', { method: 'POST' });
      setIsConnected(false);
      setGithubUser(null);
      setRepos([]);
      setSelectedRepo(null);
      setIsConfiguring(false);
      setShowCredentialsDropdown(false);
    } catch (err) {
      console.warn('Disconnect error:', err);
    }
  };

  const handleSelectRepo = async (repo: GitHubRepo) => {
    // Clear any previous configuration modal and pending schemas
    setIsConfigModalOpen(false);
    setPendingConfigSchema(null);
    setPendingConfigAgentId(null);

    setSelectedRepo(repo);
    setProjectName(repo.name);
    setSelectedBranch(repo.defaultBranch || 'main');
    setSelectedCommit('');
    setRootDirectory('');
    setImportSuccess(null);
    setImportError(null);
    setIsConfiguring(true);

    setIsLoadingBranches(true);
    try {
      const res = await apiFetch(`/api/github/repos/${repo.owner}/${repo.name}/branches`);
      if (res.ok) {
        const data = await res.json();
        const branchList = (data.branches || []).map((b: any) => b.name);
        setBranches(branchList);
        const defaultBranch = branchList.includes(repo.defaultBranch)
          ? repo.defaultBranch
          : branchList[0] || 'main';
        setSelectedBranch(defaultBranch);
        fetchCommits(repo.owner, repo.name, defaultBranch);
      } else {
        setBranches(['main', 'master']);
      }
    } catch {
      setBranches(['main', 'master']);
    } finally {
      setIsLoadingBranches(false);
    }
  };

  const fetchCommits = async (owner: string, repo: string, branch: string) => {
    setIsLoadingCommits(true);
    try {
      const res = await apiFetch(
        `/api/github/repos/${owner}/${repo}/commits?branch=${encodeURIComponent(branch)}`
      );
      if (res.ok) {
        const data = await res.json();
        const commitList: GitHubCommit[] = data.commits || [];
        setCommits(commitList);
        if (commitList.length > 0) {
          setSelectedCommit(commitList[0].sha);
        }
      }
    } catch {
      setCommits([]);
    } finally {
      setIsLoadingCommits(false);
    }
  };

  const handleBranchChange = (branch: string) => {
    setSelectedBranch(branch);
    if (selectedRepo) {
      fetchCommits(selectedRepo.owner, selectedRepo.name, branch);
    }
  };

  const handleConnectPublicRepo = () => {
    setPublicRepoError(null);
    const trimmed = publicRepoUrl.trim();
    if (!trimmed) {
      setPublicRepoError('Please enter a GitHub repository URL.');
      return;
    }

    const match = trimmed.match(/github\.com\/([^/]+)\/([^/\s#?]+)/i);
    if (!match) {
      setPublicRepoError('Invalid GitHub URL. Must be in the format https://github.com/owner/repository');
      return;
    }

    const owner = match[1];
    let repo = match[2];
    if (repo.endsWith('.git')) repo = repo.slice(0, -4);

    const publicRepoObj: GitHubRepo = {
      id: Date.now(),
      name: repo,
      fullName: `${owner}/${repo}`,
      owner: owner,
      isPrivate: false,
      description: `Public GitHub repository: ${owner}/${repo}`,
      defaultBranch: 'main',
      language: 'Universal',
      stars: 0,
      updatedAt: new Date().toISOString(),
      htmlUrl: `https://github.com/${owner}/${repo}`,
    };

    setIsConfigModalOpen(false);
    setPendingConfigSchema(null);
    setPendingConfigAgentId(null);
    handleSelectRepo(publicRepoObj);
  };

  const handleConnectRepository = async () => {
    if (!selectedRepo) return;
    setIsImporting(true);
    setImportError(null);
    setImportSuccess(null);
    setIsConfigModalOpen(false);
    setPendingConfigSchema(null);
    setPendingConfigAgentId(null);

    const chosenCommit = commits.find((c) => c.sha === selectedCommit);

    try {
      const res = await apiFetch('/api/github/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: selectedRepo.id,
          owner: selectedRepo.owner,
          repo: selectedRepo.name,
          fullName: selectedRepo.fullName,
          repoUrl: selectedRepo.htmlUrl,
          branch: selectedBranch,
          commitHash: selectedCommit,
          commitMessage: chosenCommit?.message || '',
          projectName: projectName || selectedRepo.name,
          rootDirectory: rootDirectory.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to import repository.');
      }

      const newAgentId = data.agent?._id || data.agent?.id || data.project?._id || data.project?.id;

      if (newAgentId) {
        setLastConnectedAgentId(newAgentId);
        onSelectProject(newAgentId);
        localStorage.setItem('sss_selected_agent', newAgentId);
        window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: newAgentId } }));
      }

      await loadImportedProjects();

      // Always open the Env Box when connecting a repo so user sees all required fields,
      // can add custom env vars if desired, save to DB, and launch S3 testing.
      if (newAgentId) {
        setPendingConfigAgentId(newAgentId);
        setPendingConfigSchema(data.configurationSchema || EMPTY_CONFIGURATION_SCHEMA);
        setPendingSavedEnv(data.environment || {});
        setConfigSubmitError(null);
        setIsConfigModalOpen(true);
        setIsConfiguring(false);
        return;
      }

      const connectedName = data.agent?.name || data.project?.name || selectedRepo.fullName;
      setImportSuccess(`Repository "${connectedName}" connected successfully!`);
    } catch (err: any) {
      const msg = err.message || '';
      if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
        setImportError('Backend server connection interrupted. Please try clicking Connect Repository again.');
      } else {
        setImportError(msg || 'Error occurred while connecting repository.');
      }
    } finally {
      setIsImporting(false);
    }
  };

  const handleDynamicConfigSaveOnly = async (values: Record<string, any>, meta?: DynamicConfigSubmitMeta) => {
    if (!pendingConfigAgentId) return;
    setConfigSubmitError(null);
    try {
      const savedData = await saveEnvToDatabase({
        agentId: pendingConfigAgentId,
        values,
        meta,
      });
      if (savedData.environment) {
        setPendingSavedEnv(savedData.environment);
      }
      await loadImportedProjects();
      window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: pendingConfigAgentId } }));
    } catch (err: any) {
      setConfigSubmitError(err.message || 'Failed to save environment credentials.');
      throw err;
    }
  };

  const handleDynamicConfigSubmit = async (values: Record<string, any>, meta?: DynamicConfigSubmitMeta) => {
    if (!pendingConfigAgentId) return;
    setIsSubmittingConfig(true);
    setConfigSubmitError(null);
    const targetAgentId = pendingConfigAgentId;
    const targetAgentName = selectedRepo?.fullName || projectName || undefined;
    try {
      const { testRunId, testError } = await saveEnvAndStartTesting({
        agentId: targetAgentId,
        agentName: targetAgentName,
        values,
        meta,
      });

      await loadImportedProjects();
      onSelectProject(targetAgentId);
      localStorage.setItem('sss_selected_agent', targetAgentId);
      window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: targetAgentId } }));

      if (testError) {
        setConfigSubmitError(`Environment credentials saved to database, but test run could not start: ${testError}`);
        return;
      }

      setIsConfigModalOpen(false);
      setPendingConfigSchema(null);
      setPendingConfigAgentId(null);
      setPendingSavedEnv({});
      setIsConfiguring(false);
      setSelectedRepo(null);
      setImportSuccess(`Environment saved to database and S3 testing started!`);

      if (testRunId && onSelectRun) {
        onSelectRun(testRunId);
      } else {
        onNavigate('runs');
      }
    } catch (err: any) {
      setConfigSubmitError(err.message || 'Configuration submission failed.');
    } finally {
      setIsSubmittingConfig(false);
    }
  };

  const filteredRepos = repos.filter((r) => {
    const isImported = importedProjects.some((p) => p.fullName === r.fullName);
    if (repoFilter === 'connected' && !isImported) return false;
    if (repoFilter === 'not_onboarded' && isImported) return false;

    if (!repoSearch.trim()) return true;
    const q = repoSearch.toLowerCase();
    return r.fullName.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q);
  });

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">GitHub Repositories</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Connect and manage repositories used for AI agent evaluation.
          </p>
        </div>

        <button
          onClick={() => {
            if (!isConnected) {
              handleLoginWithGitHub();
            } else {
              setActiveTab('public');
            }
          }}
          className="btn-primary inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Connect Repository</span>
        </button>
      </div>

      {/* GitHub Connection Status Header / Compact Card */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-[#111827] border border-[#202B40] flex items-center justify-center text-white flex-shrink-0">
            <GithubIcon className="w-5 h-5 text-[#94A3B8]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#F5F7FF]">Connected Account</span>
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[10px] font-medium border ${
                  isConnected
                    ? 'bg-[rgba(52,211,153,0.10)] text-[#34D399] border-[rgba(52,211,153,0.20)]'
                    : 'bg-[#111827] text-[#94A3B8] border-[#202B40]'
                }`}
              >
                {isConnected ? 'Connected' : 'Not Connected'}
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8] mt-0.5">
              {isConnected && githubUser
                ? `Authorized as @${githubUser.login || githubUser.username}. Repositories are synced automatically.`
                : 'Authorize SSS Agent to browse and import repositories.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto flex-wrap">
          {isConnected ? (
            <div className="flex items-center gap-2">
              <button
                onClick={() => fetchRepositories(true)}
                disabled={isLoadingRepos}
                className="btn-secondary inline-flex items-center gap-1.5"
                title="Refresh Repositories"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRepos ? 'animate-spin text-[#00D4FF]' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                onClick={async () => {
                  await handleDisconnect();
                  handleLoginWithGitHub();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#111827] hover:bg-[#151D30] border border-[#202B40] text-slate-300 hover:text-white text-xs font-medium transition-colors"
                title="Switch to a different GitHub account"
              >
                Switch Account
              </button>
              <button
                onClick={handleDisconnect}
                className="px-2.5 py-1.5 rounded-lg bg-[rgba(251,77,106,0.10)] hover:bg-[rgba(251,77,106,0.20)] border border-[rgba(251,77,106,0.25)] text-[#FB4D6A] text-xs font-medium transition-colors"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={handleLoginWithGitHub}
                disabled={isConnecting}
                className="btn-primary inline-flex items-center gap-2"
                title="Connect with GitHub OAuth (select any account)"
              >
                {isConnecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <GithubIcon className="w-3.5 h-3.5" />
                )}
                <span>Connect GitHub</span>
              </button>
              <button
                type="button"
                onClick={() => setIsConnectModalOpen(true)}
                className="btn-secondary py-1.5 px-3 text-xs"
                title="Connect directly using a GitHub Personal Access Token"
              >
                Use Token (PAT)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Workspace Repositories / Configuration Section */}
      <div className="space-y-4">
        {/* Sub-navigation tabs */}
        <div className="flex items-center justify-between border-b border-[#202B40] pb-2">
          <div className="flex items-center gap-4 text-xs">
            <button
              onClick={() => {
                setActiveTab('provider');
                setIsConfiguring(false);
                setSelectedRepo(null);
                setIsConfigModalOpen(false);
                setPendingConfigSchema(null);
                setPendingConfigAgentId(null);
              }}
              className={`pb-2 -mb-2 font-medium transition-colors border-b-2 ${
                activeTab === 'provider' && !isConfiguring && !isConfigModalOpen
                  ? 'border-[#00D4FF] text-[#00D4FF]'
                  : 'border-transparent text-[#94A3B8] hover:text-[#F5F7FF]'
              }`}
            >
              GitHub Repositories ({repos.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('public');
                setIsConfiguring(false);
                setSelectedRepo(null);
                setIsConfigModalOpen(false);
                setPendingConfigSchema(null);
                setPendingConfigAgentId(null);
              }}
              className={`pb-2 -mb-2 font-medium transition-colors border-b-2 ${
                activeTab === 'public' && !isConfiguring && !isConfigModalOpen
                  ? 'border-[#00D4FF] text-[#00D4FF]'
                  : 'border-transparent text-[#94A3B8] hover:text-[#F5F7FF]'
              }`}
            >
              Public Git URL
            </button>
          </div>

          {activeTab === 'provider' && isConnected && (
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search repositories..."
                  value={repoSearch}
                  onChange={(e) => setRepoSearch(e.target.value)}
                  className="input-base pl-8 pr-3 py-1 w-44 sm:w-56"
                />
              </div>

              {/* Filters */}
              <div className="flex items-center rounded-lg bg-[#0C111C] border border-[#202B40] p-0.5 text-[11px]">
                <button
                  onClick={() => setRepoFilter('all')}
                  className={`px-2 py-0.5 rounded-md ${
                    repoFilter === 'all' ? 'bg-[#111827] text-white font-medium' : 'text-[#94A3B8]'
                  }`}
                >
                  All
                </button>
                <button
                  onClick={() => setRepoFilter('connected')}
                  className={`px-2 py-0.5 rounded-md ${
                    repoFilter === 'connected' ? 'bg-[#111927] text-white font-medium' : 'text-[#94A3B8]'
                  }`}
                >
                  Connected
                </button>
                <button
                  onClick={() => setRepoFilter('not_onboarded')}
                  className={`px-2 py-0.5 rounded-md ${
                    repoFilter === 'not_onboarded' ? 'bg-[#111927] text-white font-medium' : 'text-[#94A3B8]'
                  }`}
                >
                  Not onboarded
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Tab 1: Provider Repositories Table / Empty State */}
        {activeTab === 'provider' && !isConfiguring && !isConfigModalOpen && (
          <div>
            {!isConnected ? (
              <EmptyState
                icon={GithubIcon}
                title="No repositories connected"
                description="Connect GitHub to import repositories for AI agent reliability evaluation."
                action={{
                  label: 'Connect GitHub',
                  icon: GithubIcon,
                  onClick: handleLoginWithGitHub,
                }}
              />
            ) : isLoadingRepos ? (
              <div className="py-12 text-center text-xs text-[#94A3B8] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#00D4FF]" />
                <span>Loading repositories from GitHub...</span>
              </div>
            ) : filteredRepos.length === 0 ? (
              <EmptyState
                icon={FolderGit2}
                title="No repositories found"
                description={
                  repoSearch
                    ? `No repositories matched your search query "${repoSearch}".`
                    : 'No repositories available under this account.'
                }
              />
            ) : (
              <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#111927] text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider border-b border-[#202B40]">
                      <tr>
                        <th className="py-2.5 px-4">Repository</th>
                        <th className="py-2.5 px-4">Branch</th>
                        <th className="py-2.5 px-4">Language</th>
                        <th className="py-2.5 px-4">Agent Status</th>
                        <th className="py-2.5 px-4">Last Synced</th>
                        <th className="py-2.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#202B40]/60 text-slate-300">
                      {filteredRepos.map((repo) => {
                        const importedMatch = importedProjects.find((p) => p.fullName === repo.fullName);
                        return (
                          <tr key={repo.id} className="hover:bg-[#111827]/60 transition-colors">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <GithubIcon className="w-4 h-4 text-[#64748B] flex-shrink-0" />
                                <div className="min-w-0">
                                  <div className="font-semibold text-white truncate max-w-[220px]">
                                    {repo.name}
                                  </div>
                                  <div className="text-[10px] text-[#64748B] truncate max-w-[220px]">
                                    {repo.owner}/{repo.name}
                                  </div>
                                </div>
                                {repo.isPrivate && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] bg-[#111827] text-[#94A3B8] border border-[#202B40] flex items-center gap-0.5">
                                    <Lock className="w-2.5 h-2.5" />
                                    Private
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] text-[#94A3B8]">
                              {repo.defaultBranch || 'main'}
                            </td>
                            <td className="py-3 px-4 text-[11px] text-[#94A3B8]">{repo.language || 'Universal'}</td>
                            <td className="py-3 px-4">
                              <StatusBadge
                                status={importedMatch ? 'Connected' : 'Not Configured'}
                                size="xs"
                              />
                            </td>
                            <td className="py-3 px-4 text-[11px] text-[#64748B]">
                              {formatRelativeTime(repo.updatedAt)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {importedMatch ? (
                                <button
                                  onClick={() => {
                                    onSelectProject(importedMatch.id);
                                    window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: importedMatch.id } }));
                                    onNavigate('scenarios');
                                  }}
                                  className="px-2.5 py-1 rounded-md bg-[rgba(0,212,255,0.08)] hover:bg-[rgba(0,212,255,0.16)] text-[#00D4FF] text-[11px] font-medium border border-[rgba(0,212,255,0.25)] transition-colors"
                                >
                                  View Agent
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleSelectRepo(repo)}
                                  className="btn-secondary py-1 px-2.5 text-[11px]"
                                >
                                  Connect
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Public Git Repository URL */}
        {activeTab === 'public' && !isConfiguring && !isConfigModalOpen && (
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-3 shadow-sm">
            <div>
              <label className="block text-xs font-semibold text-[#F5F7FF] mb-1.5">
                Public GitHub Repository URL
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  placeholder="https://github.com/owner/repository"
                  value={publicRepoUrl}
                  onChange={(e) => {
                    setPublicRepoUrl(e.target.value);
                    setPublicRepoError(null);
                  }}
                  className="input-base flex-1 font-mono"
                />
                <button
                  onClick={handleConnectPublicRepo}
                  disabled={!publicRepoUrl.trim()}
                  className="btn-primary"
                >
                  Connect
                </button>
              </div>
              {publicRepoError && <p className="text-xs text-[#FB4D6A] mt-2">{publicRepoError}</p>}
              <p className="text-[11px] text-[#94A3B8] mt-2 leading-relaxed">
                Import any open-source or public AI agent repository into SSS Agent for sandboxed evaluation without giving private GitHub account tokens.
              </p>
            </div>
          </div>
        )}

        {/* Dynamic Requirement Configuration Form View (Section 5) */}
        {isConfigModalOpen && pendingConfigSchema && (
          <div className="space-y-3">
            {configSubmitError && (
              <div className="p-3 bg-[rgba(251,77,106,0.10)] border border-[rgba(251,77,106,0.25)] rounded-lg text-[#FB4D6A] text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{configSubmitError}</span>
              </div>
            )}
            <DynamicConfigurationForm
              key={pendingConfigAgentId || selectedRepo?.fullName || projectName || 'config-form'}
              schema={pendingConfigSchema}
              projectName={selectedRepo?.fullName || projectName || 'Repository'}
              savedEnvironment={pendingSavedEnv}
              onSaveOnly={handleDynamicConfigSaveOnly}
              onSubmit={handleDynamicConfigSubmit}
              onCancel={() => {
                setIsConfigModalOpen(false);
                setPendingConfigSchema(null);
                setPendingConfigAgentId(null);
                setPendingSavedEnv({});
                setConfigSubmitError(null);
                setIsConfiguring(false);
                setSelectedRepo(null);
              }}
              isSubmitting={isSubmittingConfig}
            />
          </div>
        )}

        {/* Repository Configuration View */}
        {isConfiguring && selectedRepo && !isConfigModalOpen && (
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-6 space-y-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-[#202B40] pb-3.5">
              <div className="flex items-center gap-2.5">
                <GithubIcon className="w-4 h-4 text-slate-300" />
                <span className="text-sm font-semibold text-white">{selectedRepo.fullName}</span>
                <a
                  href={selectedRepo.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#94A3B8] hover:text-[#00D4FF] transition-colors"
                  title="Open on GitHub"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsConfiguring(false);
                  setSelectedRepo(null);
                  setIsConfigModalOpen(false);
                  setPendingConfigSchema(null);
                  setPendingConfigAgentId(null);
                }}
                className="text-xs text-[#00D4FF] hover:text-[#38BDF8] transition-colors"
              >
                ← Choose a different repository
              </button>
            </div>

            {importSuccess ? (
              <div className="p-4 bg-[rgba(52,211,153,0.10)] border border-[rgba(52,211,153,0.25)] rounded-xl space-y-3">
                <div className="flex items-center gap-2 text-[#34D399] text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{importSuccess}</span>
                </div>
                <p className="text-xs text-slate-300">
                  Your repository is connected and ready. You can now generate adversarial test scenarios or execute sandbox evaluations.
                </p>
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => {
                      if (lastConnectedAgentId) {
                        onSelectProject(lastConnectedAgentId);
                        window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: lastConnectedAgentId } }));
                      }
                      onNavigate('scenarios');
                    }}
                    className="btn-ai-primary inline-flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate Scenarios</span>
                  </button>
                  <button
                    onClick={() => {
                      if (lastConnectedAgentId) {
                        onSelectProject(lastConnectedAgentId);
                        window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: lastConnectedAgentId } }));
                      }
                      onNavigate('agents');
                    }}
                    className="btn-secondary"
                  >
                    View Agent in Registry
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                      Project Name
                    </label>
                    <input
                      type="text"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      className="input-base w-full"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1">Branch</label>
                    <select
                      value={selectedBranch}
                      onChange={(e) => handleBranchChange(e.target.value)}
                      disabled={isLoadingBranches}
                      className="input-base w-full cursor-pointer"
                    >
                      {branches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {commits.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                      Commit Snapshot
                    </label>
                    <select
                      value={selectedCommit}
                      onChange={(e) => setSelectedCommit(e.target.value)}
                      className="input-base w-full font-mono cursor-pointer"
                    >
                      {commits.map((c) => (
                        <option key={c.sha} value={c.sha}>
                          {c.shortSha} - {c.message.slice(0, 60)} ({c.author})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {importError && (
                  <div className="p-3 bg-[rgba(251,77,106,0.10)] border border-[rgba(251,77,106,0.25)] rounded-lg text-[#FB4D6A] text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{importError}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#202B40]">
                  <button
                    type="button"
                    onClick={() => {
                      setIsConfiguring(false);
                      setSelectedRepo(null);
                      setIsConfigModalOpen(false);
                      setPendingConfigSchema(null);
                      setPendingConfigAgentId(null);
                      setImportError(null);
                      setImportSuccess(null);
                    }}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-[#F5F7FF] transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConnectRepository}
                    disabled={isImporting}
                    className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isImporting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Connecting Repository...</span>
                      </>
                    ) : (
                      <span>Connect Repository</span>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Connected Repositories in Workspace Section */}
        {importedProjects.length > 0 && !isConfiguring && (
          <div className="space-y-3 pt-4 border-t border-[#202B40]/60">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F5F7FF] flex items-center gap-2">
                <FolderGit2 className="w-4 h-4 text-[#00D4FF]" />
                <span>Connected Repositories in Workspace</span>
                <span className="text-xs font-normal text-[#64748B]">({importedProjects.length})</span>
              </h2>
            </div>

            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] divide-y divide-[#202B40] overflow-hidden shadow-sm">
              {importedProjects.map((proj) => (
                <div
                  key={proj.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#101827] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2.5">
                      <span className="font-semibold text-xs text-[#F5F7FF] truncate">
                        {proj.fullName}
                      </span>
                      <StatusBadge status={proj.status === 'CONFIGURATION_REQUIRED' ? 'Config Required' : 'Connected'} size="xs" />
                    </div>
                    <div className="text-[11px] text-[#94A3B8] flex items-center gap-3 flex-wrap">
                      <span>Branch: <strong className="text-slate-300 font-mono">{proj.branch}</strong></span>
                      {proj.commitHash && (
                        <span className="font-mono text-[#64748B]">
                          Commit: {proj.commitHash.substring(0, 7)}
                        </span>
                      )}
                      <span>{proj.language}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto">
                    <button
                      onClick={async () => {
                        try {
                          const res = await apiFetch(`/api/agents/${proj.id}/requirements`);
                          const data = res.ok ? await res.json() : {};
                          setPendingConfigAgentId(proj.id);
                          setPendingConfigSchema(data.schema || EMPTY_CONFIGURATION_SCHEMA);
                          setPendingSavedEnv(data.savedEnvironment || {});
                          setConfigSubmitError(null);
                          setSelectedRepo({
                            id: Number(proj.id) || Date.now(),
                            name: proj.repoName || proj.name,
                            fullName: proj.fullName,
                            owner: proj.owner,
                            isPrivate: proj.isPrivate,
                            description: '',
                            defaultBranch: proj.branch,
                            language: proj.language,
                            stars: 0,
                            updatedAt: proj.updatedAt || new Date().toISOString(),
                            htmlUrl: proj.repoUrl || '',
                          });
                          setProjectName(proj.fullName || proj.name);
                          setIsConfigModalOpen(true);
                          setIsConfiguring(false);
                        } catch (e) {
                          console.error('Failed to load requirements', e);
                        }
                      }}
                      className={
                        proj.status === 'CONFIGURATION_REQUIRED'
                          ? 'btn-primary py-1.5 px-3 text-xs inline-flex items-center gap-1.5'
                          : 'btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5'
                      }
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>{proj.status === 'CONFIGURATION_REQUIRED' ? 'Configure Env' : 'Env & Test'}</span>
                    </button>
                    <button
                      onClick={() => {
                        onSelectProject(proj.id);
                        localStorage.setItem('sss_selected_agent', proj.id);
                        window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: proj.id } }));
                        onNavigate('scenarios');
                      }}
                      className="btn-ai-primary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Generate Tests</span>
                    </button>
                    <button
                      onClick={() => {
                        onSelectProject(proj.id);
                        localStorage.setItem('sss_selected_agent', proj.id);
                        window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: proj.id } }));
                        onNavigate('runs');
                      }}
                      className="btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
                    >
                      <PlayCircle className="w-3.5 h-3.5 text-[#00D4FF]" />
                      <span>Runs</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* PAT Fallback Connection Modal */}
      {isConnectModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0C111C] border border-[#202B40] rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
              <div className="flex items-center gap-2 text-white font-semibold text-xs">
                <GithubIcon className="w-4 h-4" />
                <span>Connect GitHub Personal Access Token</span>
              </div>
              <button
                onClick={() => setIsConnectModalOpen(false)}
                className="text-[#94A3B8] hover:text-white text-xs"
              >
                ✕
              </button>
            </div>

            {connectError && (
              <div className="p-3 bg-[rgba(251,191,36,0.10)] border border-[rgba(251,191,36,0.25)] rounded-lg text-[#FBBF24] text-xs">
                {connectError}
              </div>
            )}

            <form onSubmit={handleConnectWithToken} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Personal Access Token (classic or fine-grained)
                </label>
                <input
                  type="password"
                  value={patInput}
                  onChange={(e) => setPatInput(e.target.value)}
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  className="input-base w-full font-mono"
                />
                <span className="text-[10px] text-[#64748B] mt-1 block">
                  Requires <code className="text-[#00D4FF]">repo</code> scope to list private repositories.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsConnectModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-[#94A3B8] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isConnecting || !patInput.trim()}
                  className="btn-primary"
                >
                  {isConnecting ? 'Authenticating...' : 'Connect'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default GitHubReposPage;
