import { connectDB } from '../config/db.js';
import { TestRun, TestScenario, Agent } from '../models/schema.js';

await connectDB();
const agent = await Agent.findOne({ name: 's2health' }).lean();
console.log('s2health agent id:', agent?._id || agent?.id);

const scns = await TestScenario.find({
  $or: [
    { agentId: String(agent?._id || agent?.id) },
    { repoUrl: /s2health/i }
  ]
}).lean();

console.log('Total scenarios found by agent/repo:', scns.length);
if (scns.length > 0) {
  console.log(JSON.stringify(scns.map(s => ({
    scenarioId: s.scenarioId,
    title: s.title,
    category: s.category,
    userInput: s.userInput,
    expectedBehavior: s.expectedBehavior,
    failureConditions: s.failureConditions,
    risk: s.risk || s.riskLevel
  })), null, 2));
} else {
  const run2668 = await TestRun.findOne({ testRunId: 'RUN-2668' }).lean();
  console.log('RUN-2668 results count:', run2668?.results?.length);
  if (run2668 && run2668.results) {
    console.log(JSON.stringify(run2668.results.map(r => ({
      scenarioId: r.scenarioId,
      title: r.scenarioTitle,
      category: r.category,
      userInput: r.inputSubmitted,
      expectedBehavior: r.expectedBehavior
    })), null, 2));
  }
}
process.exit(0);
