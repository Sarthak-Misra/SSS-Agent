/**
 * Active-Run Maintenance Guard
 *
 * Run BEFORE any planned backend restart, deployment, or maintenance operation.
 * Exits with code 0 ONLY when ACTIVE_RUNNING_RUNS === 0.
 * Exits with code 2 when an evaluation is actively running.
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });
import mongoose from 'mongoose';

if (!process.env.MONGODB_URI) {
  console.error('SAFE_GUARD_ERROR: MONGODB_URI not set');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const active = await mongoose.connection.db.collection('testruns').find(
  { status: { $in: ['RUNNING', 'PENDING', 'IN_PROGRESS'] } },
  { projection: { testRunId: 1, status: 1, startedAt: 1 } }
).toArray();
await mongoose.disconnect();

if (active.length > 0) {
  console.error(`MAINTENANCE_BLOCKED: ${active.length} active test run(s) in progress:`, JSON.stringify(active));
  process.exit(2);
}

console.log('SAFE_TO_RESTART: ACTIVE_RUNNING_RUNS = 0');
process.exit(0);
