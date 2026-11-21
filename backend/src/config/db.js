import mongoose from 'mongoose';

let isConnected = false;
let isConnecting = false;

/**
 * Centralized MongoDB Atlas connection manager.
 * Connects on startup, logs status, handles disconnects,
 * and automatically retries reconnecting if connection dropped.
 */
export async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn('[MongoDB] MONGODB_URI is not set. Database persistence will run in offline mode.');
    isConnected = false;
    return false;
  }

  if (isConnected && mongoose.connection.readyState === 1) {
    return true;
  }

  if (isConnecting) return false;
  isConnecting = true;

  try {
    const conn = await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 8000,
    });
    isConnected = true;
    isConnecting = false;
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
    isConnecting = false;
    return false;
  }
}

export function isDatabaseConnected() {
  const connected = isConnected && mongoose.connection.readyState === 1;
  if (!connected && !isConnecting && process.env.MONGODB_URI) {
    // Attempt auto-reconnect in background
    connectDB().catch(() => {});
  }
  return connected;
}

export { initDatabase } from './initDatabase.js';

export default { connectDB, isDatabaseConnected };
