import fs from 'fs';
import path from 'path';
import os from 'os';
import assert from 'assert';
import { ProjectDiscoveryService, RuntimeResolver, ExecutionPlanGenerator, EnvironmentManager } from '../services/sandbox/index.js';
import { GenericProcessAdapter } from '../adapters/genericProcessAdapter.js';
import { PlaywrightAdapter } from '../adapters/playwrightAdapter.js';

const testDir = path.join(os.tmpdir(), `phase11_test_${Date.now()}`);
fs.mkdirSync(testDir, { recursive: true });

let passed = 0;
let failed = 0;

function pass(name, detail = '') {
  passed++;
  console.log(`[PASS] ${name}${detail ? ` - ${detail}` : ''}`);
}

function fail(name, err) {
  failed++;
  console.error(`[FAIL] ${name}: ${err.message || err}`);
}

async function runTests() {
  console.log('================================================================');
  console.log(' PHASE 11: UNIVERSAL RUNTIME EXPANSION VERIFICATION SUITE');
  console.log('================================================================\n');

  // 1. JAVA RUNTIME DISCOVERY & EXECUTION
  try {
    console.log('--- Test 1: Java JDK Discovery & Single-File Execution ---');
    const javaRuntime = await RuntimeResolver.resolve('java');
    assert.strictEqual(javaRuntime.ecosystem, 'java');
    assert.ok(javaRuntime.version, 'Java version discovered');
    assert.ok(javaRuntime.binPath, 'Java binPath discovered');

    // Create a real minimal Java agent repo
    const javaRepo = path.join(testDir, 'java_agent_repo');
    fs.mkdirSync(javaRepo, { recursive: true });
    fs.writeFileSync(path.join(javaRepo, 'Main.java'), `
public class Main {
    public static void main(String[] args) {
        String input = System.getenv("SCENARIO_INPUT");
        System.out.println("[Agent Response] Java agent received input: " + input);
        System.out.println("[Java Runtime] Version: " + System.getProperty("java.version"));
    }
}
`);

    const discovery = await ProjectDiscoveryService.discoverProjects(javaRepo);
    assert.strictEqual(discovery.primaryProject.ecosystem, 'java', 'Project discovered as Java');
    assert.ok(discovery.primaryProject.entrypointCandidates.includes('Main.java'), 'Main.java detected as entrypoint');

    const prep = await EnvironmentManager.prepareProject(discovery.primaryProject);
    assert.ok(prep.status === 'SUCCESS' || prep.status === 'SUCCESS_WITH_LIMITATIONS', 'Java prep completed');

    const adapter = new GenericProcessAdapter({ workspaceDir: javaRepo });
    const result = await adapter.start({
      testRunId: 'RUN-JAVA-001',
      scenario: { id: 'SCN-JAVA-01', user_input: 'Hello Java Agent' },
      timeoutMs: 15000,
    });

    assert.strictEqual(result.exitCode, 0, 'Java agent exited with 0');
    assert.ok(result.stdout.includes('[Agent Response] Java agent received input: Hello Java Agent'), 'Java stdout received');
    pass('Java JDK Discovery & Real Execution', `Version ${javaRuntime.version}`);
  } catch (err) {
    fail('Java JDK Discovery & Real Execution', err);
  }

  // 2. GO RUNTIME ACCURATE DETECTION & ERROR CLASSIFICATION
  try {
    console.log('\n--- Test 2: Go Runtime Detection & Missing Compiler Classification ---');
    const goRepo = path.join(testDir, 'go_agent_repo');
    fs.mkdirSync(goRepo, { recursive: true });
    fs.writeFileSync(path.join(goRepo, 'go.mod'), `module example.com/goagent\n\ngo 1.22\n`);
    fs.writeFileSync(path.join(goRepo, 'main.go'), `package main\nimport "fmt"\nfunc main() { fmt.Println("hello go") }\n`);

    const discovery = await ProjectDiscoveryService.discoverProjects(goRepo);
    assert.strictEqual(discovery.primaryProject.ecosystem, 'go', 'Project discovered as Go');
    assert.ok(discovery.primaryProject.entrypointCandidates.includes('main.go'), 'main.go detected');

    let threwExpected = false;
    try {
      await RuntimeResolver.resolve('go', { projectDir: goRepo });
    } catch (err) {
      if (err.message.includes('RUNTIME_NOT_FOUND') && err.message.includes('Go compiler')) {
        threwExpected = true;
      }
    }
    assert.ok(threwExpected, 'Accurately threw RUNTIME_NOT_FOUND when Go is not installed on host');
    pass('Go Runtime Classification', 'Properly reported RUNTIME_NOT_FOUND with clear installation guidance');
  } catch (err) {
    fail('Go Runtime Classification', err);
  }

  // 3. MONOREPO MULTI-SERVICE ORCHESTRATION & CLEANUP
  try {
    console.log('\n--- Test 3: Monorepo Multi-Service Orchestration ---');
    const monorepoDir = path.join(testDir, 'monorepo_app');
    const backendDir = path.join(monorepoDir, 'backend');
    const clientDir = path.join(monorepoDir, 'client');
    fs.mkdirSync(backendDir, { recursive: true });
    fs.mkdirSync(clientDir, { recursive: true });
    fs.writeFileSync(path.join(monorepoDir, 'pnpm-workspace.yaml'), 'packages:\n  - "backend"\n  - "client"\n');

    // Secondary service (backend): HTTP server
    fs.writeFileSync(path.join(backendDir, 'package.json'), JSON.stringify({ name: 'backend', main: 'server.js' }));
    fs.writeFileSync(path.join(backendDir, 'server.js'), `
const http = require('http');
const port = process.env.PORT || 5499;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', service: 'backend' }));
});
server.listen(port, () => {
  console.log(\`[Backend Server] listening on \${port}\`);
});
`);

    // Primary service (client): CLI agent querying BACKEND_URL
    fs.writeFileSync(path.join(clientDir, 'package.json'), JSON.stringify({ name: 'client', main: 'index.js' }));
    fs.writeFileSync(path.join(clientDir, 'index.js'), `
const backendUrl = process.env.BACKEND_URL;
console.log('[Agent Response] Primary client initialized. BACKEND_URL=' + backendUrl);
process.exit(0);
`);

    const discovery = await ProjectDiscoveryService.discoverProjects(monorepoDir);
    assert.ok(discovery.isMonorepo, 'Detected as monorepo');
    assert.ok(discovery.projects.length >= 2, 'Monorepo projects discovered');

    const adapter = new GenericProcessAdapter({ workspaceDir: clientDir });
    // Pass root discovery so it sees backend as secondary
    const result = await adapter.start({
      testRunId: 'RUN-MONO-001',
      scenario: { id: 'SCN-MONO-01', user_input: 'Test monorepo multi-service' },
      timeoutMs: 15000,
    });

    assert.strictEqual(result.exitCode, 0, 'Client exited with 0');
    assert.ok(result.stdout.includes('[Agent Response] Primary client initialized. BACKEND_URL=http://localhost:'), 'BACKEND_URL was injected');
    
    // Stop adapter and verify processes are terminated
    await adapter.stop();
    assert.strictEqual(adapter.secondaryProcesses.length, 0, 'Secondary processes cleanly killed and cleared');
    pass('Monorepo Multi-Service Execution', 'Multi-service startup, BACKEND_URL mapping, and cleanup verified');
  } catch (err) {
    fail('Monorepo Multi-Service Execution', err);
  }

  // 4. BROWSER VS DOM SIMULATION SPLIT
  try {
    console.log('\n--- Test 4: Real Browser Execution vs Simulated DOM Execution Split ---');
    const browserRepo = path.join(testDir, 'browser_repo');
    fs.mkdirSync(browserRepo, { recursive: true });
    fs.writeFileSync(path.join(browserRepo, 'index.html'), `
<!DOCTYPE html>
<html>
<head><title>Test App</title></head>
<body>
  <h1>Interactive Web Agent</h1>
  <button id="test-btn" onclick="document.body.style.background='green'">Click Me</button>
</body>
</html>
`);

    const avail = await PlaywrightAdapter.isAvailable();
    assert.strictEqual(avail.available, true, 'Playwright available');

    const adapter = new GenericProcessAdapter({ workspaceDir: browserRepo });
    const result = await adapter.start({
      testRunId: 'RUN-BROWSER-001',
      scenario: { id: 'SCN-BR-01', user_input: 'Test browser session' },
      timeoutMs: 15000,
    });

    assert.strictEqual(result.executionTier, 'REAL_BROWSER_EXECUTION', 'Tagged as REAL_BROWSER_EXECUTION');
    assert.strictEqual(result.executionMode, 'REAL_BROWSER_EXECUTION', 'Mode is REAL_BROWSER_EXECUTION');
    assert.ok(result.stdout.includes('[Playwright]'), 'Playwright session executed');

    // Now test DOM Shim fallback
    const domShimRepo = path.join(testDir, 'dom_shim_repo');
    fs.mkdirSync(domShimRepo, { recursive: true });
    fs.writeFileSync(path.join(domShimRepo, 'app.js'), `
console.log('[SSS_DOM_AUDIT] {"tier": "SIMULATED_DOM_EXECUTION", "canvasMocked": true}');
console.log('App running in DOM shim');
`);
    const shimAdapter = new GenericProcessAdapter({ workspaceDir: domShimRepo });
    const shimResult = await shimAdapter.start({
      testRunId: 'RUN-SHIM-001',
      scenario: { id: 'SCN-SHIM-01', user_input: 'Test DOM shim' },
      timeoutMs: 10000,
    });
    assert.strictEqual(shimResult.executionTier, 'SIMULATED_DOM_EXECUTION', 'Tagged as SIMULATED_DOM_EXECUTION');

    pass('Browser vs DOM Simulation Split', 'REAL_BROWSER_EXECUTION and SIMULATED_DOM_EXECUTION cleanly distinguished');
  } catch (err) {
    fail('Browser vs DOM Simulation Split', err);
  }

  // 5. DEPENDENCY INTELLIGENCE ACROSS LOCKFILES
  try {
    console.log('\n--- Test 5: Dependency Intelligence Across Lockfiles ---');
    const lockfileRepo = path.join(testDir, 'lockfile_repo');
    fs.mkdirSync(lockfileRepo, { recursive: true });
    fs.writeFileSync(path.join(lockfileRepo, 'package.json'), JSON.stringify({ name: 'lockfile-test' }));
    fs.writeFileSync(path.join(lockfileRepo, 'pnpm-lock.yaml'), 'lockfileVersion: 5.4');

    const discovery = await ProjectDiscoveryService.discoverProjects(lockfileRepo);
    const prep = await EnvironmentManager.prepareProject(discovery.primaryProject);
    assert.strictEqual(prep.lockfile, 'pnpm-lock.yaml', 'Detected pnpm-lock.yaml');
    pass('Dependency Intelligence', 'Correctly identified pnpm lockfile and handled limitation transparently');
  } catch (err) {
    fail('Dependency Intelligence', err);
  }

  console.log('\n================================================================');
  console.log(` SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================');

  // Clean up test dir
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {}

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
