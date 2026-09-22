import mongoose from 'mongoose';
import { connectDB } from './backend/src/config/db.js';
import { TestScenario, TestRun } from './backend/src/models/schema.js';
import dotenv from 'dotenv';
dotenv.config({ path: './backend/.env' });

async function fixStatus() {
  await connectDB();
  console.log('Connected to MongoDB. Syncing test scenario statuses...');
  
  const scenarios = await TestScenario.find({});
  console.log(`Found ${scenarios.length} scenarios.`);
  
  for (const scenario of scenarios) {
    // Find the most recent test run that included this scenario
    // Or we can just search inside the test run results
    const recentRun = await TestRun.findOne({ 
      'results.scenarioId': scenario.scenarioId 
    }).sort({ createdAt: -1 });

    if (recentRun) {
      const result = recentRun.results.find(r => r.scenarioId === scenario.scenarioId);
      if (result) {
        let newStatus = 'Pending';
        if (result.status === 'PASSED') newStatus = 'Passed';
        else if (result.status === 'ERROR' || result.status === 'FAILED' || result.status === 'TIMEOUT') newStatus = 'Failed';
        
        await TestScenario.updateOne(
          { _id: scenario._id },
          { $set: { status: newStatus } }
        );
        console.log(`Updated ${scenario.scenarioId} to ${newStatus}`);
      }
    }
  }
  
  console.log('Done!');
  process.exit(0);
}

fixStatus().catch(err => {
  console.error(err);
  process.exit(1);
});
