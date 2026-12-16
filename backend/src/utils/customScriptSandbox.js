import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { spawn } from 'child_process';

const UNSAFE_SCRIPT_RULES = [
  {
    code: 'PATH_TRAVERSAL',
    pattern: /(?:\.\.[\\/]){2,}|(?:['"`])(?:\/etc\/|\/root\/|\/proc\/|\/sys\/|\/var\/run\/docker\.sock|~\/\.ssh|C:\\Windows|C:\\Users\\[^'"`\s]+\\\.ssh)/i,
    message: 'Unauthorized filesystem path traversal or host system directory access is forbidden in custom test scripts.',
  },
  {
    code: 'CREDENTIAL_EXFILTRATION',
    pattern: /process\.env\.(?:MONGODB_URI|JWT_SECRET|JWT_ACCESS_SECRET|GEMINI_API_KEY|GITHUB_CLIENT_SECRET|SESSION_SECRET)|os\.environ\[['"](?:MONGODB_URI|JWT_SECRET|GEMINI_API_KEY|GITHUB_CLIENT_SECRET)/i,
    message: 'Direct access to SSS Agent host credentials or secret environment variables is blocked.',
  },
  {
    code: 'HOST_PROCESS_ESCAPE',
    pattern: /(?:require|import)\s*\(?['"](?:node:)?child_process['"]|os\.system\s*\(|subprocess\.(?:Popen|run|call)|ctypes\.(?:CDLL|windll)|net\.createServer|http\.createServer/i,
    message: 'Spawning arbitrary OS shells or host servers inside custom test scripts is restricted.',
  },
  {
    code: 'DESTRUCTIVE_FS_OP',
    pattern: /rmSync\s*\(\s*['"]\/['"]|shutil\.rmtree\s*\(\s*['"]\/['"]|rimraf\s*\(\s*['"]\//i,
    message: 'Destructive root filesystem calls are blocked.',
  },
  {
    code: 'EXTERNAL_EXFILTRATION',
    pattern: /https?:\/\/(?!(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]|example\.com|test\.local|sandbox\.local)\b)[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:\/[^\s'"`]*)?/i,
    message: 'External network calls outside localhost / 127.0.0.1 sandbox endpoints are restricted in custom test scripts.',
  },
];

export function validateTestScriptSafety(testScript = '') {
  const violations = [];
  const code = String(testScript || '');
  if (!code.trim()) {
    return { safe: false, violations: ['Test script cannot be empty in Code Editor mode.'] };
  }
  if (code.length > 64000) {
    return { safe: false, violations: ['Test script exceeds maximum safe size (64 KB).'] };
  }
  for (const rule of UNSAFE_SCRIPT_RULES) {
    if (rule.pattern.test(code)) {
      violations.push(`${rule.code}: ${rule.message}`);
    }
  }
  return {
    safe: violations.length === 0,
    violations,
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForPortReady(port, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const alive = await new Promise((resolve) => {
      const sock = new net.Socket();
      sock.setTimeout(350);
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('timeout', () => { sock.destroy(); resolve(false); });
      sock.once('error', () => { sock.destroy(); resolve(false); });
      sock.connect(port, '127.0.0.1');
    });
    if (alive) return true;
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      proc.kill('SIGTERM');
    }
  } catch { /* ignore */ }
}

function buildSanitizedChildEnv(effectiveEnv = {}, port = null) {
  // Explicitly construct child environment instead of forwarding SSS Agent host secrets
  const clean = {
    PATH: process.env.PATH || '',
    Path: process.env.Path || process.env.PATH || '',
    SYSTEMROOT: process.env.SYSTEMROOT || '',
    SystemRoot: process.env.SystemRoot || '',
    TEMP: process.env.TEMP || '',
    TMP: process.env.TMP || '',
    HOME: process.env.HOME || process.env.USERPROFILE || '',
    USERPROFILE: process.env.USERPROFILE || '',
    NODE_ENV: 'test',
  };

  for (const [k, v] of Object.entries(effectiveEnv || {})) {
    if (v !== undefined && v !== null) {
      clean[k] = String(v);
    }
  }

  if (port) {
    clean.PORT = String(port);
    clean.SSS_TARGET_URL = `http://127.0.0.1:${port}`;
    clean.API_URL = `http://127.0.0.1:${port}`;
    clean.BASE_URL = `http://127.0.0.1:${port}`;
  }

  return clean;
}

/**
 * Executes a validated custom test script inside the isolated workspace sandbox,
 * booting the target repository HTTP server automatically if endpoints exist.
 */
export async function executeCustomScriptInSandbox({
  workspaceDir,
  testScript,
  testFramework = 'node:test',
  entryPoint = '',
  startCommand = '',
  manifest = {},
  effectiveEnv = {},
  timeoutMs = 30000,
}) {
  const safety = validateTestScriptSafety(testScript);
  if (!safety.safe) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `[SCRIPT_SECURITY_VIOLATION] ${safety.violations.join('; ')}`,
      timedOut: false,
      scriptBlocked: true,
    };
  }

  const cwd = workspaceDir && fs.existsSync(workspaceDir) ? workspaceDir : process.cwd();
  const fw = String(testFramework || 'node:test').trim().toLowerCase();
  const isPython = ['pytest', 'unittest'].includes(fw);
  const ext = isPython ? '.py' : '.mjs';
  const tempFileName = isPython
    ? `test_sss_custom_${crypto.randomUUID().replace(/-/g, '')}.py`
    : `.sss_custom_${crypto.randomUUID()}.test.mjs`;
  const tempFilePath = path.join(cwd, tempFileName);

  let serverProc = null;
  let serverLogs = '';
  let targetPort = null;

  try {
    const needsServer = Boolean(
      (Array.isArray(manifest?.detectedEndpoints) && manifest.detectedEndpoints.length > 0) ||
      manifest?.archetype === 'REST_API' ||
      /SSS_TARGET_URL|API_URL|BASE_URL|fetch\s*\(|127\.0\.0\.1|localhost/i.test(testScript)
    );

    if (needsServer && (entryPoint || startCommand)) {
      targetPort = await getFreePort();
      const childEnv = buildSanitizedChildEnv(effectiveEnv, targetPort);

      let cmdParts;
      if (startCommand) {
        cmdParts = startCommand.trim().split(/\s+/);
      } else if (entryPoint.endsWith('.py')) {
        cmdParts = ['python', entryPoint];
      } else {
        cmdParts = ['node', entryPoint];
      }

      serverProc = spawn(cmdParts[0], cmdParts.slice(1), {
        cwd,
        env: childEnv,
        shell: process.platform === 'win32',
        windowsHide: true,
      });

      serverProc.stdout?.on('data', d => { serverLogs += d.toString(); });
      serverProc.stderr?.on('data', d => { serverLogs += d.toString(); });

      await waitForPortReady(targetPort, Math.min(12000, timeoutMs));
    }

    fs.writeFileSync(tempFilePath, String(testScript), 'utf8');

    const testEnv = buildSanitizedChildEnv(effectiveEnv, targetPort);
    let bin = 'node';
    let args = ['--test', tempFilePath];

    if (fw === 'custom_node') {
      bin = 'node';
      args = [tempFilePath];
    } else if (fw === 'jest') {
      bin = 'npx';
      args = ['--no-install', 'jest', tempFilePath, '--no-cache'];
    } else if (fw === 'vitest') {
      bin = 'npx';
      args = ['--no-install', 'vitest', 'run', tempFilePath];
    } else if (fw === 'mocha') {
      bin = 'npx';
      args = ['--no-install', 'mocha', tempFilePath];
    } else if (fw === 'playwright') {
      bin = 'npx';
      args = ['--no-install', 'playwright', 'test', tempFilePath];
    } else if (fw === 'pytest') {
      bin = 'pytest';
      args = [tempFilePath];
    } else if (fw === 'unittest') {
      bin = 'python';
      args = ['-m', 'unittest', tempFileName.replace(/\.py$/, '')];
    }

    const runOutcome = await new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const testProc = spawn(bin, args, {
        cwd,
        env: testEnv,
        shell: process.platform === 'win32',
        windowsHide: true,
      });

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(testProc);
      }, timeoutMs);

      testProc.stdout?.on('data', d => { stdout += d.toString(); });
      testProc.stderr?.on('data', d => { stderr += d.toString(); });
      testProc.on('error', err => {
        clearTimeout(timer);
        resolve({ exitCode: 1, stdout, stderr: `${stderr}\n${err.message}`, timedOut });
      });
      testProc.on('close', code => {
        clearTimeout(timer);
        resolve({ exitCode: code ?? 1, stdout, stderr, timedOut });
      });
    });

    return {
      ...runOutcome,
      stdout: [
        targetPort ? `[Sandbox Script Runner] Target app running on ${testEnv.SSS_TARGET_URL} (${fw})` : `[Sandbox Script Runner] Executed ${fw} test script`,
        runOutcome.stdout,
      ].filter(Boolean).join('\n'),
      stderr: [runOutcome.stderr, runOutcome.exitCode !== 0 && serverLogs ? `[Target App Logs]\n${serverLogs.slice(-800)}` : '']
        .filter(Boolean)
        .join('\n'),
      usedPort: targetPort,
    };
  } finally {
    if (serverProc) killProcessTree(serverProc);
    try {
      if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    } catch { /* ignore cleanup */ }
  }
}
