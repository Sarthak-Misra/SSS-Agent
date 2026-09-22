import mongoose from 'mongoose';
import { connectDB } from './backend/src/config/db.js';
import { Agent, AgentVersion } from './backend/src/models/schema.js';
import dotenv from 'dotenv';
dotenv.config({ path: './backend/.env' });

async function wipeAgents() {
  await connectDB();
  console.log('Connected to MongoDB. Wiping agents...');
  
  await Agent.deleteMany({});
  console.log('Cleared Agents.');
  
  await AgentVersion.deleteMany({});
  console.log('Cleared AgentVersions.');
  
  console.log('Done!');
  process.exit(0);
}

wipeAgents().catch(err => {
  console.error(err);
  process.exit(1);
});
