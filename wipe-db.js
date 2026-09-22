import mongoose from 'mongoose';
import { connectDB } from './backend/src/config/db.js';
import { TestScenario, TestRun, ScenarioRun, FailureAnalysis, SafetyViolation, ExecutionStep, ToolCall } from './backend/src/models/schema.js';
import dotenv from 'dotenv';
dotenv.config();

async function wipeTestCases() {
  await connectDB();
  console.log('Connected to MongoDB. Wiping test cases...');
  
  await TestScenario.deleteMany({});
  console.log('Cleared TestScenarios.');
  
  await TestRun.deleteMany({});
  console.log('Cleared TestRuns.');

  await ScenarioRun.deleteMany({});
  console.log('Cleared ScenarioRuns.');
  
  await FailureAnalysis.deleteMany({});
  console.log('Cleared FailureAnalysis.');
  
  await SafetyViolation.deleteMany({});
  console.log('Cleared SafetyViolations.');

  await ExecutionStep.deleteMany({});
  console.log('Cleared ExecutionSteps.');

  await ToolCall.deleteMany({});
  console.log('Cleared ToolCalls.');
  
  console.log('Done!');
  process.exit(0);
}

wipeTestCases().catch(err => {
  console.error(err);
  process.exit(1);
});
