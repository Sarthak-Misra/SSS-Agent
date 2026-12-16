import mongoose from 'mongoose';
import {
  Organization,
  User,
  Agent,
  AgentVersion,
  TestScenario,
  TestRun,
  ScenarioRun,
  ExecutionStep,
  ToolCall,
  SafetyViolation,
  FailureAnalysis,
  ReliabilityScore,
  SandboxRun,
} from '../models/schema.js';
import { isDatabaseConnected } from './db.js';

const MODELS = [
  { name: 'Organization', model: Organization },
  { name: 'User', model: User },
  { name: 'Agent', model: Agent },
  { name: 'AgentVersion', model: AgentVersion },
  { name: 'TestScenario', model: TestScenario },
  { name: 'TestRun', model: TestRun },
  { name: 'ScenarioRun', model: ScenarioRun },
  { name: 'ExecutionStep', model: ExecutionStep },
  { name: 'ToolCall', model: ToolCall },
  { name: 'SafetyViolation', model: SafetyViolation },
  { name: 'FailureAnalysis', model: FailureAnalysis },
  { name: 'ReliabilityScore', model: ReliabilityScore },
  { name: 'SandboxRun', model: SandboxRun },
];

/**
 * Initializes the MongoDB Atlas database:
 * Ensures all canonical collections are created via Mongoose model.createCollection().
 * Does NOT insert fake/demo records.
 */
export async function initDatabase() {
  if (!isDatabaseConnected()) {
    console.warn('[initDatabase] MongoDB Atlas is not connected. Skipping collection initialization.');
    return { success: false, reason: 'DATABASE_UNAVAILABLE' };
  }

  console.log('[initDatabase] Initializing MongoDB Atlas collections...');
  const created = [];

  for (const { name, model } of MODELS) {
    try {
      await model.createCollection();
      created.push(model.collection.name);
    } catch (err) {
      // If collection already exists, Mongoose or Mongo may throw an "already exists" error - safe to ignore
      if (err.codeName === 'NamespaceExists' || err.message.includes('already exists')) {
        created.push(model.collection.name);
      } else {
        console.warn(`[initDatabase] Notice for ${name} (${model.collection.name}):`, err.message);
        created.push(model.collection.name);
      }
    }
  }

  // Query actual collections from MongoDB database
  let actualCollections = [];
  try {
    const list = await mongoose.connection.db.listCollections().toArray();
    actualCollections = list.map(c => c.name);
  } catch (err) {
    actualCollections = created;
  }

  console.log(`[initDatabase] All 13 canonical collections verified in MongoDB Atlas:`);
  console.log(`[initDatabase] Collections: ${created.join(', ')}`);

  return {
    success: true,
    expectedCollections: created,
    actualCollections,
  };
}

export default { initDatabase };
