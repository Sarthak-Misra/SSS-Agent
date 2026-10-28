import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  ChevronDown,
  ExternalLink,
  Lock,
  Globe,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Sparkles,
  PlayCircle,
  GitBranch,
  GitCommit,
  LogOut,
  KeyRound,
  Check,
  FolderGit2,
  ArrowRight,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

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
}

interface GitHubReposPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectProject: (projectId: string) => void;
}

function formatRelativeTime(dateString: string): string {
  if (!dateString) return '';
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
  if (diffDays < 365) {
    const d = new Date(dateString);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const d = new Date(dateString);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const GitHubReposPage: React.FC<GitHubReposPageProps> = ({
  onNavigate,
  onSelectProject,
}) => {
  // Navigation tabs: 'provider' (Git Provider) | 'public' (Public Git Repository)
  const [activeTab, setActiveTab] = useState<'provider' | 'public'>('provider');

  // Connection & User State
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [githubUser, setGithubUser] = useState<any>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(true);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState<boolean>(false);
  const [showCredentialsDropdown, setShowCredentialsDropdown] = useState<boolean>(false);
  const [showTokenFallback, setShowTokenFallback] = useState<boolean>(false);
  const [patInput, setPatInput] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Repositories State
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [isLoadingRepos, setIsLoadingRepos] = useState<boolean>(false);
  const [repoSearch, setRepoSearch] = useState<string>('');

  // Selected Repository & Configuration State
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepo | null>(null);
  const [isConfiguring, setIsConfiguring] = useState<boolean>(false);
  const [projectName, setProjectName] = useState<string>('');
  const [selectedBranch, setSelectedBranch] = useState<string>('main');
  const [selectedCommit, setSelectedCommit] = useState<string>('');
  const [rootDirectory, setRootDirectory] = useState<string>('');
  const [branches, setBranches] = useState<string[]>([]);
  const [commits, setCommits] = useState<GitHubCommit[]>([]);
  const [isLoadingBranches, setIsLoadingBranches] = useState<boolean>(false);
  const [isLoadingCommits, setIsLoadingCommits] = useState<boolean>(false);

  // Public Git Repository state
  const [publicRepoUrl, setPublicRepoUrl] = useState<string>('');
  const [publicRepoError, setPublicRepoError] = useState<string | null>(null);

  // Import State
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Workspace Imported Projects
  const [importedProjects, setImportedProjects] = useState<ImportedProject[]>([]);
  const [isLoadingImported, setIsLoadingImported] = useState<boolean>(false);

  const credentialsRef = useRef<HTMLDivElement>(null);

  // Close credentials menu when clicking outside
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
    checkConnectionStatus();
    loadImportedProjects();

    // Check if returning from GitHub OAuth redirect
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (code) {
      handleOAuthCodeExchange(code);
    }
  }, []);

  const handleOAuthCodeExchange = async (code: string) => {
    setIsConnecting(true);
    setConnectError(null);
    try {
      const res = await apiFetch('/api/github/oauth-callback', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (res.ok && data.connected) {
        setIsConnected(true);
        setGithubUser(data.githubUser);
        fetchRepositories();
        setIsConnectModalOpen(false);
        // Clean OAuth code from URL without refreshing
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
        if (data.error === 'OAUTH_NOT_CONFIGURED') {
          // Open modal with token fallback explanation
          setIsConnectModalOpen(true);
          setShowTokenFallback(true);
          setConnectError(
            'GitHub OAuth is not configured on the local server (GITHUB_CLIENT_ID missing in backend .env). Please enter a Personal Access Token below to connect.'
          );
          return;
        }
        throw new Error(data.message || data.error || 'Failed to initialize GitHub OAuth.');
      }

      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err: any) {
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
        if (data.connected) {
          fetchRepositories();
        }
      }
    } catch (err) {
      console.warn('Failed to check GitHub status:', err);
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const loadImportedProjects = async () => {
    setIsLoadingImported(true);
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.agents)) {
          setImportedProjects(
            data.agents.map((ag: any) => ({
              id: ag.id,
              name: ag.name,
              fullName: ag.fullName || ag.name,
              owner: ag.owner || (ag.name.includes('/') ? ag.name.split('/')[0] : ''),
              repoName: ag.repoName || (ag.name.includes('/') ? ag.name.split('/')[1] : ag.name),
              repoUrl: ag.repoUrl || '',
              branch: ag.branch || 'main',
              commitHash: ag.commitHash || '',
              commitMessage: ag.commitMessage || '',
              language: ag.language || ag.domain || 'Universal',
              isPrivate: !!ag.isPrivate,
              status: ag.status || 'READY',
            }))
          );
        }
      }
    } catch (err) {
      console.warn('Failed to load imported projects:', err);
    } finally {
      setIsLoadingImported(false);
    }
  };

  const fetchRepositories = async (search = '') => {
    setIsLoadingRepos(true);
    try {
      const query = search ? `?search=${encodeURIComponent(search)}` : '';
      const res = await apiFetch(`/api/github/repos${query}`);
      if (res.ok) {
        const data = await res.json();
        setRepos(data.repos || []);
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
        throw new Error(data.error || 'Failed to authenticate token with GitHub.');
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
    setSelectedRepo(repo);
    setProjectName(repo.name);
    setSelectedBranch(repo.defaultBranch || 'main');
    setSelectedCommit('');
    setRootDirectory('');
    setImportSuccess(null);
    setImportError(null);
    setIsConfiguring(true);

    // Fetch branches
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

    // Match github URL: https://github.com/owner/repo or github.com/owner/repo
    const match = trimmed.match(/github\.com\/([^\/]+)\/([^\/\s#?]+)/i);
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

    handleSelectRepo(publicRepoObj);
  };

  const handleConnectRepository = async () => {
    if (!selectedRepo) return;
    setIsImporting(true);
    setImportError(null);
    setImportSuccess(null);

    const chosenCommit = commits.find((c) => c.sha === selectedCommit);

    try {
      const res = await apiFetch('/api/github/import', {
        method: 'POST',
        body: JSON.stringify({
          owner: selectedRepo.owner,
          repo: selectedRepo.name,
          branch: selectedBranch,
          commitHash: selectedCommit,
          commitMessage: chosenCommit?.message || '',
          isPrivate: selectedRepo.isPrivate,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to connect repository.');
      }

      setImportSuccess(`Successfully connected ${selectedRepo.fullName}!`);
      const projectId = data.project?._id || data.project?.id;
      if (projectId) {
        onSelectProject(projectId);
      }
      loadImportedProjects();
    } catch (err: any) {
      setImportError(err.message || 'Connection failed.');
    } finally {
      setIsImporting(false);
    }
  };

  const filteredRepos = repos.filter(
    (r) =>
      r.name.toLowerCase().includes(repoSearch.toLowerCase()) ||
      r.fullName.toLowerCase().includes(repoSearch.toLowerCase()) ||
      (r.description && r.description.toLowerCase().includes(repoSearch.toLowerCase()))
  );

  return (
    <div className="max-w-5xl mx-auto space-y-10 pb-16">
      {/* Page Heading */}
      <div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Connect a Git repository</h1>
        <p className="text-xs text-slate-400 mt-1">
          Deploy and evaluate AI agents by connecting an authorized GitHub repository or a public Git repository.
        </p>
      </div>

      {/* Render-Style Two-Column Section: Left "Source Code", Right Tabs & Inputs */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pt-6 border-t border-slate-800">
        {/* Left Column: Source Code Label */}
        <div className="md:col-span-3">
          <h2 className="text-sm font-semibold text-white">Source Code</h2>
          <p className="text-xs text-slate-400 mt-1">
            Connect a Git provider to browse authorized repositories or supply a public Git URL.
          </p>
        </div>

        {/* Right Column: Interactive Tabs & Repo List / Setup */}
        <div className="md:col-span-9 space-y-5">
          {/* Tabs: Git Provider | Public Git Repository */}
          <div className="flex items-center gap-8 border-b border-slate-800 pb-0">
            <button
              onClick={() => {
                setActiveTab('provider');
                setIsConfiguring(false);
                setImportSuccess(null);
                setImportError(null);
              }}
              className={`pb-3 text-xs font-semibold transition-all relative ${
                activeTab === 'provider'
                  ? 'text-cyan-400 border-b-2 border-cyan-400 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Git Provider
            </button>
            <button
              onClick={() => {
                setActiveTab('public');
                setIsConfiguring(false);
                setImportSuccess(null);
                setImportError(null);
              }}
              className={`pb-3 text-xs font-semibold transition-all relative ${
                activeTab === 'public'
                  ? 'text-cyan-400 border-b-2 border-cyan-400 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Public Git Repository
            </button>
          </div>

          {/* TAB 1: GIT PROVIDER */}
          {activeTab === 'provider' && (
            <div className="space-y-4">
              {!isConfiguring ? (
                <>
                  {/* Top Bar: Search Input on Left, Credentials Dropdown on Right */}
                  <div className="flex items-center gap-3">
                    {/* Render-Style Search Box with Focused Outline */}
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Search"
                        value={repoSearch}
                        onChange={(e) => setRepoSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 bg-[#0E1524] border border-cyan-500/80 focus:border-cyan-400 rounded-md text-xs text-slate-100 placeholder-slate-400 focus:outline-none shadow-sm transition-all"
                      />
                    </div>

                    {/* Credentials Selector Dropdown */}
                    <div className="relative" ref={credentialsRef}>
                      <button
                        onClick={() => setShowCredentialsDropdown(!showCredentialsDropdown)}
                        className="flex items-center gap-2 bg-[#0E1524] hover:bg-slate-800 border border-slate-700/80 rounded-md px-3 py-2 text-xs font-medium text-slate-200 transition-colors"
                      >
                        <GithubIcon className="w-4 h-4 text-slate-300" />
                        <span>Credentials ({isConnected ? 1 : 0})</span>
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 ml-1" />
                      </button>

                      {showCredentialsDropdown && (
                        <div className="absolute right-0 top-full mt-1.5 w-60 bg-[#0F172A] border border-slate-800 rounded-lg shadow-2xl py-1.5 z-40 text-xs">
                          {isConnected && githubUser ? (
                            <>
                              <div className="px-3 py-2 border-b border-slate-800">
                                <div className="text-[10px] text-slate-400 font-medium">Connected as</div>
                                <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5 mt-0.5">
                                  <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                                  @{githubUser.username}
                                </div>
                              </div>
                              <button
                                onClick={() => {
                                  setShowCredentialsDropdown(false);
                                  setIsConnectModalOpen(true);
                                }}
                                className="w-full text-left px-3 py-2 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                              >
                                Re-authenticate / Update Token
                              </button>
                              <button
                                onClick={handleDisconnect}
                                className="w-full text-left px-3 py-2 text-rose-400 hover:bg-rose-950/30 transition-colors flex items-center gap-1.5"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                                <span>Disconnect GitHub</span>
                              </button>
                            </>
                          ) : (
                            <div className="p-3 text-center space-y-2">
                              <p className="text-slate-400 text-[11px]">No GitHub account currently linked.</p>
                              <button
                                onClick={() => {
                                  setShowCredentialsDropdown(false);
                                  setIsConnectModalOpen(true);
                                }}
                                className="w-full py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-xs font-semibold"
                              >
                                Connect Account
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Repositories List Container */}
                  <div className="border border-slate-800 rounded-lg overflow-hidden bg-[#0A0F19] shadow-inner">
                    {!isConnected ? (
                      <div className="p-10 text-center space-y-3">
                        <div className="w-12 h-12 rounded-full bg-[#181F2E] text-white flex items-center justify-center mx-auto border border-slate-700 shadow-md">
                          <GithubIcon className="w-6 h-6" />
                        </div>
                        <h3 className="text-sm font-semibold text-white">Connect your GitHub account</h3>
                        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                          Authorize SSS-Agent to access and import your repositories directly with 1-click GitHub authorization.
                        </p>
                        <button
                          onClick={handleLoginWithGitHub}
                          disabled={isConnecting}
                          className="inline-flex items-center gap-2.5 bg-[#24292F] hover:bg-[#1B1F23] text-white px-5 py-2.5 rounded-xl text-xs font-semibold shadow-md border border-slate-700 hover:border-slate-500 transition-all mt-2 group"
                        >
                          {isConnecting ? (
                            <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                          ) : (
                            <GithubIcon className="w-4 h-4 text-white group-hover:scale-110 transition-transform" />
                          )}
                          <span>Login with GitHub</span>
                        </button>
                      </div>
                    ) : isLoadingRepos ? (
                      <div className="p-10 text-center text-slate-400 text-xs flex items-center justify-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                        <span>Loading repositories from GitHub...</span>
                      </div>
                    ) : filteredRepos.length === 0 ? (
                      <div className="p-10 text-center text-slate-400 text-xs">
                        No repositories found matching "{repoSearch}".
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-800/70 max-h-[460px] overflow-y-auto">
                        {filteredRepos.map((repo) => (
                          <div
                            key={repo.id}
                            onClick={() => handleSelectRepo(repo)}
                            className="group flex items-center justify-between px-4 py-3 hover:bg-slate-800/60 cursor-pointer transition-colors"
                          >
                            {/* Left: GitHub Cat Icon + Name */}
                            <div className="flex items-center gap-3 min-w-0 pr-2">
                              <GithubIcon className="w-4 h-4 text-slate-400 group-hover:text-cyan-400 flex-shrink-0 transition-colors" />
                              <div className="flex items-baseline gap-1.5 truncate">
                                <span className="text-xs font-normal text-slate-300 truncate">{repo.owner}</span>
                                <span className="text-xs text-slate-500 font-light">/</span>
                                <span className="text-xs font-semibold text-white truncate">{repo.name}</span>
                              </div>
                              {repo.isPrivate && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] bg-slate-800 text-slate-400 border border-slate-700/60 flex items-center gap-0.5">
                                  <Lock className="w-2.5 h-2.5" />
                                  Private
                                </span>
                              )}
                            </div>

                            {/* Right: Relative Timestamp + Connect Button */}
                            <div className="flex items-center gap-4 flex-shrink-0">
                              <span className="text-xs text-slate-400">
                                {formatRelativeTime(repo.updatedAt)}
                              </span>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectRepo(repo);
                                }}
                                className="px-3 py-1 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-xs font-semibold shadow-sm transition-all"
                              >
                                Connect
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Render-Style Helper Footer */}
                  {isConnected && (
                    <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 px-1">
                      <span>Can't find your repository? Make sure permissions or PAT scopes are granted.</span>
                      <button
                        onClick={() => setIsConnectModalOpen(true)}
                        className="text-cyan-400 hover:text-cyan-300 hover:underline"
                      >
                        Configure GitHub App / Permissions
                      </button>
                    </div>
                  )}
                </>
              ) : (
                /* RENDER REPOSITORY CONFIGURATION VIEW */
                selectedRepo && (
                  <div className="bg-[#0E1524] border border-slate-800 rounded-xl p-6 space-y-5 animate-in fade-in">
                    {/* Selected Repo Header */}
                    <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                      <div className="flex items-center gap-2.5">
                        <GithubIcon className="w-5 h-5 text-slate-300" />
                        <span className="text-sm font-semibold text-white">{selectedRepo.fullName}</span>
                        <a
                          href={selectedRepo.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-cyan-400 transition-colors"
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
                        }}
                        className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors"
                      >
                        ← Choose a different repository
                      </button>
                    </div>

                    {/* Success / Error Messages */}
                    {importSuccess ? (
                      <div className="p-4 bg-emerald-950/40 border border-emerald-800/60 rounded-xl space-y-3">
                        <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
                          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                          <span>{importSuccess}</span>
                        </div>
                        <p className="text-xs text-slate-300">
                          Your repository is connected and ready. You can generate adversarial test scenarios or execute sandbox runs.
                        </p>
                        <div className="flex items-center gap-3 pt-2">
                          <button
                            onClick={() => onNavigate('scenarios')}
                            className="flex items-center gap-1.5 px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold shadow-md transition-all"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Generate Test Scenarios</span>
                          </button>
                          <button
                            onClick={() => onNavigate('overview')}
                            className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold border border-slate-700 transition-all"
                          >
                            <span>Go to Dashboard</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* Configuration Form */
                      <div className="space-y-4">
                        {/* Name Field */}
                        <div>
                          <label className="block text-xs font-semibold text-slate-200 mb-1">
                            Name
                          </label>
                          <input
                            type="text"
                            value={projectName}
                            onChange={(e) => setProjectName(e.target.value)}
                            className="w-full bg-[#080D16] border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
                          />
                          <p className="text-[11px] text-slate-400 mt-1">
                            The unique name identifying this AI agent project in your workspace.
                          </p>
                        </div>

                        {/* Branch & Commit Fields */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-semibold text-slate-200 mb-1 flex items-center justify-between">
                              <span className="flex items-center gap-1">
                                <GitBranch className="w-3.5 h-3.5 text-cyan-400" />
                                Branch
                              </span>
                              {isLoadingBranches && <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />}
                            </label>
                            <select
                              value={selectedBranch}
                              onChange={(e) => handleBranchChange(e.target.value)}
                              disabled={isLoadingBranches || branches.length === 0}
                              className="w-full bg-[#080D16] border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-white focus:outline-none disabled:opacity-50"
                            >
                              {branches.length > 0 ? (
                                branches.map((b) => (
                                  <option key={b} value={b}>
                                    {b}
                                  </option>
                                ))
                              ) : (
                                <option value="main">main</option>
                              )}
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-slate-200 mb-1 flex items-center justify-between">
                              <span className="flex items-center gap-1">
                                <GitCommit className="w-3.5 h-3.5 text-cyan-400" />
                                Commit (Optional)
                              </span>
                              {isLoadingCommits && <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />}
                            </label>
                            <select
                              value={selectedCommit}
                              onChange={(e) => setSelectedCommit(e.target.value)}
                              disabled={isLoadingCommits || commits.length === 0}
                              className="w-full bg-[#080D16] border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none disabled:opacity-50"
                            >
                              <option value="">Latest commit (HEAD)</option>
                              {commits.map((c) => (
                                <option key={c.sha} value={c.sha}>
                                  [{c.shortSha}] {c.message.slice(0, 32)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Root Directory */}
                        <div>
                          <label className="block text-xs font-semibold text-slate-200 mb-1">
                            Root Directory (Optional)
                          </label>
                          <input
                            type="text"
                            placeholder="./"
                            value={rootDirectory}
                            onChange={(e) => setRootDirectory(e.target.value)}
                            className="w-full bg-[#080D16] border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-600 focus:outline-none"
                          />
                          <p className="text-[11px] text-slate-400 mt-1">
                            Defaults to the project root. Specify a subfolder if your agent lives in a subdirectory.
                          </p>
                        </div>

                        {/* Error Notification */}
                        {importError && (
                          <div className="p-3 bg-rose-950/40 border border-rose-800/40 rounded-lg text-rose-400 text-xs flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 flex-shrink-0" />
                            <span>{importError}</span>
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
                          <button
                            type="button"
                            onClick={() => {
                              setIsConfiguring(false);
                              setSelectedRepo(null);
                            }}
                            className="px-4 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleConnectRepository}
                            disabled={isImporting}
                            className="flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-semibold bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white shadow-md transition-all disabled:opacity-50"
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
                )
              )}
            </div>
          )}

          {/* TAB 2: PUBLIC GIT REPOSITORY */}
          {activeTab === 'public' && !isConfiguring && (
            <div className="bg-[#0E1524] border border-slate-800 rounded-xl p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-white mb-2">
                  Public Git repository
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
                    className="flex-1 bg-[#080D16] border border-slate-700/80 focus:border-cyan-500 rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                  />
                  <button
                    onClick={handleConnectPublicRepo}
                    disabled={!publicRepoUrl.trim()}
                    className="px-5 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-all shadow-sm"
                  >
                    Connect
                  </button>
                </div>
                {publicRepoError && (
                  <p className="text-xs text-rose-400 mt-2">{publicRepoError}</p>
                )}
                <p className="text-xs text-slate-400 mt-3 leading-relaxed">
                  Public repositories from GitHub can be connected without giving SSS-Agent access to your private GitHub account.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Connected Repositories Section */}
      <div className="pt-8 border-t border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <FolderGit2 className="w-4 h-4 text-cyan-400" />
              <span>Connected Repositories in Workspace</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Active repositories imported into SSS-Agent for reliability testing.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 bg-slate-900 border border-slate-800 px-2.5 py-1 rounded-full">
            {importedProjects.length} connected
          </span>
        </div>

        {isLoadingImported ? (
          <div className="p-8 text-center text-slate-500 text-xs">Loading imported projects...</div>
        ) : importedProjects.length === 0 ? (
          <div className="p-8 bg-[#0B101B] border border-slate-800/80 rounded-xl text-center text-slate-500 text-xs">
            No repositories connected yet. Select or enter a repository above to connect it.
          </div>
        ) : (
          <div className="border border-slate-800 rounded-xl overflow-hidden bg-[#0A0F19] divide-y divide-slate-800/60 shadow-sm">
            {importedProjects.map((proj) => (
              <div
                key={proj.id}
                className="p-4 flex items-center justify-between hover:bg-slate-850/50 transition-colors"
              >
                <div className="space-y-1 min-w-0 pr-4">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-white truncate">{proj.name}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-950/60 text-emerald-400 border border-emerald-800/40">
                      Connected
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-3">
                    <span>
                      Branch: <strong className="text-slate-300">{proj.branch}</strong>
                    </span>
                    {proj.commitHash && (
                      <span className="font-mono text-slate-500">
                        Commit: {proj.commitHash.slice(0, 7)}
                      </span>
                    )}
                    <span>{proj.language}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => {
                      onSelectProject(proj.id);
                      onNavigate('scenarios');
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shadow-sm transition-all"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate Tests</span>
                  </button>
                  <button
                    onClick={() => {
                      onSelectProject(proj.id);
                      onNavigate('runs');
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition-colors"
                  >
                    <PlayCircle className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Runs</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* GitHub Authentication Modal (Login with GitHub) */}
      {isConnectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="bg-[#0e131f] border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-5 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-white font-semibold text-sm">
                <GithubIcon className="w-5 h-5 text-white" />
                <span>Login with GitHub</span>
              </div>
              <button
                onClick={() => {
                  setIsConnectModalOpen(false);
                  setConnectError(null);
                }}
                className="text-slate-400 hover:text-white text-xs p-1 rounded hover:bg-slate-800"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Connect your GitHub account with 1-click authorization to browse, import, and test repositories in SSS-Agent.
            </p>

            {/* Primary Action: Official "Login with GitHub" Button */}
            <button
              type="button"
              onClick={handleLoginWithGitHub}
              disabled={isConnecting}
              className="w-full flex items-center justify-center gap-3 bg-[#24292F] hover:bg-[#1B1F23] text-white font-semibold py-3 px-4 rounded-xl border border-slate-700 shadow-md hover:border-slate-500 transition-all text-sm group"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                  <span>Connecting to GitHub...</span>
                </>
              ) : (
                <>
                  <GithubIcon className="w-5 h-5 text-white group-hover:scale-110 transition-transform" />
                  <span>Login with GitHub</span>
                </>
              )}
            </button>

            {/* Error / Status Alert */}
            {connectError && (
              <div className="p-3 bg-rose-950/40 border border-rose-800/40 rounded-lg text-rose-300 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-snug">{connectError}</span>
              </div>
            )}

            {/* Collapsible / Optional PAT Fallback */}
            <div className="pt-2 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => setShowTokenFallback(!showTokenFallback)}
                className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors flex items-center justify-between w-full"
              >
                <span>Or connect using Personal Access Token</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showTokenFallback ? 'rotate-180' : ''}`} />
              </button>

              {showTokenFallback && (
                <form onSubmit={handleConnectWithToken} className="space-y-3 pt-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      GitHub Personal Access Token (classic or fine-grained)
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                      <input
                        type="password"
                        placeholder="ghp_... or github_pat_..."
                        value={patInput}
                        onChange={(e) => setPatInput(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                    <p className="text-[10px] text-slate-500 mt-1">
                      Required scopes: <code className="text-cyan-400 font-mono">repo</code> and <code className="text-cyan-400 font-mono">read:user</code>.
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={isConnecting || !patInput.trim()}
                      className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-medium text-xs px-3.5 py-1.5 rounded-lg transition-all disabled:opacity-50"
                    >
                      {isConnecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span>Authenticate Token</span>}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default GitHubReposPage;
