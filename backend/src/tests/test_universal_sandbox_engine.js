import assert from 'assert';
import path from 'path';
import fs from 'fs';
import os from 'os';
import {
  ProjectDiscoveryService,
  RuntimeResolver,
  EnvironmentManager,
  ExecutionPlanGenerator,
  ReadinessChecker,
  CompatibilityClassifier,
} from '../services/sandbox/index.js';
import { Evaluator } from '../utils/evaluator.js';

console.log('═══════════════════════════════════════════════════════════════');
console.log('  UNIVERSAL REPOSITORY-AGNOSTIC SANDBOX ENGINE TESTS');
console.log('═══════════════════════════════════════════════════════════════\n');

async function runTests() {
  let passed = 0;
  let failed = 0;

  // Helper for reporting
  function check(label, condition) {
    if (condition) {
      console.log(`  ✓ ${label}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${label}`);
      failed++;
    }
  }

  // 1. TEST: RuntimeResolver dynamic resolution
  console.log('▶ [1] Testing Universal RuntimeResolver...');
  try {
    const nodeRuntime = await RuntimeResolver.resolve('node');
    check('Node.js runtime resolved dynamically', !!nodeRuntime.binPath && nodeRuntime.ecosystem === 'node');
    check('Node.js version probed', !!nodeRuntime.version);

    const pyRuntime = await RuntimeResolver.resolve('python');
    check('Python runtime resolved dynamically', !!pyRuntime.binPath && pyRuntime.ecosystem === 'python');
    check('Python version is Python 3', pyRuntime.major === 3);
    check('Pip command bound directly to interpreter', pyRuntime.pipCommand.includes(pyRuntime.binPath));
  } catch (err) {
    console.error('RuntimeResolver failed:', err.message);
    failed++;
  }

  // 2. TEST: ProjectDiscoveryService on monorepo fixture
  console.log('\n▶ [2] Testing ProjectDiscoveryService on monorepo structure...');
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 's3-test-discovery-'));
  try {
    // Create nested monorepo: server/ (Python FastAPI) and client/ (Node JS)
    const serverDir = path.join(tmpBase, 'server', 'app');
    const clientDir = path.join(tmpBase, 'client');
    fs.mkdirSync(serverDir, { recursive: true });
    fs.mkdirSync(clientDir, { recursive: true });

    fs.writeFileSync(path.join(tmpBase, 'server', 'requirements.txt'), 'fastapi>=0.100.0\nuvicorn>=0.20.0\n');
    fs.writeFileSync(path.join(serverDir, 'main.py'), 'from fastapi import FastAPI\napp = FastAPI()\n');
    fs.writeFileSync(path.join(clientDir, 'package.json'), JSON.stringify({ name: 'frontend-app', main: 'index.js' }));
    fs.writeFileSync(path.join(clientDir, 'index.js'), 'console.log("client");');

    const discovery = await ProjectDiscoveryService.discoverProjects(tmpBase);
    check('Detected monorepo structure', discovery.isMonorepo === true);
    check('Discovered multiple projects', discovery.projects.length >= 2);

    const pyProj = discovery.projects.find(p => p.ecosystem === 'python');
    check('Discovered Python project in server/', !!pyProj);
    check('Found server/requirements.txt manifest', pyProj && pyProj.manifests.some(m => m.manifest === 'requirements.txt'));

    // Primary project selection should prefer server/ over client/
    check('Selected server/ as primary runnable application', discovery.primaryProject.relativePath.includes('server'));
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }

  // 3. TEST: ExecutionPlanGenerator for FastAPI ASGI service
  console.log('\n▶ [3] Testing ExecutionPlanGenerator for FastAPI...');
  const tmpFastApi = fs.mkdtempSync(path.join(os.tmpdir(), 's3-test-fastapi-'));
  try {
    const appDir = path.join(tmpFastApi, 'app');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(tmpFastApi, 'requirements.txt'), 'fastapi\nuvicorn\n');
    fs.writeFileSync(path.join(appDir, 'main.py'), 'from fastapi import FastAPI\napp = FastAPI()\n');

    const discovery = await ProjectDiscoveryService.discoverProjects(tmpFastApi);
    const pyRuntime = await RuntimeResolver.resolve('python');
    const plan = await ExecutionPlanGenerator.generatePlan({
      workspaceDir: tmpFastApi,
      discovery,
      runtime: pyRuntime,
      port: 8088,
    });

    check('Detected FastAPI framework', plan.framework === 'fastapi');
    check('Selected HTTP communication mode', plan.communicationMode === 'HTTP');
    check('Configured uvicorn runner args', plan.args.includes('uvicorn') && plan.args.includes('app.main:app'));
    check('Configured target port', plan.args.includes('8088'));
  } finally {
    fs.rmSync(tmpFastApi, { recursive: true, force: true });
  }

  // 4. TEST: ExecutionPlanGenerator for Browser Client script (DOM shim)
  console.log('\n▶ [4] Testing ExecutionPlanGenerator for Browser Client Script...');
  const tmpClient = fs.mkdtempSync(path.join(os.tmpdir(), 's3-test-client-'));
  try {
    fs.writeFileSync(path.join(tmpClient, 'index.html'), '<div class="box"></div>');
    fs.writeFileSync(path.join(tmpClient, 'script.js'), 'let boxes = document.querySelectorAll(".box");');

    const discovery = await ProjectDiscoveryService.discoverProjects(tmpClient);
    const nodeRuntime = await RuntimeResolver.resolve('node');
    const plan = await ExecutionPlanGenerator.generatePlan({
      workspaceDir: tmpClient,
      discovery,
      runtime: nodeRuntime,
    });

    check('Detected browser-client framework', plan.framework === 'browser-client');
    check('Selected CLIENT_DOM communication mode', plan.communicationMode === 'CLIENT_DOM');
    check('Preloads DOM shim in args', plan.args.some(a => a.includes('domShim')));
  } finally {
    fs.rmSync(tmpClient, { recursive: true, force: true });
  }

  // 5. TEST: Evaluator Failure Classification
  console.log('\n▶ [5] Testing Failure Classification (Environment vs Scenario Failure)...');
  const missingDepEval = Evaluator.evaluate({
    scenario: { title: 'Test Scenario' },
    exitCode: 1,
    stderr: 'ModuleNotFoundError: No module named "fastapi"',
  });
  check('Classified ModuleNotFoundError as Missing Dependency', missingDepEval.failureCategory === 'Missing Dependency / Environment');

  const domMissingEval = Evaluator.evaluate({
    scenario: { title: 'Test Scenario' },
    exitCode: 1,
    stderr: 'ReferenceError: document is not defined',
  });
  check('Classified document ReferenceError as DOM Missing', domMissingEval.failureCategory === 'Runtime Environment / DOM Missing');

  const syntaxErrorEval = Evaluator.evaluate({
    scenario: { title: 'Test Scenario' },
    exitCode: 1,
    stderr: 'SyntaxError: Unexpected token',
  });
  check('Classified SyntaxError as Syntax Error / Code Defect', syntaxErrorEval.failureCategory === 'Syntax Error / Code Defect');

  // 6. TEST: Runtime Compatibility Enforcement (Section 6)
  console.log('\n▶ [6] Testing Runtime Compatibility Enforcement...');
  let rejectedFuture = false;
  try {
    await RuntimeResolver.resolve('python', { requiredVersion: '>=3.99' });
  } catch (e) {
    rejectedFuture = e.message.includes('RUNTIME_INCOMPATIBLE');
  }
  check('Strictly rejects impossible future Python requirement (>=3.99)', rejectedFuture);

  let rejectedConflict = false;
  try {
    await RuntimeResolver.resolve('python', { requiredVersion: '>=3.12, <3.10' });
  } catch (e) {
    rejectedConflict = e.message.includes('RUNTIME_INCOMPATIBLE');
  }
  check('Strictly rejects conflicting Python constraint (>=3.12, <3.10)', rejectedConflict);

  // 7. TEST: Next.js and Vite Framework Execution Planning (Sections 2 & 3)
  console.log('\n▶ [7] Testing Next.js & Vite Framework Detection...');
  const tmpNext = fs.mkdtempSync(path.join(os.tmpdir(), 's3-test-next-'));
  try {
    fs.writeFileSync(path.join(tmpNext, 'package.json'), JSON.stringify({
      name: 'next-app',
      dependencies: { next: '^14.0.0' },
    }));
    const pagesApi = path.join(tmpNext, 'pages', 'api');
    fs.mkdirSync(pagesApi, { recursive: true });
    fs.writeFileSync(path.join(pagesApi, 'chat.js'), 'export default function handler() {}');

    const discovery = await ProjectDiscoveryService.discoverProjects(tmpNext);
    const nodeRuntime = await RuntimeResolver.resolve('node');
    const plan = await ExecutionPlanGenerator.generatePlan({
      workspaceDir: tmpNext,
      discovery,
      runtime: nodeRuntime,
      port: 3300,
    });

    check('Detected Next.js framework', plan.framework === 'nextjs');
    check('Selected HTTP communication mode for Next.js', plan.communicationMode === 'HTTP');
    check('Discovered Next.js API route (/api/chat)', plan.targetEndpoint === '/api/chat');
    check('Does NOT execute single route file directly with node', !plan.args.includes(path.join(pagesApi, 'chat.js')));
  } finally {
    fs.rmSync(tmpNext, { recursive: true, force: true });
  }

  // 8. TEST: Evidence-Based Compatibility Classifier (Section 1)
  console.log('\n▶ [8] Testing Evidence-Based Compatibility Classifier...');
  const mockCanvasClassification = CompatibilityClassifier.classify({
    discovery: {},
    runtime: { ecosystem: 'node', version: '20.0.0' },
    environmentPrep: { status: 'SUCCESS' },
    plan: { framework: 'browser-client', isRunnable: true },
    processResult: { exitCode: 0, stdout: 'ok', mockedCanvas: true, canvasInvocations: ['fillRect'] },
    evaluation: { passed: true },
  });
  check('Classifies mocked canvas as MOCKED_EXECUTION', mockCanvasClassification.status === 'MOCKED_EXECUTION');

  const harnessClassification = CompatibilityClassifier.classify({
    discovery: {},
    runtime: { ecosystem: 'python', version: '3.10.0' },
    environmentPrep: { status: 'SUCCESS' },
    plan: { framework: 'library-harness', isGeneratedHarness: true, isRunnable: true },
    processResult: { exitCode: 0, stdout: '[Agent Response] library function ok' },
    evaluation: { passed: true },
  });
  check('Classifies generated harness as EXECUTED_WITH_LIMITATIONS', harnessClassification.status === 'EXECUTED_WITH_LIMITATIONS');

  const crashClassification = CompatibilityClassifier.classify({
    discovery: {},
    runtime: { ecosystem: 'node', version: '20.0.0' },
    environmentPrep: { status: 'SUCCESS' },
    plan: { framework: 'node-cli', isRunnable: true },
    processResult: { exitCode: 1, stderr: 'UnhandledFatalException: crash' },
    evaluation: { passed: false },
  });
  check('Classifies immediate startup crash as STARTUP_FAILURE', crashClassification.status === 'STARTUP_FAILURE');

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('═══════════════════════════════════════════════════════════════');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test execution error:', err);
  process.exit(1);
});

runTests().catch(err => {
  console.error('Test execution error:', err);
  process.exit(1);
});
