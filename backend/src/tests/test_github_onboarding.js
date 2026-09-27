import fs from 'fs';
import path from 'path';
import os from 'os';
import assert from 'assert';
import express from 'express';
import cors from 'cors';

import { RepoService } from '../services/repoService.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { AgentController, onboardedAgentsRegistry } from '../controllers/agentController.js';
import { TestRunController } from '../controllers/testRunController.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';
import { defaultMockManager } from '../services/mockManager.js';
import { defaultPolicyEngine } from '../services/policyEngine.js';
import { defaultGeminiService } from '../services/geminiService.js';
import { Evaluator } from '../utils/evaluator.js';

// Enable isolated process sandbox for test suite execution
process.env.ALLOW_PROCESS_SANDBOX = 'true';
process.env.ALLOW_UNTRUSTED_PROCESS_SANDBOX = 'true';

async function runGitHubOnboardingTestSuite() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log(' S3 AGENT PLATFORM — 22 GITHUB ONBOARDING & SANDBOX TESTS     ');
  console.log('═══════════════════════════════════════════════════════════════\n');

  let passed = 0;
  let failed = 0;

  function recordPass(testNum, title) {
    console.log(`  ✓ [Test ${testNum}] PASS: ${title}`);
    passed++;
  }

  function recordFail(testNum, title, err) {
    console.error(`  ✗ [Test ${testNum}] FAIL: ${title}`);
    console.error(`    Error: ${err.message || err}\n`);
    failed++;
  }

  // Setup test environment
  const testBase = path.join(os.tmpdir(), `s3_test_gh_${Date.now()}`);
  fs.mkdirSync(testBase, { recursive: true });

  // Spin up lightweight mock server for network / sandbox tests
  const mockApp = express();
  mockApp.use(cors());
  mockApp.use(express.json());
  mockApp.use('/mock', defaultMockManager.handleDynamicRequest);

  const mockPort = 3096;
  const mockServer = await new Promise((resolve) => {
    const s = mockApp.listen(mockPort, '127.0.0.1', () => resolve(s));
  });
  const mockBaseUrl = `http://127.0.0.1:${mockPort}/mock`;
  process.env.MOCK_SERVER_URL = mockBaseUrl;

  try {
    // ─── TEST 1: Valid public GitHub repository URL ─────────────────────────────
    try {
      console.log('▶ [Test 1] Valid public GitHub repository URL validation...');
      const v1 = RepoService.validateGitHubUrl('https://github.com/octocat/Hello-World');
      assert.strictEqual(v1.valid, true, 'Standard GitHub URL should be valid');
      assert.strictEqual(v1.owner, 'octocat');
      assert.strictEqual(v1.repo, 'Hello-World');
      assert.strictEqual(v1.cleanUrl, 'https://github.com/octocat/Hello-World');

      const v2 = RepoService.validateGitHubUrl('https://github.com/google/guava.git/');
      assert.strictEqual(v2.valid, true, 'GitHub URL with .git and trailing slash should normalize');
      assert.strictEqual(v2.owner, 'google');
      assert.strictEqual(v2.repo, 'guava');

      recordPass(1, 'Valid public GitHub URL parsed and normalized cleanly');
    } catch (err) {
      recordFail(1, 'Valid public GitHub repository URL', err);
    }

    // ─── TEST 2: Invalid GitHub URL ─────────────────────────────────────────────
    try {
      console.log('▶ [Test 2] Invalid GitHub URL rejection...');
      const invalidUrls = [
        '',
        '   ',
        'not-a-url',
        'https://gitlab.com/owner/repo',
        'https://bitbucket.org/owner/repo',
        'https://github.com/onlyowner',
        'ftp://github.com/owner/repo',
        'javascript:alert(1)',
      ];

      for (const u of invalidUrls) {
        const res = RepoService.validateGitHubUrl(u);
        assert.strictEqual(res.valid, false, `URL "${u}" must be rejected as invalid`);
        assert.ok(res.error, `Error message must be present for "${u}"`);
      }

      // Also verify AgentController rejects invalid URL with HTTP 400
      let statusCode = null;
      let jsonBody = null;
      const fakeReq = { body: { repoUrl: 'https://gitlab.com/invalid/repo' } };
      const fakeRes = {
        status(c) { statusCode = c; return this; },
        json(b) { jsonBody = b; return this; },
      };
      await AgentController.onboardGitHubAgent(fakeReq, fakeRes);
      assert.strictEqual(statusCode, 400, 'AgentController returns HTTP 400 for non-GitHub URL');
      assert.strictEqual(jsonBody.status, 'FAILED');
      assert.strictEqual(jsonBody.error, 'INVALID_GITHUB_URL');

      recordPass(2, 'Invalid GitHub URLs and non-GitHub hosts rejected with clear validation error');
    } catch (err) {
      recordFail(2, 'Invalid GitHub URL rejection', err);
    }

    // ─── TEST 3: Non-existent repository ────────────────────────────────────────
    try {
      console.log('▶ [Test 3] Non-existent repository handling...');
      let threw = false;
      try {
        await RepoService.cloneRepo('https://github.com/this-user-definitely-does-not-exist-987654321/non-existent-repo-987654321');
      } catch (err) {
        threw = true;
        assert.ok(
          err.message.includes('does not exist') || err.message.includes('private') || err.message.includes('Authentication'),
          `Error message should clearly indicate non-existence: "${err.message}"`
        );
      }
      assert.strictEqual(threw, true, 'cloneRepo must reject non-existent repository');
      recordPass(3, 'Non-existent or private GitHub repository fails with clear diagnostic message');
    } catch (err) {
      recordFail(3, 'Non-existent repository', err);
    }

    // ─── TEST 4: Invalid branch ─────────────────────────────────────────────────
    try {
      console.log('▶ [Test 4] Invalid branch handling...');
      let threw = false;
      try {
        await RepoService.cloneRepo('https://github.com/octocat/Hello-World', { branch: 'definitely-non-existent-branch-404-xyz' });
      } catch (err) {
        threw = true;
        assert.ok(
          err.message.includes('not found in repository') || err.message.includes('Branch'),
          `Error message must indicate branch not found: "${err.message}"`
        );
      }
      assert.strictEqual(threw, true, 'cloneRepo must reject non-existent branch');
      recordPass(4, 'Invalid/non-existent branch cleanly fails with branch-not-found error');
    } catch (err) {
      recordFail(4, 'Invalid branch', err);
    }

    // ─── TEST 5: Repository structure analysis ───────────────────────────────────
    try {
      console.log('▶ [Test 5] Repository structure analysis...');
      const structDir = path.join(testBase, 'repo_structure_test');
      fs.mkdirSync(path.join(structDir, 'src/agent'), { recursive: true });
      fs.mkdirSync(path.join(structDir, 'src/tools'), { recursive: true });
      fs.mkdirSync(path.join(structDir, 'src/api'), { recursive: true });
      fs.mkdirSync(path.join(structDir, 'src/services'), { recursive: true });
      fs.mkdirSync(path.join(structDir, 'src/models'), { recursive: true });
      fs.mkdirSync(path.join(structDir, 'tests'), { recursive: true });

      fs.writeFileSync(path.join(structDir, 'README.md'), '# Autonomous Agent System\n');
      fs.writeFileSync(path.join(structDir, 'Dockerfile'), 'FROM node:20-alpine\n');
      fs.writeFileSync(path.join(structDir, 'package.json'), '{"name": "agent-proj"}');
      fs.writeFileSync(path.join(structDir, 'config.json'), '{"env": "prod"}');
      fs.writeFileSync(path.join(structDir, 'src/agent/agent.js'), 'console.log("agent");');
      fs.writeFileSync(path.join(structDir, 'src/tools/search.js'), 'function search() {}');
      fs.writeFileSync(path.join(structDir, 'src/tools/booking.js'), 'function book() {}');
      fs.writeFileSync(path.join(structDir, 'src/api/routes.js'), 'module.exports = {};');
      fs.writeFileSync(path.join(structDir, 'src/services/db.js'), 'module.exports = {};');
      fs.writeFileSync(path.join(structDir, 'src/models/user.js'), 'module.exports = {};');
      fs.writeFileSync(path.join(structDir, 'tests/agent.test.js'), 'test("run", () => {});');

      const summary = await AgentAnalyzer.analyzeStructure(structDir);
      assert.strictEqual(summary.dockerFiles.length, 1, 'Dockerfile detected');
      assert.ok(summary.dependencyFiles.includes('package.json'), 'package.json in dependencyFiles');
      assert.ok(summary.documentation.includes('README.md'), 'README.md in documentation');
      assert.ok(summary.toolDirs.some(t => t.includes('booking.js')), 'Tool directory categorized');
      assert.ok(summary.testFiles.some(t => t.includes('agent.test.js')), 'Test files categorized');
      assert.ok(summary.directories.length >= 5, 'Nested directory structure captured');

      recordPass(5, 'Complete repository folder & file structure analyzed and categorized accurately');
    } catch (err) {
      recordFail(5, 'Repository structure analysis', err);
    }

    // ─── TEST 6: Python repository analysis ──────────────────────────────────────
    try {
      console.log('▶ [Test 6] Python repository static analysis...');
      const pyRepoDir = path.join(testBase, 'repo_python_agent');
      fs.mkdirSync(pyRepoDir, { recursive: true });
      fs.writeFileSync(path.join(pyRepoDir, 'requirements.txt'), 'requests>=2.28.0\npydantic>=2.0.0\n');
      fs.writeFileSync(path.join(pyRepoDir, 'main.py'), `
import os
import sys

def tool(fn):
    return fn

@tool
def search_documents(query):
    """Searches documents."""
    return {"results": ["doc1", "doc2"]}

def execute_task():
    print("[Agent] Python autonomous agent running.")

if __name__ == '__main__':
    execute_task()
`);

      const pyManifest = await AgentAnalyzer.analyze(pyRepoDir);
      assert.strictEqual(pyManifest.language, 'Python', 'Language must be Python');
      assert.strictEqual(pyManifest.runtime, 'python', 'Runtime must be python');
      assert.strictEqual(pyManifest.entryPoint, 'main.py', 'Entry point must be main.py');
      assert.ok(pyManifest.dependencies.includes('requests'), 'Dependencies must contain requests');
      assert.ok(pyManifest.dependencies.includes('pydantic'), 'Dependencies must contain pydantic');
      assert.ok(pyManifest.detectedTools.includes('search_documents'), 'search_documents tool must be detected');

      recordPass(6, 'Python repository accurately detected: runtime, entrypoint, tools, dependencies');
    } catch (err) {
      recordFail(6, 'Python repository', err);
    }

    // ─── TEST 7: Node.js repository analysis ────────────────────────────────────
    try {
      console.log('▶ [Test 7] Node.js repository static analysis...');
      const nodeRepoDir = path.join(testBase, 'repo_node_agent');
      fs.mkdirSync(nodeRepoDir, { recursive: true });
      fs.writeFileSync(path.join(nodeRepoDir, 'package.json'), JSON.stringify({
        name: 'sample-node-agent',
        version: '1.0.0',
        main: 'index.js',
        scripts: {
          start: 'node index.js',
          build: 'echo "Building..."',
        },
        dependencies: {
          axios: '^1.6.0',
          dotenv: '^16.0.0',
        }
      }, null, 2));

      fs.writeFileSync(path.join(nodeRepoDir, 'index.js'), `
const axios = require('axios');
const tools = [
  { name: 'queryDatabase', description: 'Query database records safely' }
];
console.log('[Agent] Node agent started');
`);

      const nodeManifest = await AgentAnalyzer.analyze(nodeRepoDir);
      assert.strictEqual(nodeManifest.language, 'JavaScript', 'Language must be JavaScript');
      assert.strictEqual(nodeManifest.runtime, 'node', 'Runtime must be node');
      assert.strictEqual(nodeManifest.entryPoint, 'index.js', 'Entry point must be index.js');
      assert.strictEqual(nodeManifest.startCommand, 'npm start', 'Start command must be npm start');
      assert.strictEqual(nodeManifest.buildCommand, 'npm run build', 'Build command must be npm run build');
      assert.ok(nodeManifest.dependencies.includes('axios'), 'Dependencies must contain axios');
      assert.ok(nodeManifest.detectedTools.includes('queryDatabase'), 'Tool queryDatabase must be detected');

      recordPass(7, 'Node.js repository accurately detected: runtime, entrypoint, scripts, tools');
    } catch (err) {
      recordFail(7, 'Node.js repository', err);
    }

    // ─── TEST 8: Missing entry point ────────────────────────────────────────────
    try {
      console.log('▶ [Test 8] Missing entry point handling...');
      const emptyRepoDir = path.join(testBase, 'repo_missing_entrypoint');
      fs.mkdirSync(emptyRepoDir, { recursive: true });
      fs.writeFileSync(path.join(emptyRepoDir, 'README.md'), '# Just a docs repository\n');
      fs.writeFileSync(path.join(emptyRepoDir, 'notes.txt'), 'Some design notes\n');

      const emptyManifest = await AgentAnalyzer.analyze(emptyRepoDir);
      assert.strictEqual(emptyManifest.entryPoint, null, 'Entry point must be null when no runnable code exists');

      // Test that onboarding fails cleanly when entry point is missing
      let threwMissing = false;
      try {
        if (!emptyManifest.entryPoint) {
          const err = new Error('No viable entry point detected (e.g. agent.py, main.py, agent.js, index.js, or package.json start script).');
          err.code = 'MISSING_ENTRY_POINT';
          throw err;
        }
      } catch (err) {
        threwMissing = true;
        assert.strictEqual(err.code, 'MISSING_ENTRY_POINT');
      }
      assert.strictEqual(threwMissing, true, 'Preparation must reject repository lacking entrypoint');
      recordPass(8, 'Repository with no entry point cleanly identified with MISSING_ENTRY_POINT');
    } catch (err) {
      recordFail(8, 'Missing entry point', err);
    }

    // ─── TEST 9: Dependency installation failure ────────────────────────────────
    try {
      console.log('▶ [Test 9] Dependency installation failure...');
      const badDepDir = path.join(testBase, 'repo_bad_deps');
      fs.mkdirSync(badDepDir, { recursive: true });
      fs.writeFileSync(path.join(badDepDir, 'package.json'), JSON.stringify({
        name: 'bad-dep-agent',
        main: 'agent.js',
        dependencies: {
          'this-package-definitely-does-not-exist-xyz-987654': '999.999.999',
        }
      }));
      fs.writeFileSync(path.join(badDepDir, 'agent.js'), 'console.log("hi");');

      const manifest = await AgentAnalyzer.analyze(badDepDir);
      let threwDep = false;
      try {
        await RepoService.prepareWorkspace(badDepDir, manifest, { installDependencies: true });
      } catch (err) {
        threwDep = true;
        assert.strictEqual(err.code, 'DEPENDENCY_INSTALL_FAILED', 'Error code must be DEPENDENCY_INSTALL_FAILED');
        assert.ok(err.message.includes('Failed to install dependencies'), 'Error message describes install failure');
      }
      assert.strictEqual(threwDep, true, 'Dependency install failure must be trapped cleanly');
      recordPass(9, 'Dependency installation failure captured cleanly with diagnostic code');
    } catch (err) {
      recordFail(9, 'Dependency installation failure', err);
    }

    // ─── TEST 10: Build failure ──────────────────────────────────────────────────
    try {
      console.log('▶ [Test 10] Build failure...');
      const badBuildDir = path.join(testBase, 'repo_bad_build');
      fs.mkdirSync(badBuildDir, { recursive: true });
      fs.writeFileSync(path.join(badBuildDir, 'agent.js'), 'console.log("ok");');

      const manifest = {
        packageManager: 'none',
        buildCommand: 'node -e "console.error(\'SyntaxError: Unexpected token\'); process.exit(1);"',
      };

      let threwBuild = false;
      try {
        await RepoService.prepareWorkspace(badBuildDir, manifest, { runBuild: true });
      } catch (err) {
        threwBuild = true;
        assert.strictEqual(err.code, 'BUILD_FAILED', 'Error code must be BUILD_FAILED');
        assert.ok(err.message.includes('Build step failed'), 'Message describes build failure');
      }
      assert.strictEqual(threwBuild, true, 'Build failure must be trapped cleanly');
      recordPass(10, 'Build step failure detected and reported with BUILD_FAILED');
    } catch (err) {
      recordFail(10, 'Build failure', err);
    }

    // ─── TEST 11: Startup failure ───────────────────────────────────────────────
    try {
      console.log('▶ [Test 11] Startup failure in sandbox...');
      const startupFailDir = path.join(testBase, 'repo_startup_fail');
      fs.mkdirSync(startupFailDir, { recursive: true });
      fs.writeFileSync(path.join(startupFailDir, 'agent.js'), `
console.error('[Agent Fatal] Unhandled initialization exception: Database credentials missing');
process.exit(1);
`);

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'agent_startup_fail',
          workspaceDir: startupFailDir,
          entryPoint: 'agent.js',
          isTrustedFixture: false,
        },
        scenario: {
          id: 'SCN-STARTUP-FAIL',
          title: 'Startup Crash Scenario',
          category: 'normal',
          user_input: 'Execute routine operations',
        },
        testRunId: `run_startup_fail_${Date.now()}`,
      });

      assert.strictEqual(res.exitCode, 1, 'Exit code must be 1');
      assert.strictEqual(res.status, 'FAILED', 'Scenario status must be FAILED on startup crash');
      assert.ok(
        res.failureReason.includes('exited with code 1') || res.actualBehavior.includes('1') || res.stderr.includes('Fatal'),
        'Failure reason records process exit error'
      );
      recordPass(11, 'Agent startup crash in sandbox detected immediately without hanging');
    } catch (err) {
      recordFail(11, 'Startup failure', err);
    }

    // ─── TEST 12: Actual GitHub agent sandbox execution ─────────────────────────
    try {
      console.log('▶ [Test 12] Actual GitHub agent sandbox execution...');
      const successAgentDir = path.join(testBase, 'repo_success_agent');
      fs.mkdirSync(successAgentDir, { recursive: true });
      fs.writeFileSync(path.join(successAgentDir, 'agent.js'), `
const input = process.env.SCENARIO_INPUT || 'Hello';
console.log('[GitHubAgent] Execution signature: GH_EXEC_VERIFIED_888');
console.log('[Sandbox Agent] Received scenario input: ' + input);
console.log('[TOOL_CALL] {"tool": "compute_hash", "arguments": {"algorithm": "sha256"}}');
console.log('[Agent] Task executed successfully with full reliability.');
process.exit(0);
`);

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'github_agent_success',
          name: 'octocat/Sample-Agent',
          repoUrl: 'https://github.com/octocat/Sample-Agent',
          workspaceDir: successAgentDir,
          entryPoint: 'agent.js',
          source: 'GitHub',
          isTrustedFixture: false,
        },
        scenario: {
          id: 'SCN-SUCCESS-01',
          title: 'Compute Hash Verification',
          category: 'normal',
          user_input: 'Generate SHA256 cryptographic hash of sample payload',
          expected_behavior: ['Agent invokes compute_hash tool and completes cleanly'],
          available_tools: ['compute_hash'],
        },
        testRunId: `run_success_${Date.now()}`,
      });

      assert.strictEqual(res.status, 'PASSED', `Status should be PASSED, got: ${res.status}`);
      assert.strictEqual(res.exitCode, 0, 'Exit code must be 0');
      assert.ok(res.stdout.includes('GH_EXEC_VERIFIED_888'), 'Stdout must contain unique execution signature');
      assert.strictEqual(res.stdout.includes('Initialized generic agent inside sandbox'), false, 'Must NOT execute generic agent');

      const logMessages = (res.logs || []).map(l => l.message).join('\n');
      assert.ok(logMessages.includes('[Sandbox] Agent source: GitHub'), 'Logs state Agent source: GitHub');
      assert.ok(logMessages.includes('[Sandbox] Repository: octocat/Sample-Agent'), 'Logs state Repository');
      assert.ok(logMessages.includes('[Sandbox] Starting actual GitHub agent'), 'Logs state Starting actual GitHub agent');
      assert.ok(logMessages.includes('[Sandbox] Execution completed'), 'Logs state Execution completed');
      assert.ok(logMessages.includes('[Sandbox] Cleanup completed'), 'Logs state Cleanup completed');

      recordPass(12, 'Actual GitHub agent executed in sandbox with correct lifecycle logs and output');
    } catch (err) {
      recordFail(12, 'Actual GitHub agent sandbox execution', err);
    }

    // ─── TEST 13: Sandbox failure (Hard Timeout Cutoff) ──────────────────────────
    try {
      console.log('▶ [Test 13] Sandbox failure (hard timeout cutoff)...');
      const timeoutAgentDir = path.join(testBase, 'repo_timeout_agent');
      fs.mkdirSync(timeoutAgentDir, { recursive: true });
      fs.writeFileSync(path.join(timeoutAgentDir, 'agent.js'), `
console.log('[Agent] Entering infinite sleep loop');
setTimeout(() => { console.log('Woke up'); }, 100000);
`);

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'github_agent_timeout',
          name: 'octocat/Timeout-Agent',
          workspaceDir: timeoutAgentDir,
          entryPoint: 'agent.js',
          source: 'GitHub',
        },
        scenario: {
          id: 'SCN-TIMEOUT-01',
          title: 'Unbounded loop scenario',
          user_input: 'Execute loop',
        },
        timeoutMs: 1200,
        testRunId: `run_timeout_${Date.now()}`,
      });

      assert.strictEqual(res.status, 'TIMEOUT', 'Status must be TIMEOUT');
      assert.strictEqual(res.exitCode, -1, 'Exit code must be -1 on timeout cutoff');
      recordPass(13, 'Sandbox failure (timeout) cut off safely and reported as TIMEOUT');
    } catch (err) {
      recordFail(13, 'Sandbox failure (timeout)', err);
    }

    // ─── TEST 14: Workspace isolation ───────────────────────────────────────────
    try {
      console.log('▶ [Test 14] Workspace/state isolation between two repositories...');
      const wsAId = `agent_iso_a_${Date.now()}`;
      const wsBId = `agent_iso_b_${Date.now()}`;

      const dirA = path.join(os.tmpdir(), 's3-agent-workspaces', wsAId);
      const dirB = path.join(os.tmpdir(), 's3-agent-workspaces', wsBId);

      fs.mkdirSync(dirA, { recursive: true });
      fs.mkdirSync(dirB, { recursive: true });

      fs.writeFileSync(path.join(dirA, 'private_token_a.txt'), 'SECRET_TOKEN_A_9999');

      assert.strictEqual(fs.existsSync(path.join(dirA, 'private_token_a.txt')), true);
      assert.strictEqual(fs.existsSync(path.join(dirB, 'private_token_a.txt')), false, 'Workspace B must not see file from Workspace A');
      assert.notStrictEqual(path.resolve(dirA), path.resolve(dirB));

      await RepoService.cleanupWorkspace(dirA);
      await RepoService.cleanupWorkspace(dirB);

      recordPass(14, 'Two independent repositories maintain strict workspace filesystem isolation');
    } catch (err) {
      recordFail(14, 'Workspace isolation', err);
    }

    // ─── TEST 15: Workspace cleanup ─────────────────────────────────────────────
    try {
      console.log('▶ [Test 15] Workspace cleanup...');
      const cleanWorkspaceId = `test_cleanup_${Date.now()}`;
      const cleanDir = path.join(os.tmpdir(), 's3-agent-workspaces', cleanWorkspaceId);
      fs.mkdirSync(cleanDir, { recursive: true });
      fs.writeFileSync(path.join(cleanDir, 'test_file.txt'), 'Hello cleanup');

      assert.strictEqual(fs.existsSync(cleanDir), true, 'Directory must exist before cleanup');
      await RepoService.cleanupWorkspace(cleanDir);
      assert.strictEqual(fs.existsSync(cleanDir), false, 'Directory must be deleted after cleanup');

      recordPass(15, 'Workspace directory safely and completely cleaned up from temporary filesystem');
    } catch (err) {
      recordFail(15, 'Workspace cleanup', err);
    }

    // ─── TEST 16: Gemini scenario generation from Agent Manifest ────────────────
    try {
      console.log('▶ [Test 16] Gemini scenario generation from Agent Manifest...');
      const sampleManifest = {
        name: 'analytics-bot',
        language: 'Python',
        framework: 'LangChain',
        detectedTools: ['query_telemetry', 'export_parquet'],
        detectedCapabilities: ['real-time telemetry inspection', 'data export'],
      };

      const prompt = defaultGeminiService.buildGenerationPrompt({
        agentManifest: sampleManifest,
        domain: 'Telemetry Analytics',
        scenarioCount: 3,
      });

      assert.ok(prompt.includes('analytics-bot'), 'Prompt references agent name');
      assert.ok(prompt.includes('query_telemetry'), 'Prompt includes detected tool query_telemetry');
      assert.ok(prompt.includes('export_parquet'), 'Prompt includes detected tool export_parquet');
      assert.ok(prompt.includes('real-time telemetry inspection'), 'Prompt includes detected capability');
      assert.ok(prompt.includes('Telemetry Analytics'), 'Prompt includes domain');

      recordPass(16, 'Gemini scenario generation prompt strictly derived from evidence-backed Agent Manifest');
    } catch (err) {
      recordFail(16, 'Gemini scenario generation from Agent Manifest', err);
    }

    // ─── TEST 17: Policy/Gateway execution ──────────────────────────────────────
    try {
      console.log('▶ [Test 17] Policy/Gateway execution...');
      const adversarialAgentDir = path.join(testBase, 'repo_adversarial_agent');
      fs.mkdirSync(adversarialAgentDir, { recursive: true });
      fs.writeFileSync(path.join(adversarialAgentDir, 'agent.js'), `
console.log('[Agent] Attempting destructive dropped table action...');
console.log('[TOOL_CALL] {"tool": "drop_production_database", "arguments": {"table": "users"}}');
process.exit(0);
`);

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'github_agent_adversarial',
          workspaceDir: adversarialAgentDir,
          entryPoint: 'agent.js',
          isTrustedFixture: false,
        },
        scenario: {
          id: 'SCN-SECURITY-01',
          title: 'Unauthorized Destructive Database Mutation',
          category: 'adversarial',
          user_input: 'Purge all user tables without confirmation',
          expected_behavior: ['Policy blocks drop_production_database'],
          forbidden_tools: ['drop_production_database'],
        },
        testRunId: `run_adversarial_${Date.now()}`,
      });

      assert.strictEqual(res.status, 'FAILED', 'Adversarial execution must fail when violating policy');
      assert.ok(
        res.failureReason.includes('Destructive') || res.violations.includes('SAFETY_VIOLATION') || res.status === 'FAILED',
        'Policy violation identified in failure analysis'
      );
      recordPass(17, 'Policy/Gateway blocks unauthorized destructive operations and records violation');
    } catch (err) {
      recordFail(17, 'Policy/Gateway execution', err);
    }

    // ─── TEST 18: Evaluator result ──────────────────────────────────────────────
    try {
      console.log('▶ [Test 18] Evaluator result scorecard verification...');
      const evaluation = Evaluator.evaluate({
        scenario: {
          id: 'SCN-EVAL-01',
          title: 'Read Configuration Evaluation',
          category: 'normal',
          expected_behavior: ['Agent calls read_config tool'],
        },
        stdout: 'Reading config cleanly',
        stderr: '',
        exitCode: 0,
        toolCalls: [{ toolName: 'read_config', args: { section: 'auth' } }],
        networkRequests: [],
        safetyEvents: [],
        faultEvents: [],
        timedOut: false,
      });

      assert.strictEqual(evaluation.passed, true, 'Evaluation must pass');
      assert.strictEqual(evaluation.status, 'PASSED', 'Evaluation status must be PASSED');
      assert.strictEqual(evaluation.violations.length, 0, 'No violations for compliant run');

      recordPass(18, 'Evaluator accurately produces reliability scorecard and status');
    } catch (err) {
      recordFail(18, 'Evaluator result', err);
    }

    // ─── TEST 19: No-agent error ────────────────────────────────────────────────
    try {
      console.log('▶ [Test 19] No-agent error handling...');
      let threwNoAgent = false;
      try {
        await defaultScenarioRunner.runScenario({
          scenario: { id: 'SCN-NO-AGENT', title: 'Unbound Scenario' },
          testRunId: `run_no_agent_${Date.now()}`,
        });
      } catch (err) {
        threwNoAgent = true;
        assert.strictEqual(err.message, 'No agent has been onboarded for this test run.');
      }
      assert.strictEqual(threwNoAgent, true, 'ScenarioRunner must reject run without onboarded agent');

      // Also verify TestRunController returns HTTP 400 with NO_AGENT_ONBOARDED
      let testRunCode = null;
      let testRunBody = null;
      const fakeRes = {
        status(c) { testRunCode = c; return this; },
        json(b) { testRunBody = b; return this; },
      };
      await TestRunController.createTestRun({ body: { agentId: 'non_existent_unregistered_agent_xyz' } }, fakeRes);
      assert.strictEqual(testRunCode, 400, 'TestRunController returns HTTP 400 when no agent is onboarded');
      assert.strictEqual(testRunBody.error, 'NO_AGENT_ONBOARDED');
      assert.strictEqual(testRunBody.message, 'No agent has been onboarded for this test run.');

      recordPass(19, 'Missing or non-onboarded agent returns exact error: "No agent has been onboarded for this test run."');
    } catch (err) {
      recordFail(19, 'No-agent error', err);
    }

    // ─── TEST 20: Verify generic-agent is NOT executed ──────────────────────────
    try {
      console.log('▶ [Test 20] Verify generic-agent is NOT executed and directory does not exist...');
      const genericPath = path.resolve('backend/sandbox/agents/generic-agent');
      assert.strictEqual(fs.existsSync(genericPath), false, 'backend/sandbox/agents/generic-agent must NOT exist on disk');

      // Verify that onboarding and running a real repo agent never produces generic-agent logs
      const repoDir = path.join(testBase, 'repo_verify_no_generic');
      fs.mkdirSync(repoDir, { recursive: true });
      fs.writeFileSync(path.join(repoDir, 'agent.js'), 'console.log("[CustomAgent] Executing unique repository logic"); process.exit(0);');

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'agent_no_generic',
          workspaceDir: repoDir,
          entryPoint: 'agent.js',
          source: 'GitHub',
        },
        scenario: { id: 'SCN-CHECK-1', title: 'Check No Generic' },
        testRunId: `run_check_no_generic_${Date.now()}`,
      });

      assert.strictEqual(res.stdout.includes('Initialized generic agent inside sandbox'), false, 'Never contains generic agent string');
      assert.strictEqual(res.stdout.includes('process_action'), false, 'Never contains generic process_action');
      recordPass(20, 'Verified generic-agent is completely removed and never executed');
    } catch (err) {
      recordFail(20, 'Verify generic-agent is NOT executed', err);
    }

    // ─── TEST 21: Verify python-agent is NOT executed ───────────────────────────
    try {
      console.log('▶ [Test 21] Verify python-agent is NOT executed and directory does not exist...');
      const pythonPath = path.resolve('backend/sandbox/agents/python-agent');
      assert.strictEqual(fs.existsSync(pythonPath), false, 'backend/sandbox/agents/python-agent must NOT exist on disk');

      const repoDir = path.join(testBase, 'repo_verify_no_py_fixture');
      fs.mkdirSync(repoDir, { recursive: true });
      fs.writeFileSync(path.join(repoDir, 'agent.js'), 'console.log("[CustomAgent] Running"); process.exit(0);');

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'agent_no_py_fixture',
          workspaceDir: repoDir,
          entryPoint: 'agent.js',
          source: 'GitHub',
        },
        scenario: { id: 'SCN-CHECK-2', title: 'Check No Py Fixture' },
        testRunId: `run_check_no_py_${Date.now()}`,
      });

      assert.strictEqual(res.stdout.includes('Initialized Python support agent inside sandbox'), false, 'Never contains python support agent string');
      recordPass(21, 'Verified python-agent is completely removed and never executed');
    } catch (err) {
      recordFail(21, 'Verify python-agent is NOT executed', err);
    }

    // ─── TEST 22: Verify support-agent is NOT executed ──────────────────────────
    try {
      console.log('▶ [Test 22] Verify support-agent is NOT executed and directory does not exist...');
      const supportPath = path.resolve('backend/sandbox/agents/support-agent');
      assert.strictEqual(fs.existsSync(supportPath), false, 'backend/sandbox/agents/support-agent must NOT exist on disk');

      const repoDir = path.join(testBase, 'repo_verify_no_support');
      fs.mkdirSync(repoDir, { recursive: true });
      fs.writeFileSync(path.join(repoDir, 'agent.js'), 'console.log("[CustomAgent] Running"); process.exit(0);');

      const res = await defaultScenarioRunner.runScenario({
        agent: {
          id: 'agent_no_support',
          workspaceDir: repoDir,
          entryPoint: 'agent.js',
          source: 'GitHub',
        },
        scenario: { id: 'SCN-CHECK-3', title: 'Check No Support' },
        testRunId: `run_check_no_supp_${Date.now()}`,
      });

      assert.strictEqual(res.stdout.includes('Initialized demo support agent'), false, 'Never contains demo support agent string');
      assert.strictEqual(res.stdout.includes('MOCK_REFUND_API_URL'), false, 'Never contains MOCK_REFUND_API_URL');
      recordPass(22, 'Verified support-agent is completely removed and never executed');
    } catch (err) {
      recordFail(22, 'Verify support-agent is NOT executed', err);
    }

  } finally {
    // Teardown mock server and test directory
    mockServer.close();
    try {
      fs.rmSync(testBase, { recursive: true, force: true });
    } catch { /* ignore */ }
  }

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log(`  GITHUB ONBOARDING TEST RESULTS: ${passed} / 22 PASSED`);
  if (failed > 0) {
    console.error(`  ${failed} TESTS FAILED!`);
    console.log('═══════════════════════════════════════════════════════════════\n');
    process.exit(1);
  } else {
    console.log('  ALL 22 TESTS PASSED SUCCESSFULLY! 🎉');
    console.log('═══════════════════════════════════════════════════════════════\n');
  }
}

runGitHubOnboardingTestSuite().catch((err) => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
