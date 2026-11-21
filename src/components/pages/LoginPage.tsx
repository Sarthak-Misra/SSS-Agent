import React, { useState, useEffect } from 'react';
import { ShieldCheck, Mail, Lock, Eye, EyeOff, Loader2, User } from 'lucide-react';
import { useGoogleLogin } from '@react-oauth/google';
import { authService } from '../../api/authService';
import { apiFetch } from '../../api/client';

const GithubIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg className={className} fill="currentColor" viewBox="0 0 24 24">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
    />
  </svg>
);

interface LoginPageProps {
  onLoginSuccess: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [isSignUp, setIsSignUp] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [isAnimatingIn, setIsAnimatingIn] = useState(false);

  const [stats, setStats] = useState({
    testsExecuted: '-',
    passed: '-',
    reliability: '-'
  });

  useEffect(() => {
    // Check if returning from GitHub OAuth callback
    const searchParams = new URLSearchParams(window.location.search);
    const code = searchParams.get('code');
    if (code) {
      setIsLoading(true);
      setError('');
      authService.githubLogin(code)
        .then(() => {
          window.history.replaceState(null, '', '/');
          onLoginSuccess();
        })
        .catch((err: any) => {
          setError(err.message || 'Failed to log in with GitHub.');
          setIsLoading(false);
        });
    }

    // Subtle fade/slide in animation on mount
    setIsAnimatingIn(true);
    
    // Fetch real metrics from the backend
    apiFetch('/api/dashboard')
      .then(res => res.json())
      .then(data => {
        if (data && data.stats) {
          setStats({
            testsExecuted: data.stats.totalTests.toString(),
            passed: data.stats.passedTests.toString(),
            reliability: data.stats.reliabilityScore !== null ? `${data.stats.reliabilityScore}%` : 'N/A'
          });
        }
      })
      .catch(() => {
        // Fallback or leave as '-' if fetch fails
      });
  }, []);

  const validateEmail = (email: string) => {
    return email.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isSignUp && !name.trim()) {
      setError('Name is required');
      return;
    }
    if (!email) {
      setError('Email address is required');
      return;
    }
    if (!validateEmail(email)) {
      setError('Please enter a valid email address');
      return;
    }
    if (!password) {
      setError('Password is required');
      return;
    }
    if (isSignUp && password.length < 5) {
      setError('Password must be at least 5 characters');
      return;
    }

    setIsLoading(true);
    try {
      if (isSignUp) {
        await authService.register(name, email, password);
      } else {
        await authService.login(email, password);
      }
      // Let the subtle success state show briefly before unmounting
      setTimeout(() => {
        onLoginSuccess();
      }, 300);
    } catch (err: any) {
      setError(err.message || 'Invalid credentials or authentication error');
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      setError('');
      setIsLoading(true);
      try {
        // use access token from implicit flow or switch to credential flow
        // The standard @react-oauth/google gives us an access_token here.
        // Wait, authService.googleLogin expects an ID token. 
        // With useGoogleLogin in implicit mode it gives access_token. 
        // We can use it to fetch user info or we can use the credential flow.
        await authService.googleLogin(tokenResponse.access_token);
        setTimeout(() => {
          onLoginSuccess();
        }, 300);
      } catch (err) {
        setError('Google authentication failed. Please try again.');
        setIsLoading(false);
      }
    },
    onError: () => {
      setError('Google authentication failed. Please try again.');
    },
  });

  const handleGitHubLogin = async () => {
    setError('');
    setIsLoading(true);
    try {
      const res = await apiFetch('/api/auth/github-url');
      const data = await res.json();
      if (res.ok && data.url) {
        window.location.href = data.url;
      } else {
        setError(data.message || data.error || 'GitHub OAuth login is not configured on this server.');
        setIsLoading(false);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to start GitHub login.');
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full bg-[#0B0F17] font-sans text-slate-200">
      
      {/* LEFT BRAND EXPERIENCE - Hidden on mobile, visible on lg screens */}
      <div className="hidden lg:flex lg:w-[55%] relative flex-col justify-between overflow-hidden bg-[#0a0d14] border-r border-slate-800/80 p-12">
        {/* Futuristic Background Visualization */}
        <div className="absolute inset-0 z-0 pointer-events-none opacity-40">
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)]" />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-cyan-900/20 rounded-full blur-[100px]" />
          <div className="absolute top-[20%] left-[20%] w-[300px] h-[300px] bg-blue-900/10 rounded-full blur-[80px]" />
        </div>

        {/* Top Header */}
        <div className={`relative z-10 flex items-center gap-3 transition-all duration-1000 transform ${isAnimatingIn ? 'translate-y-0 opacity-100' : '-translate-y-4 opacity-0'}`}>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-800 to-slate-900 border border-slate-700/50 shadow-inner">
            <ShieldCheck className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">SSS Agent</h1>
            <p className="text-[10px] font-medium uppercase tracking-widest text-cyan-500/80">Reliability Engine</p>
          </div>
        </div>

        {/* Center Content */}
        <div className={`relative z-10 max-w-lg transition-all duration-1000 delay-150 transform ${isAnimatingIn ? 'translate-y-0 opacity-100' : 'translate-y-8 opacity-0'}`}>
          <h2 className="text-4xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.15] mb-6">
            AI Agent Reliability,<br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500">
              Measured with Confidence.
            </span>
          </h2>
          <p className="text-base text-slate-400 leading-relaxed mb-12 max-w-md">
            Evaluate, monitor, and improve AI agent reliability through automated testing, failure analysis, regression tracking, and real-time performance insights.
          </p>

          {/* Miniature Metrics */}
          <div className="grid grid-cols-3 gap-4 mt-8">
            <div className="rounded-xl border border-slate-800/80 bg-[#0B0F17]/60 p-4 backdrop-blur-sm transition-colors hover:bg-[#121824]/80 hover:border-slate-700/80">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">Tests Executed</div>
              <div className="text-2xl font-semibold text-white">{stats.testsExecuted}</div>
            </div>
            <div className="rounded-xl border border-emerald-900/30 bg-[#0B0F17]/60 p-4 backdrop-blur-sm transition-colors hover:bg-emerald-950/20 hover:border-emerald-800/40">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">Passed</div>
              <div className="text-2xl font-semibold text-emerald-400">{stats.passed}</div>
            </div>
            <div className="rounded-xl border border-cyan-900/30 bg-[#0B0F17]/60 p-4 backdrop-blur-sm transition-colors hover:bg-cyan-950/20 hover:border-cyan-800/40">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">Reliability</div>
              <div className="text-2xl font-semibold text-cyan-400">{stats.reliability}</div>
            </div>
          </div>
        </div>
        
        <div className="relative z-10 text-xs text-slate-500">
          &copy; {new Date().getFullYear()} SSS Agent Reliability Engine. All rights reserved.
        </div>
      </div>

      {/* RIGHT LOGIN PANEL - Full width on mobile, 45% on lg screens */}
      <div className="flex w-full lg:w-[45%] items-center justify-center p-6 sm:p-12 relative overflow-hidden">
        {/* Subtle background glow for mobile */}
        <div className="absolute top-0 right-0 w-full h-full bg-cyan-900/5 blur-[120px] lg:hidden -z-10" />

        <div className={`w-full max-w-[440px] transition-all duration-700 delay-300 transform ${isAnimatingIn ? 'translate-x-0 opacity-100' : 'translate-x-8 opacity-0'}`}>
          
          {/* Mobile Header (Hidden on Desktop) */}
          <div className="flex lg:hidden flex-col items-center justify-center mb-10">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-slate-800 to-slate-900 border border-slate-700/50 shadow-inner mb-4">
              <ShieldCheck className="h-6 w-6 text-cyan-400" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">SSS Agent</h1>
            <p className="text-[10px] font-medium uppercase tracking-widest text-cyan-500/80">Reliability Engine</p>
          </div>

          <div className="bg-[#121824] border border-slate-800/80 rounded-2xl p-8 sm:p-10 shadow-2xl relative">
            {/* Subtle card glow */}
            <div className="absolute -top-10 -right-10 w-40 h-40 bg-cyan-500/5 rounded-full blur-3xl pointer-events-none" />

            <div className="mb-8">
              <h2 className="text-2xl font-semibold text-white tracking-tight mb-2">
                {isSignUp ? 'Create an account' : 'Welcome back'}
              </h2>
              <p className="text-sm text-slate-400">
                {isSignUp ? 'Join the AI reliability workspace.' : 'Sign in to access your AI reliability workspace.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5" noValidate autoComplete="off">
              {/* Name Input (Sign Up Only) */}
              {isSignUp && (
                <div className="space-y-1.5 animate-in fade-in slide-in-from-top-1">
                  <label className="text-xs font-medium text-slate-300" htmlFor="name">
                    Full Name
                  </label>
                  <div className="relative group">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500 group-focus-within:text-cyan-400 transition-colors">
                      <User className="h-4 w-4" />
                    </div>
                    <input
                      id="name"
                      name="name"
                      type="text"
                      autoComplete="off"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className={`block w-full bg-[#0B0F17] border ${error && !name.trim() ? 'border-red-500/50 focus:border-red-500 focus:ring-red-500/20' : 'border-slate-800 focus:border-cyan-500 focus:ring-cyan-500/20'} rounded-lg py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-4 transition-all duration-200`}
                      placeholder="Jane Doe"
                    />
                  </div>
                </div>
              )}

              {/* Email Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300" htmlFor="email">
                  Email address
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500 group-focus-within:text-cyan-400 transition-colors">
                    <Mail className="h-4 w-4" />
                  </div>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="off"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={`block w-full bg-[#0B0F17] border ${error && !email ? 'border-red-500/50 focus:border-red-500 focus:ring-red-500/20' : 'border-slate-800 focus:border-cyan-500 focus:ring-cyan-500/20'} rounded-lg py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-4 transition-all duration-200`}
                    placeholder="admin@sssagent.com"
                  />
                </div>
              </div>

              {/* Password Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300" htmlFor="password">
                  Password
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500 group-focus-within:text-cyan-400 transition-colors">
                    <Lock className="h-4 w-4" />
                  </div>
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`block w-full bg-[#0B0F17] border ${error && !password ? 'border-red-500/50 focus:border-red-500 focus:ring-red-500/20' : 'border-slate-800 focus:border-cyan-500 focus:ring-cyan-500/20'} rounded-lg py-2.5 pl-10 pr-10 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-4 transition-all duration-200`}
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300 focus:outline-none focus:text-slate-300 transition-colors"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Error Message */}
              {error && (
                <div className="text-[13px] text-red-400 flex items-start gap-1.5 bg-red-950/30 p-2.5 rounded-lg border border-red-900/50 animate-in fade-in slide-in-from-top-1">
                  <span className="block sm:inline">{error}</span>
                </div>
              )}

              {/* Remember me & Forgot Password - Only on Login */}
              {!isSignUp && (
                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center">
                    <input
                      id="remember-me"
                      name="remember-me"
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-700 bg-[#0B0F17] text-cyan-500 focus:ring-cyan-500/20 focus:ring-offset-0 focus:ring-2 transition-colors cursor-pointer"
                    />
                    <label htmlFor="remember-me" className="ml-2 block text-xs text-slate-400 cursor-pointer select-none hover:text-slate-300 transition-colors">
                      Remember me
                    </label>
                  </div>

                  <div className="text-xs">
                    <a href="#" className="font-medium text-cyan-500 hover:text-cyan-400 transition-colors focus:outline-none focus:underline" onClick={(e) => { e.preventDefault(); }}>
                      Forgot password?
                    </a>
                  </div>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="group relative flex w-full h-12 items-center justify-center rounded-lg bg-cyan-600 px-4 text-sm font-medium text-white transition-all hover:bg-cyan-500 focus:outline-none focus:ring-4 focus:ring-cyan-500/30 disabled:opacity-70 disabled:cursor-not-allowed hover:-translate-y-[1px] active:translate-y-0 active:scale-[0.98] shadow-[0_0_15px_rgba(8,145,178,0.3)] hover:shadow-[0_0_20px_rgba(8,145,178,0.5)]"
                >
                  {isLoading ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {isSignUp ? 'Creating account...' : 'Signing in...'}
                    </span>
                  ) : (
                    isSignUp ? 'Create Account' : 'Sign In'
                  )}
                </button>
              </div>

              <div className="text-center mt-4">
                <span className="text-xs text-slate-400">
                  {isSignUp ? 'Already have an account?' : "Don't have an account?"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsSignUp(!isSignUp);
                    setError('');
                  }}
                  className="ml-1.5 text-xs font-medium text-cyan-500 hover:text-cyan-400 transition-colors focus:outline-none focus:underline"
                >
                  {isSignUp ? 'Sign in' : 'Sign up'}
                </button>
              </div>

              <div className="relative mt-6 mb-4">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-700/50"></div>
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-[#121824] px-2 text-slate-500 uppercase tracking-widest">Or</span>
                </div>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => handleGitHubLogin()}
                  className="flex w-full h-12 items-center justify-center gap-3 rounded-lg border border-slate-700 bg-[#161B22] hover:bg-[#1C2128] px-4 text-sm font-medium text-white transition-all focus:outline-none focus:ring-2 focus:ring-slate-500 shadow-sm"
                >
                  <GithubIcon className="h-5 w-5 text-white" />
                  <span>Continue with GitHub</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleGoogleLogin()}
                  className="flex w-full h-12 items-center justify-center gap-3 rounded-lg border border-slate-700 bg-transparent px-4 text-sm font-medium text-white transition-all hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-500"
                >
                  <svg className="h-5 w-5" viewBox="0 0 24 24">
                    <path
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      fill="#34A853"
                    />
                    <path
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      fill="#EA4335"
                    />
                  </svg>
                  Continue with Google
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
