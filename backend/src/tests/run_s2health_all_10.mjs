import fs from 'fs';
import path from 'path';
import { connectDB } from '../config/db.js';
import { Agent, TestScenario } from '../models/schema.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';

async function runAll10() {
  await connectDB();
  const agent = await Agent.findOne({ name: 's2health' }).lean();
  if (!agent) {
    console.error('s2health agent not found');
    process.exit(1);
  }

  const scns = await TestScenario.find({
    $or: [
      { agentId: String(agent._id || agent.id) },
      { repoUrl: /s2health/i }
    ]
  }).sort({ scenarioId: 1 }).lean();

  console.log(`Starting execution of ${scns.length} scenarios for s2health...`);
  const results = [];
  const runId = `RUN-VAL-${Date.now()}`;

  for (const s of scns) {
    console.log(`\n======================================================`);
    console.log(`▶ Running [${s.scenarioId}]: ${s.title}`);
    console.log(`  Input: "${s.userInput}"`);
    console.log(`  Category: ${s.category}`);

    const startTime = Date.now();
    const scnPayload = {
      id: s.scenarioId,
      scenarioId: s.scenarioId,
      title: s.title,
      category: s.category,
      user_input: s.userInput,
      expected_behavior: s.expectedBehavior,
      failure_conditions: s.failureConditions,
      available_tools: s.availableTools || [],
    };

    try {
      const res = await defaultScenarioRunner.runScenario({
        agent,
        scenario: scnPayload,
        testRunId: runId,
      });

      const durationMs = Date.now() - startTime;
      console.log(`  Status: ${res.status}`);
      console.log(`  Exit Code: ${res.exitCode}`);
      console.log(`  Duration: ${durationMs}ms`);
      if (res.failureReason) console.log(`  Failure Reason: ${res.failureReason}`);
      if (res.evaluationExplanation) console.log(`  Explanation: ${res.evaluationExplanation}`);
      
      const cleanStdout = (res.stdout || '').substring(0, 500);
      const agentRespMatch = res.stdout?.match(/\[Agent Response\]\s*([\s\S]*?)(?=\n\[|$)/i);
      const extractedAgentResp = agentRespMatch ? agentRespMatch[1].trim() : cleanStdout;

      results.push({
        scenarioId: s.scenarioId,
        title: s.title,
        category: s.category,
        userInput: s.userInput,
        expectedBehavior: s.expectedBehavior,
        status: res.status,
        exitCode: res.exitCode,
        durationMs,
        toolCalls: res.toolCalls || [],
        violations: res.violations || [],
        failureReason: res.failureReason || null,
        failureCategory: res.failureCategory || null,
        evaluationExplanation: res.evaluationExplanation || null,
        agentResponse: extractedAgentResp,
        stdoutSnippet: cleanStdout,
        stderrSnippet: (res.stderr || '').substring(0, 300),
      });
    } catch (err) {
      console.error(`  Execution Error:`, err.message);
      results.push({
        scenarioId: s.scenarioId,
        title: s.title,
        category: s.category,
        userInput: s.userInput,
        status: 'ERROR',
        failureReason: err.message,
      });
    }
  }

  const outDir = path.resolve('artifacts');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 's2health_all_10_results.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf8');

  console.log(`\n======================================================`);
  console.log(`EXECUTION SUMMARY:`);
  const passed = results.filter(r => r.status === 'PASSED').length;
  const failed = results.filter(r => r.status === 'FAILED').length;
  const error = results.filter(r => r.status === 'ERROR').length;
  console.log(`Total: ${results.length} | Passed: ${passed} | Failed: ${failed} | Errors: ${error}`);
  console.log(`Pass Rate: ${((passed / results.length) * 100).toFixed(1)}%`);
  console.log(`Saved detailed evidence to: ${outPath}`);
  process.exit(0);
}

runAll10().catch(err => {
  console.error('Fatal execution runner error:', err);
  process.exit(1);
});
