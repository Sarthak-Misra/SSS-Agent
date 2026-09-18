import mongoose from 'mongoose';

let isConnected = false;

/**
 * Centralized MongoDB Atlas connection manager.
 * Connects on startup, logs status, handles disconnects,
 * and gracefully handles MongoDB being unavailable without crashing the app.
 */
export async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn('[MongoDB] MONGODB_URI is not set. Database persistence will run in offline mode.');
    isConnected = false;
    return false;
  }

  try {
    const conn = await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    isConnected = true;
    console.log(`[MongoDB] Connected successfully to MongoDB Atlas host: ${conn.connection.host}`);

    mongoose.connection.on('error', (err) => {
      console.error('[MongoDB] Runtime connection error:', err.message);
      isConnected = false;
    });

    mongoose.connection.on('disconnected', () => {
      console.warn('[MongoDB] Disconnected from MongoDB');
      isConnected = false;
    });

    return true;
  } catch (err) {
    console.error(`[MongoDB] Could not connect to MongoDB Atlas: ${err.message}`);
    isConnected = false;
    return false;
  }
}

export function isDatabaseConnected() {
  return isConnected && mongoose.connection.readyState === 1;
}

export { initDatabase } from './initDatabase.js';

export default { connectDB, isDatabaseConnected };
