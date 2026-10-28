import React, { useState, useEffect } from 'react';
import {
  GitFork,
  Search,
  ExternalLink,
  Lock,
  Globe,
  Star,
  GitBranch,
  GitCommit,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  ArrowRight,
  Shield,
  Layers,
  LogOut,
  KeyRound,
  FileCode,
} from 'lucide-react';

const GithubIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg className={className} fill="currentColor" viewBox="0 0 24 24">
    <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
  </svg>
);
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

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
  analysisStatus: 'IDLE' | 'ANALYZING' | 'ANALYZED' | 'FAILED';
  status: string;
}

interface GitHubReposPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectProject: (projectId: string) => void;
}

export const GitHubReposPage: React.FC<GitHubReposPageProps> = ({
  onNavigate,
  onSelectProject,
}) => {
  // Connection state
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [githubUser, setGithubUser] = useState<any>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(true);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState<boolean>(false);
  const [patInput, setPatInput] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Repositories state
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [isLoadingRepos, setIsLoadingRepos] = useState<boolean>(false);
  const [repoSearch, setRepoSearch] = useState<string>('');
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepo | null>(null);

  // Branch & Commit selection
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string>('main');
  const [commits, setCommits] = useState<GitHubCommit[]>([]);
  const [selectedCommit, setSelectedCommit] = useState<string>('');
  const [isLoadingBranches, setIsLoadingBranches] = useState<boolean>(false);
  const [isLoadingCommits, setIsLoadingCommits] = useState<boolean>(false);

  // Import state
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Imported Projects list
  const [importedProjects, setImportedProjects] = useState<ImportedProject[]>([]);
  const [isLoadingImported, setIsLoadingImported] = useState<boolean>(false);

  // Check GitHub connection status on mount
  useEffect(() => {
    checkConnectionStatus();
    loadImportedProjects();
  }, []);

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
          setImportedProjects(data.agents.map((ag: any) => ({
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
            analysisStatus: ag.analysisStatus || (ag.crux ? 'ANALYZED' : 'IDLE'),
            status: ag.status || 'READY',
          })));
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
    } catch (err) {
      console.warn('Disconnect error:', err);
    }
  };

  const handleSelectRepo = async (repo: GitHubRepo) => {
    setSelectedRepo(repo);
    setSelectedBranch(repo.defaultBranch || 'main');
    setSelectedCommit('');
    setImportSuccess(null);
    setImportError(null);

    // Fetch branches
    setIsLoadingBranches(true);
    try {
      const res = await apiFetch(`/api/github/repos/${repo.owner}/${repo.name}/branches`);
      if (res.ok) {
        const data = await res.json();
        const branchList = (data.branches || []).map((b: any) => b.name);
        setBranches(branchList);
        const defaultBranch = branchList.includes(repo.defaultBranch) ? repo.defaultBranch : (branchList[0] || 'main');
        setSelectedBranch(defaultBranch);
        fetchCommits(repo.owner, repo.name, defaultBranch);
      }
    } catch (err) {
      console.warn('Failed to load branches:', err);
    } finally {
      setIsLoadingBranches(false);
    }
  };

  const fetchCommits = async (owner: string, repo: string, branch: string) => {
    setIsLoadingCommits(true);
    try {
      const res = await apiFetch(`/api/github/repos/${owner}/${repo}/commits?branch=${encodeURIComponent(branch)}`);
      if (res.ok) {
        const data = await res.json();
        const commitList: GitHubCommit[] = data.commits || [];
        setCommits(commitList);
        if (commitList.length > 0) {
          setSelectedCommit(commitList[0].sha);
        }
      }
    } catch (err) {
      console.warn('Failed to load commits:', err);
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

  const handleImport = async () => {
    if (!selectedRepo) return;
    setIsImporting(true);
    setImportError(null);
    setImportSuccess(null);

    const chosenCommit = commits.find(c => c.sha === selectedCommit);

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
        throw new Error(data.error || 'Failed to import repository.');
      }

      setImportSuccess(`Imported ${selectedRepo.fullName} successfully!`);
      const projectId = data.project?._id || data.project?.id;
      if (projectId) {
        onSelectProject(projectId);
      }
      loadImportedProjects();

      // Trigger automatic repository crux analysis in background/nav
      setTimeout(() => {
        onNavigate('analysis');
      }, 900);
    } catch (err: any) {
      setImportError(err.message || 'Import failed.');
    } finally {
      setIsImporting(false);
    }
  };

  const filteredRepos = repos.filter(r =>
    r.name.toLowerCase().includes(repoSearch.toLowerCase()) ||
    r.fullName.toLowerCase().includes(repoSearch.toLowerCase()) ||
    (r.description && r.description.toLowerCase().includes(repoSearch.toLowerCase()))
  );

  return (
    <div className="space-y-6">
      {/* Top Banner / Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2 text-cyan-400 font-semibold text-xs tracking-wider uppercase">
            <GitFork className="h-4 w-4" />
            <span>GitHub Repository Integration</span>
          </div>
          <h1 className="text-2xl font-bold text-white mt-1">Connect & Import Repositories</h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Authorize your GitHub account to import AI agent repositories, select specific branches or commits, and inspect their architectural crux.
          </p>
        </div>

        {/* GitHub Connection Pill */}
        <div className="flex items-center gap-3">
          {isConnected && githubUser ? (
            <div className="flex items-center gap-3 bg-slate-900 border border-slate-800 px-3.5 py-2 rounded-lg">
              {githubUser.avatarUrl ? (
                <img src={githubUser.avatarUrl} alt="" className="w-6 h-6 rounded-full border border-slate-700" />
              ) : (
                <GithubIcon className="w-5 h-5 text-slate-400" />
              )}
              <div className="text-left">
                <div className="text-xs font-semibold text-slate-200">@{githubUser.username}</div>
                <div className="text-[10px] text-emerald-400 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                  Connected
                </div>
              </div>
              <button
                onClick={handleDisconnect}
                title="Disconnect GitHub"
                className="ml-2 p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-950/30 rounded transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => setIsConnectModalOpen(true)}
              className="flex items-center gap-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-md transition-all"
            >
              <GithubIcon className="h-4 w-4" />
              <span>Connect GitHub</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Grid: Repository Browser & Configuration Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Repository Browser (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <GithubIcon className="h-4 w-4 text-slate-400" />
              <span>Authorized Repositories</span>
              {repos.length > 0 && (
                <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded-full font-mono">
                  {repos.length}
                </span>
              )}
            </h2>

            {isConnected && (
              <button
                onClick={() => fetchRepositories(repoSearch)}
                className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1 transition-colors"
              >
                <RefreshCw className={`h-3 w-3 ${isLoadingRepos ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
          </div>

          {!isConnected ? (
            <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-xl bg-slate-800/80 text-cyan-400 flex items-center justify-center mx-auto border border-slate-700/50">
                <GithubIcon className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-semibold text-white">Connect Your GitHub Account</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Connect using official GitHub OAuth or a fine-grained Personal Access Token to browse and import your public or private repositories.
              </p>
              <button
                onClick={() => setIsConnectModalOpen(true)}
                className="inline-flex items-center gap-2 bg-cyan-600 hover:bg-cyan-500 text-white px-4 py-2 rounded-lg text-xs font-semibold transition-all mt-2"
              >
                <GithubIcon className="h-4 w-4" />
                <span>Connect GitHub</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Search Bar */}
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  placeholder="Search repositories by name or description..."
                  value={repoSearch}
                  onChange={(e) => setRepoSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-900/90 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors"
                />
              </div>

              {/* Repositories List */}
              {isLoadingRepos ? (
                <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                  <span>Loading repositories from GitHub...</span>
                </div>
              ) : filteredRepos.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-xs border border-dashed border-slate-800 rounded-xl">
                  No repositories found matching "{repoSearch}".
                </div>
              ) : (
                <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                  {filteredRepos.map((repo) => {
                    const isSelected = selectedRepo?.id === repo.id;
                    return (
                      <div
                        key={repo.id}
                        onClick={() => handleSelectRepo(repo)}
                        className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
                          isSelected
                            ? 'bg-cyan-950/20 border-cyan-500/50 shadow-sm shadow-cyan-950'
                            : 'bg-slate-900/50 border-slate-800/80 hover:bg-slate-850 hover:border-slate-700'
                        }`}
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-xs text-white truncate">{repo.fullName}</span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium flex items-center gap-1 ${
                              repo.isPrivate
                                ? 'bg-amber-950/40 text-amber-400 border-amber-800/40'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}>
                              {repo.isPrivate ? <Lock className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                              {repo.isPrivate ? 'Private' : 'Public'}
                            </span>
                          </div>

                          {repo.description && (
                            <p className="text-[11px] text-slate-400 line-clamp-1">{repo.description}</p>
                          )}

                          <div className="flex items-center gap-3 text-[10px] text-slate-500">
                            {repo.language && repo.language !== 'Unknown' && (
                              <span className="flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400"></span>
                                {repo.language}
                              </span>
                            )}
                            {repo.stars > 0 && (
                              <span className="flex items-center gap-0.5">
                                <Star className="h-2.5 w-2.5 text-amber-400 fill-amber-400" />
                                {repo.stars}
                              </span>
                            )}
                            <span>Default: {repo.defaultBranch}</span>
                          </div>
                        </div>

                        <div className="ml-3 flex-shrink-0">
                          <button
                            type="button"
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                              isSelected
                                ? 'bg-cyan-500 text-slate-950 font-semibold'
                                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            {isSelected ? 'Selected' : 'Select'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Configuration & Import Drawer (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Layers className="h-4 w-4 text-cyan-400" />
            <span>Import & Analysis Setup</span>
          </h2>

          <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-4">
            {!selectedRepo ? (
              <div className="text-center py-10 text-slate-500 text-xs space-y-2">
                <GitBranch className="h-6 w-6 mx-auto text-slate-600" />
                <p>Select a repository on the left to configure branches, commits, and start crux analysis.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Selected Repo Overview */}
                <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-lg space-y-1">
                  <div className="text-xs font-semibold text-white flex items-center justify-between">
                    <span>{selectedRepo.fullName}</span>
                    <a
                      href={selectedRepo.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-slate-500 hover:text-cyan-400"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <div className="text-[11px] text-slate-400 line-clamp-2">
                    {selectedRepo.description || 'No description provided.'}
                  </div>
                </div>

                {/* Branch Selection */}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <GitBranch className="h-3.5 w-3.5 text-cyan-400" />
                      Branch
                    </span>
                    {isLoadingBranches && <Loader2 className="h-3 w-3 animate-spin text-cyan-400" />}
                  </label>
                  <select
                    value={selectedBranch}
                    onChange={(e) => handleBranchChange(e.target.value)}
                    disabled={isLoadingBranches || branches.length === 0}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                  >
                    {branches.length > 0 ? (
                      branches.map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))
                    ) : (
                      <option value="main">main</option>
                    )}
                  </select>
                </div>

                {/* Commit Selection */}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <GitCommit className="h-3.5 w-3.5 text-cyan-400" />
                      Commit (Version to Analyze)
                    </span>
                    {isLoadingCommits && <Loader2 className="h-3 w-3 animate-spin text-cyan-400" />}
                  </label>
                  <select
                    value={selectedCommit}
                    onChange={(e) => setSelectedCommit(e.target.value)}
                    disabled={isLoadingCommits || commits.length === 0}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                  >
                    {commits.map(c => (
                      <option key={c.sha} value={c.sha}>
                        [{c.shortSha}] {c.message.substring(0, 35)} ({c.author})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Status Messages */}
                {importSuccess && (
                  <div className="p-3 bg-emerald-950/30 border border-emerald-800/40 rounded-lg text-emerald-400 text-xs flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                    <span>{importSuccess} Navigating to Crux Analysis...</span>
                  </div>
                )}

                {importError && (
                  <div className="p-3 bg-rose-950/30 border border-rose-800/40 rounded-lg text-rose-400 text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 flex-shrink-0" />
                    <span>{importError}</span>
                  </div>
                )}

                {/* Action Button */}
                <button
                  type="button"
                  onClick={handleImport}
                  disabled={isImporting}
                  className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-semibold text-xs py-2.5 rounded-lg shadow-lg shadow-cyan-950/40 transition-all disabled:opacity-50"
                >
                  {isImporting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Importing & Setting Up Analysis...</span>
                    </>
                  ) : (
                    <>
                      <span>Import & Analyze Crux</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Imported Repositories in this Workspace */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-semibold text-slate-300 flex items-center justify-between">
              <span>Imported Projects in Workspace</span>
              <span className="text-[10px] text-slate-500 font-mono">{importedProjects.length}</span>
            </h3>

            {isLoadingImported ? (
              <div className="text-center py-4 text-slate-500 text-xs">Loading imported projects...</div>
            ) : importedProjects.length === 0 ? (
              <div className="p-4 bg-slate-900/30 border border-slate-800/60 rounded-xl text-center text-slate-500 text-xs">
                No projects imported yet. Select a repository above to import it.
              </div>
            ) : (
              <div className="space-y-2 max-h-[300px] overflow-y-auto">
                {importedProjects.map(proj => (
                  <div
                    key={proj.id}
                    className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg flex items-center justify-between hover:border-slate-700 transition-colors"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="text-xs font-semibold text-white truncate">{proj.name}</div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-2">
                        <span>{proj.branch}</span>
                        {proj.commitHash && <span className="font-mono text-slate-500">({proj.commitHash.slice(0, 7)})</span>}
                        <span className={`px-1.5 py-0.2 rounded text-[9px] ${
                          proj.analysisStatus === 'ANALYZED'
                            ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/40'
                            : proj.analysisStatus === 'ANALYZING'
                            ? 'bg-cyan-950 text-cyan-400 border border-cyan-800/40'
                            : 'bg-slate-800 text-slate-400'
                        }`}>
                          {proj.analysisStatus}
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        onSelectProject(proj.id);
                        onNavigate('analysis');
                      }}
                      className="ml-2 text-xs text-cyan-400 hover:text-cyan-300 font-medium px-2 py-1 rounded hover:bg-cyan-950/40 transition-colors"
                    >
                      Crux →
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Connect GitHub Modal (PAT & OAuth) */}
      {isConnectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-[#0e131f] border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-white font-semibold text-sm">
                <GithubIcon className="h-5 w-5 text-cyan-400" />
                <span>Connect GitHub Account</span>
              </div>
              <button
                onClick={() => setIsConnectModalOpen(false)}
                className="text-slate-400 hover:text-white text-xs"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Authenticate with your GitHub account using a Personal Access Token. This enables full access to authorized public and private repositories without exposing secrets in the browser.
            </p>

            <form onSubmit={handleConnectWithToken} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  GitHub Personal Access Token (classic or fine-grained) *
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
                  Required scopes: <code className="text-cyan-400 font-mono">repo</code> (for private/public repos) and <code className="text-cyan-400 font-mono">read:user</code>.
                </p>
              </div>

              {connectError && (
                <div className="p-2.5 bg-rose-950/40 border border-rose-800/40 rounded-lg text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 flex-shrink-0" />
                  <span>{connectError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsConnectModalOpen(false)}
                  className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isConnecting}
                  className="flex items-center gap-2 bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs px-4 py-2 rounded-lg transition-all disabled:opacity-50"
                >
                  {isConnecting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Verifying with GitHub...</span>
                    </>
                  ) : (
                    <span>Authenticate & Connect</span>
                  )}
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
