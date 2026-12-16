import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { DatabaseSafetyGuard } from './databaseSafetyGuard.js';

/**
 * IsolatedTestDatabaseService
 *
 * Safely derives and provisions an isolated test database separate from the
 * connected repository's original application database.
 * - Uses strict URL parsing so trailing-slash URIs (e.g. mongodb+srv://u:p@host/)
 *   ALWAYS produce a distinct database name (hard-asserts isolated !== original).
 * - Never copies real production/patient records.
 * - Never calls dropDatabase() automatically.
 * - Never modifies repository source code or committed .env files.
 */
export class IsolatedTestDatabaseService {
  static generateIsolatedDbName(userId = '', repoName = '') {
    const uPart = String(userId || 'usr').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-6) || 'usr';
    const rPart = String(repoName || 'repo').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 12) || 'repo';
    const suffix = crypto.randomBytes(3).toString('hex');
    return `sss_test_${uPart}_${rPart}_${suffix}`.slice(0, 38);
  }

  /**
   * Detects database type and active connection key from an agent environment object.
   */
  static detectDatabaseConfig(env = {}) {
    const candidates = [
      { key: 'MONGODB_URI', rx: /^mongodb(?:\+srv)?:\/\//i, dbType: 'mongodb' },
      { key: 'MONGO_URI', rx: /^mongodb(?:\+srv)?:\/\//i, dbType: 'mongodb' },
      { key: 'MONGODB_URL', rx: /^mongodb(?:\+srv)?:\/\//i, dbType: 'mongodb' },
      { key: 'DATABASE_URL', rx: /^mongodb(?:\+srv)?:\/\//i, dbType: 'mongodb' },
      { key: 'DATABASE_URL', rx: /^postgres(?:ql)?:\/\//i, dbType: 'postgres' },
      { key: 'POSTGRES_URL', rx: /^postgres(?:ql)?:\/\//i, dbType: 'postgres' },
      { key: 'DATABASE_URL', rx: /^mysql:\/\//i, dbType: 'mysql' },
      { key: 'MYSQL_URL', rx: /^mysql:\/\//i, dbType: 'mysql' },
      { key: 'DATABASE_URL', rx: /^sqlite:|\.sqlite3?$/i, dbType: 'sqlite' },
      { key: 'SQLITE_PATH', rx: /.+/, dbType: 'sqlite' },
    ];
    for (const c of candidates) {
      const val = env?.[c.key];
      if (val && c.rx.test(String(val).trim())) {
        return { envKey: c.key, dbType: c.dbType, uri: String(val).trim() };
      }
    }
    return null;
  }

  /**
   * Safely builds an isolated MongoDB URI using exact prefix/query splitting.
   * Handles ALL shapes:
   * - mongodb+srv://u:p@host/
   * - mongodb+srv://u:p@host/?retryWrites=true
   * - mongodb+srv://u:p@host/prod?retryWrites=true
   * - mongodb://host:27017
   */
  static buildIsolatedMongoUri(originalUri, isolatedDbName) {
    const raw = String(originalUri || '').trim();
    const match = raw.match(/^(mongodb(?:\+srv)?:\/\/[^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i);
    if (!match) {
      throw new Error('Invalid MongoDB URI format; cannot safely derive isolated database name.');
    }
    const [, authority, rawPath = '', query = '', hash = ''] = match;
    const originalDbName = rawPath.replace(/^\/+/, '').split('/')[0] || 'test';
    const cleanIsolated = String(isolatedDbName || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');

    if (!cleanIsolated || cleanIsolated.toLowerCase() === originalDbName.toLowerCase()) {
      throw new Error(`Safety check failed: isolated DB name "${cleanIsolated}" must differ from original DB "${originalDbName}".`);
    }

    const isolatedUri = `${authority}/${cleanIsolated}${query}${hash}`;
    if (isolatedUri === raw) {
      throw new Error('Safety check failed: isolated URI matches original URI.');
    }

    return {
      originalDbName,
      isolatedDbName: cleanIsolated,
      isolatedUri,
    };
  }

  /**
   * Provisions a real isolated test database (or returns safe manual guidance for restricted setups).
   */
  static async provision({ agent = {}, env = {}, userId = '' } = {}) {
    const detected = this.detectDatabaseConfig(env);
    if (!detected) {
      return {
        success: false,
        code: 'NO_DATABASE_DETECTED',
        message: 'No database connection configuration detected in environment variables.',
        manualRequired: true,
      };
    }

    const isolatedDbName = this.generateIsolatedDbName(userId || agent.userId, agent.name || agent.repoName || 'app');

    if (detected.dbType === 'mongodb') {
      const derived = this.buildIsolatedMongoUri(detected.uri, isolatedDbName);
      const safety = DatabaseSafetyGuard.assertSafeForSandboxWrite(derived.isolatedUri, {
        originalRepoUri: detected.uri,
      });
      if (!safety.safe) {
        return {
          success: false,
          dbType: 'mongodb',
          code: safety.code,
          manualRequired: true,
          message: safety.reason,
        };
      }
      const conn = mongoose.createConnection(derived.isolatedUri, {
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
      });
      try {
        await conn.asPromise();
        await conn.db.admin().ping();
        // Verify active database name matches isolatedDbName strictly
        if (conn.db.databaseName !== derived.isolatedDbName) {
          throw new Error(`Isolation verification failed: connected to "${conn.db.databaseName}" instead of "${derived.isolatedDbName}".`);
        }
        // Write lightweight isolation metadata marker (never copies production data)
        await conn.db.collection('__sss_isolation_meta').updateOne(
          { _id: 'sss_meta' },
          {
            $set: {
              isolated: true,
              agentId: String(agent._id || agent.id || ''),
              repositoryName: String(agent.fullName || agent.name || ''),
              createdAt: new Date(),
            },
          },
          { upsert: true }
        );
        return {
          success: true,
          dbType: 'mongodb',
          envKey: detected.envKey,
          originalDbName: derived.originalDbName,
          isolatedDbName: derived.isolatedDbName,
          isolatedUri: derived.isolatedUri,
          verifiedAt: new Date().toISOString(),
          isolationVerified: true,
          message: `Isolated MongoDB database "${derived.isolatedDbName}" created and verified (separate from "${derived.originalDbName}").`,
        };
      } catch (err) {
        return {
          success: false,
          dbType: 'mongodb',
          code: 'PROVISION_FAILED',
          manualRequired: true,
          message: `Could not create isolated MongoDB database automatically: ${err.message}. Supply a dedicated test database URI manually.`,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (detected.dbType === 'sqlite') {
      const tmpDir = path.join(os.tmpdir(), 'sss-agent-isolated-dbs');
      fs.mkdirSync(tmpDir, { recursive: true });
      const filePath = path.join(tmpDir, `${isolatedDbName}.sqlite`);
      if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, '');
      return {
        success: true,
        dbType: 'sqlite',
        envKey: detected.envKey,
        originalDbName: path.basename(detected.uri),
        isolatedDbName,
        isolatedUri: `sqlite:${filePath}`,
        verifiedAt: new Date().toISOString(),
        isolationVerified: true,
        message: `Isolated SQLite database file "${isolatedDbName}.sqlite" created.`,
      };
    }

    // PostgreSQL / MySQL require explicit CREATE DATABASE privileges or a user-supplied test URI
    return {
      success: false,
      dbType: detected.dbType,
      envKey: detected.envKey,
      isolatedDbName,
      manualRequired: true,
      code: 'MANUAL_ISOLATION_REQUIRED',
      message: `Automatic provisioning for ${detected.dbType} requires CREATE DATABASE permissions. Please provide a dedicated isolated test ${detected.envKey} manually.`,
    };
  }
}

export default IsolatedTestDatabaseService;
