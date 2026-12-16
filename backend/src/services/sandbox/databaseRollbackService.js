import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import mongoose from 'mongoose';
import { Agent, AgentDatabaseChange } from '../../models/schema.js';
import { DatabaseStateVerifier } from './databaseStateVerifier.js';
import { SecureSecretVault } from './secureSecretVault.js';
import { IsolatedTestDatabaseService } from './isolatedTestDatabaseService.js';

const SAFE_IDENT_RX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

// SSS Agent's own control-plane collections must NEVER be tracked as target-repo mutations
const INTERNAL_CONTROL_COLLECTIONS = new Set([
  'organizations',
  'users',
  'agents',
  'agentversions',
  'testscenarios',
  'testruns',
  'scenarioruns',
  'executionsteps',
  'toolcalls',
  'safetyviolations',
  'failureanalyses',
  'reliabilityscores',
  'sandboxruns',
  'evaluationscorecards',
  'evaluationruns',
  'evaluationtasks',
  'evaluationevidences',
  'securityevaluationruns',
  'securityfindings',
  'adaptiveevaluationruns',
  'adaptivescenarios',
  'adaptivescenarioexecutions',
  'adaptivecoverages',
  'adaptiveintelligenceprofiles',
  'benchmarksessions',
  'benchmarksuites',
  'benchmarkscenarios',
  'benchmarkagentresults',
  'benchmarkcomparisons',
  'benchmarkrankings',
  'benchmarkhistories',
  'monitoringconfigurations',
  'monitoringexecutions',
  'monitoringbaselines',
  'driftdetections',
  'regressionrecords',
  'monitoringalerts',
  'monitoringhealthsnapshots',
  'rootcauseanalysisrecords',
  'certificationprograms',
  'certificationevaluations',
  'agentcertifications',
  'certificationauditrecords',
  'benchmarkregistryentries',
  'benchmarkcontributions',
  'benchmarkqualityrecords',
  'platformanalyticssnapshots',
  'agentperformanceprofiles',
  'evaluationqueuejobs',
  'continuousschedules',
  'multirepobatches',
  'regressionintelligencerecords',
  'agentdatabasechanges',
  'failedtestcases',
  'customtestcases',
]);

let globalSeqCounter = 0;
function nextSequenceNumber() {
  globalSeqCounter += 1;
  return Date.now() * 1000 + (globalSeqCounter % 1000);
}

async function loadOptionalDriver(pkgName, workspaceDir = null) {
  try {
    return await import(pkgName);
  } catch { /* try workspace */ }
  if (workspaceDir) {
    for (const pkgFile of [path.join(path.resolve(workspaceDir), 'package.json'), path.join(path.resolve(workspaceDir), 'backend', 'package.json')]) {
      try {
        if (fs.existsSync(pkgFile)) {
          const req = createRequire(pkgFile);
          return await import(`file:///${req.resolve(pkgName).replace(/\\/g, '/')}`);
        }
      } catch { /* next */ }
    }
  }
  return null;
}

export class DatabaseRollbackService {
  /**
   * Computes a deterministic, credential-free databaseId fingerprint from a DB config.
   */
  static computeDatabaseId(dbConfig) {
    if (!dbConfig) return { databaseId: 'unknown_db', dbType: 'unknown', dbLabel: 'Unknown', dbName: '' };

    if (dbConfig.dbType === 'sqlite') {
      const normalizedPath = path.resolve(String(dbConfig.filePath || '')).replace(/\\/g, '/').toLowerCase();
      const databaseId = crypto.createHash('sha256').update(`sqlite:${normalizedPath}`).digest('hex').slice(0, 24);
      return {
        databaseId: `sqlite_${databaseId}`,
        dbType: 'sqlite',
        dbLabel: 'SQLite',
        dbName: path.basename(normalizedPath) || 'sqlite.db',
      };
    }

    const rawUri = String(dbConfig.uri || dbConfig.url || '');
    let normalizedTarget = `${dbConfig.dbType}:${rawUri}`;
    let dbName = '';
    try {
      const parsed = new URL(rawUri);
      dbName = parsed.pathname.replace(/^\//, '') || dbConfig.dbType;
      normalizedTarget = `${dbConfig.dbType}://${parsed.hostname.toLowerCase()}:${parsed.port || 'default'}/${dbName}`;
    } catch {
      dbName = dbConfig.dbType;
    }

    const hash = crypto.createHash('sha256').update(normalizedTarget).digest('hex').slice(0, 24);
    return {
      databaseId: `${dbConfig.dbType}_${hash}`,
      dbType: dbConfig.dbType,
      dbLabel: dbConfig.dbLabel || dbConfig.dbType,
      dbName,
    };
  }

  /**
   * Resolves canonical repository identifier for strict multi-repo isolation.
   */
  static resolveRepositoryId(agent = {}) {
    if (!agent || typeof agent !== 'object') return String(agent || '');
    const raw = agent.repoUrl || agent.fullName || agent.repoName || agent.name || agent._id || agent.id || '';
    return String(raw).trim().toLowerCase().replace(/\.git$/i, '');
  }

  /**
   * Resolves primary database configs for a connected repository.
   */
  static resolveRepoDatabaseConfigs(agent = {}, overrideEnv = null) {
    const agentId = String(agent._id || agent.id || agent.agentId || '');
    const vaultEnv = agentId ? SecureSecretVault.getSecrets(agentId) : {};
    let mergedEnv = {
      ...(agent.manifest?.environment || {}),
      ...(agent.environment || {}),
      ...(vaultEnv || {}),
      ...(overrideEnv || {}),
    };
    if (!overrideEnv && (agent?.isolatedTestDb?.isolationVerified || agent?.isolatedTestDb?.enabled)) {
      const envKey = agent.isolatedTestDb.envKey || 'MONGODB_URI';
      const sandboxUri = process.env.SANDBOX_MONGODB_URI;
      const isoName = agent.isolatedTestDb.isolatedDbName;
      const ownerTag = String(agent?.userId || '').slice(-6);
      const ownerMatchesIso = !ownerTag || !isoName || isoName.startsWith(`sss_test_${ownerTag}_`);
      const targetUri = (sandboxUri && isoName && ownerMatchesIso && sandboxUri.includes(`/${isoName}`))
        ? sandboxUri
        : (agent.isolatedTestDb.isolatedUri || null);
      if (targetUri) {
        mergedEnv = {
          ...mergedEnv,
          [envKey]: targetUri,
          MONGODB_URI: targetUri,
          MONGO_URI: targetUri,
        };
      }
    }
    const workspaceDir = agent.workspaceDir || agent.manifest?.workspaceDir || null;
    const all = DatabaseStateVerifier.extractDatabaseConfigs(mergedEnv, workspaceDir);
    // Rollback targets ACID transactional/document databases (MongoDB, PostgreSQL, MySQL, SQLite)
    return all.filter(c => ['mongodb', 'postgresql', 'mysql', 'sqlite'].includes(c.dbType));
  }

  /**
   * Encodes a record into JSON-safe canonical representation preserving ObjectId, Date, Buffer.
   */
  static serializeRecord(value) {
    if (value === null || value === undefined) return value;
    if (value instanceof Date) {
      return { __s3Type: 'Date', value: value.toISOString() };
    }
    if (Buffer.isBuffer(value)) {
      return { __s3Type: 'Buffer', value: value.toString('base64') };
    }
    if (value instanceof mongoose.Types.ObjectId || (typeof value === 'object' && value._bsontype === 'ObjectId')) {
      return { __s3Type: 'ObjectId', value: value.toString() };
    }
    if (Array.isArray(value)) {
      return value.map(v => this.serializeRecord(v));
    }
    if (typeof value === 'object') {
      const out = {};
      for (const k of Object.keys(value).sort()) {
        out[k] = this.serializeRecord(value[k]);
      }
      return out;
    }
    return value;
  }

  /**
   * Decodes a serialized snapshot back into native MongoDB/SQL values for faithful restoration.
   */
  static deserializeRecord(value, { isMongo = false } = {}) {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) {
      return value.map(v => this.deserializeRecord(v, { isMongo }));
    }
    if (typeof value === 'object') {
      if (value.__s3Type === 'Date') {
        return isMongo ? new Date(value.value) : value.value;
      }
      if (value.__s3Type === 'Buffer') {
        return Buffer.from(value.value, 'base64');
      }
      if (value.__s3Type === 'ObjectId') {
        if (isMongo && mongoose.Types.ObjectId.isValid(value.value)) {
          return new mongoose.Types.ObjectId(value.value);
        }
        return value.value;
      }
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = this.deserializeRecord(v, { isMongo });
      }
      return out;
    }
    return value;
  }

  /**
   * Computes a deterministic SHA-256 hash over any encoded or live DB record.
   */
  static hashRecord(record) {
    if (record === null || record === undefined) return null;
    const canonical = this.serializeRecord(record);
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  }

  static _extractRecordId(record, pkField = '_id') {
    if (!record || typeof record !== 'object') return null;
    const raw = record[pkField] !== undefined ? record[pkField] : (record.id !== undefined ? record.id : record._id);
    if (raw === undefined || raw === null) return null;
    if (typeof raw === 'object' && raw.__s3Type === 'ObjectId') return String(raw.value);
    return String(raw);
  }

  static _toMongoFilter(pkField, recordId, originalEncoded = null) {
    const val = originalEncoded?.[pkField];
    if (val && typeof val === 'object' && val.__s3Type === 'ObjectId' && mongoose.Types.ObjectId.isValid(val.value)) {
      return { [pkField]: new mongoose.Types.ObjectId(val.value) };
    }
    if (pkField === '_id' && mongoose.Types.ObjectId.isValid(recordId)) {
      return { _id: new mongoose.Types.ObjectId(recordId) };
    }
    return { [pkField]: recordId };
  }

  /**
   * Records a single verified agent DB mutation into the persistent audit log.
   */
  static async recordTrackedOperation({
    userId = null,
    agent,
    dbConfig,
    executionId,
    scenarioId = '',
    tableName,
    primaryKeyField = '_id',
    recordId,
    operationType,
    originalValues = null,
    modifiedValues = null,
    ownershipVerified = true,
  }) {
    if (!agent || !dbConfig || !executionId || !tableName || !recordId) {
      throw new Error('Missing mandatory audit tracking fields (agent, dbConfig, executionId, tableName, recordId).');
    }

    const agentId = String(agent._id || agent.id || agent.agentId);
    const repositoryId = this.resolveRepositoryId(agent);
    const dbMeta = this.computeDatabaseId(dbConfig);

    const encOrig = originalValues !== null ? this.serializeRecord(originalValues) : null;
    const encMod = modifiedValues !== null ? this.serializeRecord(modifiedValues) : null;

    const entry = await AgentDatabaseChange.create({
      changeId: `chg_${crypto.randomUUID()}`,
      userId: userId || agent.userId || undefined,
      agentId,
      repositoryId,
      databaseId: dbMeta.databaseId,
      dbType: dbMeta.dbType,
      dbName: dbMeta.dbName,
      executionId: String(executionId),
      scenarioId: String(scenarioId || ''),
      sequenceNumber: nextSequenceNumber(),
      tableName: String(tableName),
      primaryKeyField: String(primaryKeyField),
      recordId: String(recordId),
      operationType,
      originalValues: encOrig,
      modifiedValues: encMod,
      originalHash: encOrig ? this.hashRecord(encOrig) : null,
      modifiedHash: encMod ? this.hashRecord(encMod) : null,
      ownershipVerified: Boolean(ownershipVerified),
      rollbackStatus: 'ACTIVE',
    });

    return entry;
  }

  /**
   * Snapshots target repository tables/collections BEFORE scenario execution so any
   * INSERT/UPDATE/DELETE triggered inside the sandbox is accurately captured.
   * Always closes connections immediately so the sandboxed app can freely access DB files (SQLite WAL, etc.).
   */
  static async captureExecutionBaseline({ agent, effectiveEnv = {}, workspaceDir = null, manifest = {} }) {
    const dbConfigs = this.resolveRepoDatabaseConfigs(agent, effectiveEnv);
    if (dbConfigs.length === 0) return null;
    const primaryCfg = dbConfigs[0];

    try {
      const snapshot = await this._snapshotDatabase(primaryCfg, workspaceDir, manifest);
      const dbMeta = this.computeDatabaseId(primaryCfg);
      return {
        dbConfig: primaryCfg,
        dbMeta,
        tables: snapshot,
        capturedAt: new Date(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Compares post-execution state against pre-execution baseline and records every INSERT,
   * UPDATE, and DELETE exclusively performed during that SSS Agent executionId/session.
   */
  static async recordExecutionDiff({
    baseline,
    agent,
    executionId,
    scenarioId = '',
    effectiveEnv = {},
    workspaceDir = null,
    manifest = {},
    userId = null,
  }) {
    if (!baseline || !agent || !executionId) return [];

    const dbConfigs = this.resolveRepoDatabaseConfigs(agent, effectiveEnv);
    const targetCfg = dbConfigs.find(c => this.computeDatabaseId(c).databaseId === baseline.dbMeta?.databaseId) || baseline.dbConfig;
    if (!targetCfg) return [];

    let afterTables;
    try {
      afterTables = await this._snapshotDatabase(targetCfg, workspaceDir, manifest);
    } catch {
      return [];
    }

    const agentId = String(agent._id || agent.id || agent.agentId);
    const repositoryId = this.resolveRepositoryId(agent);
    const dbMeta = baseline.dbMeta || this.computeDatabaseId(targetCfg);
    const effectiveUserId = userId || agent.userId || undefined;

    const beforeTables = baseline.tables || new Map();
    const allTableNames = new Set([...beforeTables.keys(), ...afterTables.keys()]);
    const docsToInsert = [];

    for (const tableName of allTableNames) {
      if (INTERNAL_CONTROL_COLLECTIONS.has(tableName.toLowerCase())) continue;

      const beforeEntry = beforeTables.get(tableName) || { primaryKeyField: '_id', rows: new Map() };
      const afterEntry = afterTables.get(tableName) || { primaryKeyField: beforeEntry.primaryKeyField || '_id', rows: new Map() };
      const pkField = afterEntry.primaryKeyField || beforeEntry.primaryKeyField || '_id';

      // Ignore system/seeded placeholder marker rows only when already cleaned by verifier
      for (const [recId, afterRow] of afterEntry.rows.entries()) {
        const beforeRow = beforeEntry.rows.get(recId);
        if (!beforeRow) {
          // Do not log temporary __s3Seeded markers if left over accidentally; ignore nothing else
          docsToInsert.push({
            changeId: `chg_${crypto.randomUUID()}`,
            userId: effectiveUserId,
            agentId,
            repositoryId,
            databaseId: dbMeta.databaseId,
            dbType: dbMeta.dbType,
            dbName: dbMeta.dbName,
            executionId: String(executionId),
            scenarioId: String(scenarioId || ''),
            sequenceNumber: nextSequenceNumber(),
            tableName,
            primaryKeyField: pkField,
            recordId: recId,
            operationType: 'INSERT',
            originalValues: null,
            modifiedValues: afterRow.encoded,
            originalHash: null,
            modifiedHash: afterRow.hash,
            ownershipVerified: true,
            rollbackStatus: 'ACTIVE',
          });
        } else if (beforeRow.hash !== afterRow.hash) {
          docsToInsert.push({
            changeId: `chg_${crypto.randomUUID()}`,
            userId: effectiveUserId,
            agentId,
            repositoryId,
            databaseId: dbMeta.databaseId,
            dbType: dbMeta.dbType,
            dbName: dbMeta.dbName,
            executionId: String(executionId),
            scenarioId: String(scenarioId || ''),
            sequenceNumber: nextSequenceNumber(),
            tableName,
            primaryKeyField: pkField,
            recordId: recId,
            operationType: 'UPDATE',
            originalValues: beforeRow.encoded,
            modifiedValues: afterRow.encoded,
            originalHash: beforeRow.hash,
            modifiedHash: afterRow.hash,
            ownershipVerified: true,
            rollbackStatus: 'ACTIVE',
          });
        }
      }

      for (const [recId, beforeRow] of beforeEntry.rows.entries()) {
        if (!afterEntry.rows.has(recId)) {
          // Ignore internal test-verifier auto-seeded docs that were cleaned cleanly by verifyAfterState
          if (beforeRow.encoded?.__s3Seeded === true) continue;
          docsToInsert.push({
            changeId: `chg_${crypto.randomUUID()}`,
            userId: effectiveUserId,
            agentId,
            repositoryId,
            databaseId: dbMeta.databaseId,
            dbType: dbMeta.dbType,
            dbName: dbMeta.dbName,
            executionId: String(executionId),
            scenarioId: String(scenarioId || ''),
            sequenceNumber: nextSequenceNumber(),
            tableName,
            primaryKeyField: pkField,
            recordId: recId,
            operationType: 'DELETE',
            originalValues: beforeRow.encoded,
            modifiedValues: null,
            originalHash: beforeRow.hash,
            modifiedHash: null,
            ownershipVerified: true,
            rollbackStatus: 'ACTIVE',
          });
        }
      }
    }

    if (docsToInsert.length > 0) {
      await AgentDatabaseChange.insertMany(docsToInsert);
    }

    return docsToInsert;
  }

  /**
   * Reads a lightweight encoded row snapshot map across target collections/tables.
   */
  static async _snapshotDatabase(dbConfig, workspaceDir = null, manifest = {}) {
    const result = new Map();
    const MAX_TABLES = 25;
    const MAX_ROWS_PER_TABLE = 3000;

    const modelTableHints = new Set(
      (manifest?.detectedModels || [])
        .map(m => String(m.name || '').toLowerCase())
        .filter(Boolean)
    );

    if (dbConfig.dbType === 'mongodb') {
      const conn = mongoose.createConnection(dbConfig.uri, {
        serverSelectionTimeoutMS: 3500,
        connectTimeoutMS: 3500,
      });
      try {
        await conn.asPromise();
        const cols = (await conn.db.listCollections().toArray())
          .map(c => c.name)
          .filter(name => !name.startsWith('system.') && !INTERNAL_CONTROL_COLLECTIONS.has(name.toLowerCase()));

        // Prioritize model-matched collections first
        cols.sort((a, b) => {
          const aHit = modelTableHints.has(a.toLowerCase()) || modelTableHints.has(a.toLowerCase().replace(/s$/, ''));
          const bHit = modelTableHints.has(b.toLowerCase()) || modelTableHints.has(b.toLowerCase().replace(/s$/, ''));
          return (aHit === bHit) ? 0 : (aHit ? -1 : 1);
        });

        for (const colName of cols.slice(0, MAX_TABLES)) {
          const docs = await conn.db.collection(colName).find({}).limit(MAX_ROWS_PER_TABLE).toArray();
          const rowMap = new Map();
          for (const doc of docs) {
            const id = this._extractRecordId(doc, '_id');
            if (!id) continue;
            const encoded = this.serializeRecord(doc);
            rowMap.set(id, { encoded, hash: this.hashRecord(encoded) });
          }
          result.set(colName, { primaryKeyField: '_id', rows: rowMap });
        }
      } finally {
        await conn.close().catch(() => {});
      }
      return result;
    }

    if (dbConfig.dbType === 'sqlite') {
      if (!dbConfig.filePath || !fs.existsSync(dbConfig.filePath)) return result;
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(dbConfig.filePath);
      try {
        const tbls = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
        for (const t of tbls.slice(0, MAX_TABLES)) {
          const tableName = t.name;
          if (!SAFE_IDENT_RX.test(tableName) || INTERNAL_CONTROL_COLLECTIONS.has(tableName.toLowerCase())) continue;
          const cols = db.prepare(`PRAGMA table_info("${tableName}")`).all();
          const pkCol = cols.find(c => Number(c.pk) > 0)?.name || cols.find(c => ['id', '_id'].includes(c.name.toLowerCase()))?.name || null;
          if (!pkCol || !SAFE_IDENT_RX.test(pkCol)) continue;
          const rows = db.prepare(`SELECT * FROM "${tableName}" LIMIT ${MAX_ROWS_PER_TABLE}`).all();
          const rowMap = new Map();
          for (const row of rows) {
            const id = this._extractRecordId(row, pkCol);
            if (!id) continue;
            const encoded = this.serializeRecord(row);
            rowMap.set(id, { encoded, hash: this.hashRecord(encoded) });
          }
          result.set(tableName, { primaryKeyField: pkCol, rows: rowMap });
        }
      } finally {
        db.close();
      }
      return result;
    }

    if (dbConfig.dbType === 'postgresql') {
      const pgMod = await loadOptionalDriver('pg', workspaceDir);
      if (!pgMod) return result;
      const ClientCtor = pgMod.Client || pgMod.default?.Client;
      const client = new ClientCtor({ connectionString: dbConfig.uri, connectionTimeoutMillis: 3500 });
      await client.connect();
      try {
        const tblRes = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
        for (const r of tblRes.rows.slice(0, MAX_TABLES)) {
          const tableName = r.tablename;
          if (!SAFE_IDENT_RX.test(tableName) || INTERNAL_CONTROL_COLLECTIONS.has(tableName.toLowerCase())) continue;
          const pkRes = await client.query(
            `SELECT kcu.column_name FROM information_schema.table_constraints tc
             JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
             WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public' AND tc.table_name = $1`,
            [tableName]
          );
          let pkCol = pkRes.rows[0]?.column_name;
          if (!pkCol) {
            const cRes = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1", [tableName]);
            pkCol = cRes.rows.find(c => ['id', '_id'].includes(c.column_name.toLowerCase()))?.column_name || null;
          }
          if (!pkCol || !SAFE_IDENT_RX.test(pkCol)) continue;
          const rowsRes = await client.query(`SELECT * FROM "${tableName}" LIMIT ${MAX_ROWS_PER_TABLE}`);
          const rowMap = new Map();
          for (const row of rowsRes.rows) {
            const id = this._extractRecordId(row, pkCol);
            if (!id) continue;
            const encoded = this.serializeRecord(row);
            rowMap.set(id, { encoded, hash: this.hashRecord(encoded) });
          }
          result.set(tableName, { primaryKeyField: pkCol, rows: rowMap });
        }
      } finally {
        await client.end().catch(() => {});
      }
      return result;
    }

    if (dbConfig.dbType === 'mysql') {
      const mysqlMod = await loadOptionalDriver('mysql2/promise', workspaceDir);
      if (!mysqlMod) return result;
      const createConn = mysqlMod.createConnection || mysqlMod.default?.createConnection;
      const client = await createConn({ uri: dbConfig.uri, connectTimeout: 3500 });
      try {
        const [tblRows] = await client.query('SHOW TABLES');
        for (const tr of tblRows.slice(0, MAX_TABLES)) {
          const tableName = String(Object.values(tr)[0]);
          if (!SAFE_IDENT_RX.test(tableName) || INTERNAL_CONTROL_COLLECTIONS.has(tableName.toLowerCase())) continue;
          const [colRows] = await client.query(`SHOW COLUMNS FROM \`${tableName}\``);
          const pkCol = colRows.find(c => c.Key === 'PRI')?.Field || colRows.find(c => ['id', '_id'].includes(c.Field.toLowerCase()))?.Field || null;
          if (!pkCol || !SAFE_IDENT_RX.test(pkCol)) continue;
          const [rows] = await client.query(`SELECT * FROM \`${tableName}\` LIMIT ${MAX_ROWS_PER_TABLE}`);
          const rowMap = new Map();
          for (const row of rows) {
            const id = this._extractRecordId(row, pkCol);
            if (!id) continue;
            const encoded = this.serializeRecord(row);
            rowMap.set(id, { encoded, hash: this.hashRecord(encoded) });
          }
          result.set(tableName, { primaryKeyField: pkCol, rows: rowMap });
        }
      } finally {
        await client.end().catch(() => {});
      }
      return result;
    }

    return result;
  }

  /**
   * Returns summary + list of tracked database changes scoped strictly to one connected repository.
   */
  static async getTrackedChangesSummary(agentIdOrDoc, { userId = null, overrideEnv = null } = {}) {
    const agent = typeof agentIdOrDoc === 'object' && agentIdOrDoc !== null
      ? agentIdOrDoc
      : await Agent.findById(agentIdOrDoc).lean();
    if (!agent) {
      throw new Error('Connected repository/agent not found.');
    }

    const resolvedAgentId = String(agent._id || agent.id || agent.agentId);
    const repositoryId = this.resolveRepositoryId(agent);
    const dbConfigs = this.resolveRepoDatabaseConfigs(agent, overrideEnv);
    const validDbIds = new Set(dbConfigs.map(c => this.computeDatabaseId(c).databaseId));
    const primaryDbSummary = dbConfigs[0] ? this.computeDatabaseId(dbConfigs[0]) : null;

    const query = {
      agentId: resolvedAgentId,
      repositoryId,
    };
    if (userId) {
      query.$or = [{ userId }, { userId: { $exists: false } }, { userId: null }];
    }

    const allChanges = await AgentDatabaseChange.find(query)
      .sort({ createdAt: -1, sequenceNumber: -1 })
      .limit(300)
      .lean();

    const activeEligible = [];
    let unverifiedCount = 0;
    let rolledBackCount = 0;
    let conflictCount = 0;

    for (const ch of allChanges) {
      if (ch.rollbackStatus === 'ROLLED_BACK') {
        rolledBackCount++;
      } else if (ch.rollbackStatus === 'CONFLICT_SKIPPED') {
        conflictCount++;
      } else if (ch.rollbackStatus === 'UNVERIFIED_SKIPPED' || !ch.ownershipVerified) {
        unverifiedCount++;
      } else if (ch.rollbackStatus === 'ACTIVE') {
        const dbMatches = validDbIds.size === 0 || validDbIds.has(ch.databaseId);
        if (dbMatches && ch.executionId && ch.databaseId) {
          activeEligible.push(ch);
        } else {
          unverifiedCount++;
        }
      }
    }

    const breakdown = {
      INSERT: activeEligible.filter(c => c.operationType === 'INSERT').length,
      UPDATE: activeEligible.filter(c => c.operationType === 'UPDATE').length,
      DELETE: activeEligible.filter(c => c.operationType === 'DELETE').length,
    };

    return {
      agentId: resolvedAgentId,
      repositoryId,
      repoName: agent.fullName || agent.name || 'Connected Repository',
      databaseSummary: primaryDbSummary,
      eligibleCount: activeEligible.length,
      totalTracked: allChanges.length,
      breakdown,
      rolledBackCount,
      conflictCount,
      unverifiedCount,
      changes: allChanges.slice(0, 100).map(ch => ({
        changeId: ch.changeId,
        executionId: ch.executionId,
        scenarioId: ch.scenarioId,
        tableName: ch.tableName,
        primaryKeyField: ch.primaryKeyField,
        recordId: ch.recordId,
        operationType: ch.operationType,
        dbType: ch.dbType,
        dbName: ch.dbName,
        ownershipVerified: Boolean(ch.ownershipVerified),
        rollbackStatus: ch.rollbackStatus,
        rollbackDetails: ch.rollbackDetails || '',
        createdAt: ch.createdAt,
        rolledBackAt: ch.rolledBackAt || null,
      })),
    };
  }

  /**
   * Executes transactional reverse-chronological rollback ONLY for verified SSS Agent changes
   * belonging to the selected connected repository and its current database.
   */
  static async rollbackAgentChanges(agentIdOrDoc, {
    userId = null,
    overrideEnv = null,
    _testInjectErrorAfterOps = null,
  } = {}) {
    const agent = typeof agentIdOrDoc === 'object' && agentIdOrDoc !== null
      ? agentIdOrDoc
      : await Agent.findById(agentIdOrDoc).lean();

    if (!agent) {
      throw new Error('Connected repository/agent not found.');
    }

    const resolvedAgentId = String(agent._id || agent.id || agent.agentId);
    const repositoryId = this.resolveRepositoryId(agent);
    const dbConfigs = this.resolveRepoDatabaseConfigs(agent, overrideEnv);
    const configByDbId = new Map(dbConfigs.map(c => [this.computeDatabaseId(c).databaseId, c]));

    const query = {
      agentId: resolvedAgentId,
      repositoryId,
      rollbackStatus: 'ACTIVE',
    };
    if (userId) {
      query.$or = [{ userId }, { userId: { $exists: false } }, { userId: null }];
    }

    // Reverse chronological order strictly enforced!
    const candidates = await AgentDatabaseChange.find(query)
      .sort({ createdAt: -1, sequenceNumber: -1 })
      .lean();

    const summary = {
      deletedCount: 0,
      restoredCount: 0,
      skippedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      totalProcessed: candidates.length,
      transactionCommitted: true,
    };

    if (candidates.length === 0) {
      return {
        success: true,
        summary,
        conflicts: [],
        details: [],
        message: 'No eligible SSS Agent database changes found for this repository.',
      };
    }

    const rollbackBatchId = `rb_${crypto.randomUUID()}`;
    const conflicts = [];
    const details = [];
    const auditUpdates = [];

    // 1. Segregate unverified or out-of-scope entries BEFORE touching any DB
    const verifiedByDbId = new Map();
    for (const ch of candidates) {
      const hasStrictOwnership = Boolean(
        ch.ownershipVerified === true &&
        ch.agentId === resolvedAgentId &&
        ch.repositoryId === repositoryId &&
        ch.databaseId &&
        ch.executionId
      );

      if (!hasStrictOwnership) {
        summary.skippedCount++;
        const reason = 'Skipped automatically: ownership of historical change could not be reliably verified.';
        auditUpdates.push({
          changeId: ch.changeId,
          rollbackStatus: 'UNVERIFIED_SKIPPED',
          rollbackDetails: reason,
          rollbackBatchId,
        });
        details.push({ changeId: ch.changeId, tableName: ch.tableName, recordId: ch.recordId, action: 'UNVERIFIED_SKIPPED', reason });
        continue;
      }

      if (!configByDbId.has(ch.databaseId)) {
        summary.skippedCount++;
        const reason = `Skipped: audit databaseId (${ch.databaseId}) does not match the currently connected repository database.`;
        details.push({ changeId: ch.changeId, tableName: ch.tableName, recordId: ch.recordId, action: 'SKIPPED_DB_MISMATCH', reason });
        continue;
      }

      if (!verifiedByDbId.has(ch.databaseId)) verifiedByDbId.set(ch.databaseId, []);
      verifiedByDbId.get(ch.databaseId).push(ch);
    }

    // 2. Execute transactional rollback per matched database in strict reverse chronological order
    for (const [databaseId, entries] of verifiedByDbId.entries()) {
      const dbConfig = configByDbId.get(databaseId);
      const batchResult = await this._runTransactionalDbRollback({
        dbConfig,
        entries,
        workspaceDir: agent.workspaceDir || null,
        rollbackBatchId,
        _testInjectErrorAfterOps,
      });

      if (!batchResult.transactionCommitted) {
        summary.transactionCommitted = false;
        summary.failedCount += entries.length;
        // Abort cleanly without falsely marking target changes as ROLLED_BACK
        return {
          success: false,
          error: batchResult.error || 'Database transaction rolled back safely due to an execution error.',
          summary,
          conflicts,
          details: [...details, ...batchResult.details],
        };
      }

      summary.deletedCount += batchResult.deletedCount;
      summary.restoredCount += batchResult.restoredCount;
      summary.skippedCount += batchResult.skippedCount;
      summary.conflictCount += batchResult.conflictCount;
      conflicts.push(...batchResult.conflicts);
      details.push(...batchResult.details);
      auditUpdates.push(...batchResult.auditUpdates);
    }

    // 3. Persist audit status updates ONLY AFTER target DB transaction(s) succeeded cleanly
    const now = new Date();
    for (const upd of auditUpdates) {
      await AgentDatabaseChange.updateOne(
        { changeId: upd.changeId },
        {
          $set: {
            rollbackStatus: upd.rollbackStatus,
            rollbackDetails: upd.rollbackDetails,
            rollbackBatchId: upd.rollbackBatchId,
            rolledBackAt: upd.rollbackStatus === 'ROLLED_BACK' ? now : null,
          },
        }
      );
    }

    return {
      success: true,
      rollbackBatchId,
      summary,
      conflicts,
      details,
    };
  }

  /**
   * Runs single-database ACID transactional rollback in strict reverse chronological order.
   * Detects external conflicts using content hashes and preserves conflicted rows untouched.
   */
  static async _runTransactionalDbRollback({
    dbConfig,
    entries,
    workspaceDir = null,
    rollbackBatchId,
    _testInjectErrorAfterOps = null,
  }) {
    const out = {
      transactionCommitted: false,
      deletedCount: 0,
      restoredCount: 0,
      skippedCount: 0,
      conflictCount: 0,
      conflicts: [],
      details: [],
      auditUpdates: [],
      error: null,
    };

    const taintedRecordKeys = new Set();

    const processSingleEntry = async (entry, opsApi, opIndex) => {
      if (_testInjectErrorAfterOps && opIndex >= _testInjectErrorAfterOps) {
        throw new Error('Simulated mid-transaction rollback failure');
      }

      const keySig = `${entry.tableName}:${entry.recordId}`;
      if (taintedRecordKeys.has(keySig)) {
        out.conflictCount++;
        const reason = 'Conflict detected on newer operation for this same record; preserving external modifications.';
        out.conflicts.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, operationType: entry.operationType, reason });
        out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'CONFLICT_SKIPPED', reason });
        out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'CONFLICT_SKIPPED', rollbackDetails: reason, rollbackBatchId });
        return;
      }

      const currentRow = await opsApi.findById(entry.tableName, entry.primaryKeyField, entry.recordId, entry.originalValues || entry.modifiedValues);
      const currentHash = currentRow ? this.hashRecord(currentRow) : null;

      if (entry.operationType === 'INSERT') {
        if (!currentRow) {
          out.skippedCount++;
          const reason = 'Inserted record already removed from database (idempotent skip).';
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'ALREADY_ABSENT', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'ROLLED_BACK', rollbackDetails: reason, rollbackBatchId });
          return;
        }
        if (currentHash !== entry.modifiedHash) {
          taintedRecordKeys.add(keySig);
          out.conflictCount++;
          const reason = 'Conflict: record inserted by SSS Agent was subsequently modified by another user or service. Preserving current record.';
          out.conflicts.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, operationType: 'INSERT', reason });
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'CONFLICT_SKIPPED', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'CONFLICT_SKIPPED', rollbackDetails: reason, rollbackBatchId });
          return;
        }
        await opsApi.deleteById(entry.tableName, entry.primaryKeyField, entry.recordId, entry.modifiedValues);
        out.deletedCount++;
        const reason = 'Deleted record inserted by SSS Agent.';
        out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'DELETED', reason });
        out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'ROLLED_BACK', rollbackDetails: reason, rollbackBatchId });
        return;
      }

      if (entry.operationType === 'UPDATE') {
        if (!currentRow) {
          taintedRecordKeys.add(keySig);
          out.conflictCount++;
          const reason = 'Conflict: record updated by SSS Agent was subsequently deleted by another user or service. Cannot restore safely.';
          out.conflicts.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, operationType: 'UPDATE', reason });
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'CONFLICT_SKIPPED', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'CONFLICT_SKIPPED', rollbackDetails: reason, rollbackBatchId });
          return;
        }
        if (currentHash === entry.originalHash) {
          out.skippedCount++;
          const reason = 'Record already matches original pre-agent state (idempotent skip).';
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'ALREADY_RESTORED', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'ROLLED_BACK', rollbackDetails: reason, rollbackBatchId });
          return;
        }
        if (currentHash !== entry.modifiedHash) {
          taintedRecordKeys.add(keySig);
          out.conflictCount++;
          const reason = 'Conflict: record updated by SSS Agent was subsequently modified externally. Preserving external changes.';
          out.conflicts.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, operationType: 'UPDATE', reason });
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'CONFLICT_SKIPPED', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'CONFLICT_SKIPPED', rollbackDetails: reason, rollbackBatchId });
          return;
        }
        await opsApi.restoreUpdated(entry.tableName, entry.primaryKeyField, entry.recordId, entry.originalValues);
        out.restoredCount++;
        const reason = 'Restored original field values before SSS Agent update.';
        out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'RESTORED_UPDATE', reason });
        out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'ROLLED_BACK', rollbackDetails: reason, rollbackBatchId });
        return;
      }

      if (entry.operationType === 'DELETE') {
        if (currentRow) {
          if (currentHash === entry.originalHash) {
            out.skippedCount++;
            const reason = 'Deleted record already present with original values (idempotent skip).';
            out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'ALREADY_PRESENT', reason });
            out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'ROLLED_BACK', rollbackDetails: reason, rollbackBatchId });
            return;
          }
          taintedRecordKeys.add(keySig);
          out.conflictCount++;
          const reason = 'Conflict: a different record with the same ID now exists in database. Preserving existing data.';
          out.conflicts.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, operationType: 'DELETE', reason });
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'CONFLICT_SKIPPED', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'CONFLICT_SKIPPED', rollbackDetails: reason, rollbackBatchId });
          return;
        }

        const insertAttempt = await opsApi.restoreDeleted(entry.tableName, entry.primaryKeyField, entry.originalValues);
        if (insertAttempt?.uniqueConflict) {
          taintedRecordKeys.add(keySig);
          out.conflictCount++;
          const reason = `Conflict: restoring deleted record conflicted with an existing unique record (${insertAttempt.conflictDetail || 'unique constraint'}). Preserving existing data.`;
          out.conflicts.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, operationType: 'DELETE', reason });
          out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'CONFLICT_SKIPPED', reason });
          out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'CONFLICT_SKIPPED', rollbackDetails: reason, rollbackBatchId });
          return;
        }

        out.restoredCount++;
        const reason = 'Restored record deleted by SSS Agent.';
        out.details.push({ changeId: entry.changeId, tableName: entry.tableName, recordId: entry.recordId, action: 'RESTORED_DELETE', reason });
        out.auditUpdates.push({ changeId: entry.changeId, rollbackStatus: 'ROLLED_BACK', rollbackDetails: reason, rollbackBatchId });
      }
    };

    try {
      if (dbConfig.dbType === 'mongodb') {
        const conn = mongoose.createConnection(dbConfig.uri, {
          serverSelectionTimeoutMS: 5000,
          connectTimeoutMS: 5000,
        });
        try {
          await conn.asPromise();
          const session = await conn.startSession();
          try {
            await session.withTransaction(async () => {
              // Reset accumulators in case MongoDB driver retries transient transaction error
              out.deletedCount = 0;
              out.restoredCount = 0;
              out.skippedCount = 0;
              out.conflictCount = 0;
              out.conflicts = [];
              out.details = [];
              out.auditUpdates = [];
              taintedRecordKeys.clear();

              const opsApi = {
                findById: async (colName, pkField, recId, sample) => {
                  const filter = this._toMongoFilter(pkField, recId, sample);
                  return conn.db.collection(colName).findOne(filter, { session });
                },
                deleteById: async (colName, pkField, recId, sample) => {
                  const filter = this._toMongoFilter(pkField, recId, sample);
                  await conn.db.collection(colName).deleteOne(filter, { session });
                },
                restoreUpdated: async (colName, pkField, recId, originalEncoded) => {
                  const filter = this._toMongoFilter(pkField, recId, originalEncoded);
                  const restoredDoc = this.deserializeRecord(originalEncoded, { isMongo: true });
                  await conn.db.collection(colName).replaceOne(filter, restoredDoc, { session });
                },
                restoreDeleted: async (colName, pkField, originalEncoded) => {
                  const restoredDoc = this.deserializeRecord(originalEncoded, { isMongo: true });
                  try {
                    await conn.db.collection(colName).insertOne(restoredDoc, { session });
                    return { ok: true };
                  } catch (err) {
                    if (err?.code === 11000) {
                      return { uniqueConflict: true, conflictDetail: err.message };
                    }
                    throw err;
                  }
                },
              };

              for (let i = 0; i < entries.length; i++) {
                await processSingleEntry(entries[i], opsApi, i);
              }
            });
            out.transactionCommitted = true;
          } finally {
            await session.endSession().catch(() => {});
          }
        } finally {
          await conn.close().catch(() => {});
        }
        return out;
      }

      if (dbConfig.dbType === 'sqlite') {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(dbConfig.filePath);
        try {
          db.exec('BEGIN IMMEDIATE');
          try {
            const opsApi = {
              findById: async (tbl, pkCol, recId) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                return db.prepare(`SELECT * FROM "${tbl}" WHERE CAST("${pkCol}" AS TEXT) = ?`).get(String(recId)) || null;
              },
              deleteById: async (tbl, pkCol, recId) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                db.prepare(`DELETE FROM "${tbl}" WHERE CAST("${pkCol}" AS TEXT) = ?`).run(String(recId));
              },
              restoreUpdated: async (tbl, pkCol, recId, originalEncoded) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const decoded = this.deserializeRecord(originalEncoded);
                const cols = Object.keys(decoded).filter(c => c !== pkCol && SAFE_IDENT_RX.test(c));
                const setClause = cols.map(c => `"${c}" = ?`).join(', ');
                const vals = cols.map(c => decoded[c]);
                db.prepare(`UPDATE "${tbl}" SET ${setClause} WHERE CAST("${pkCol}" AS TEXT) = ?`).run(...vals, String(recId));
              },
              restoreDeleted: async (tbl, pkCol, originalEncoded) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const decoded = this.deserializeRecord(originalEncoded);
                const cols = Object.keys(decoded).filter(c => SAFE_IDENT_RX.test(c));
                const colSql = cols.map(c => `"${c}"`).join(', ');
                const placeholders = cols.map(() => '?').join(', ');
                const vals = cols.map(c => decoded[c]);
                try {
                  db.prepare(`INSERT INTO "${tbl}" (${colSql}) VALUES (${placeholders})`).run(...vals);
                  return { ok: true };
                } catch (err) {
                  if (/UNIQUE constraint failed/i.test(err.message || '')) {
                    return { uniqueConflict: true, conflictDetail: err.message };
                  }
                  throw err;
                }
              },
            };

            for (let i = 0; i < entries.length; i++) {
              await processSingleEntry(entries[i], opsApi, i);
            }
            db.exec('COMMIT');
            out.transactionCommitted = true;
          } catch (txErr) {
            try { db.exec('ROLLBACK'); } catch { /* ignore */ }
            throw txErr;
          }
        } finally {
          db.close();
        }
        return out;
      }

      if (dbConfig.dbType === 'postgresql') {
        const pgMod = await loadOptionalDriver('pg', workspaceDir);
        if (!pgMod) throw new Error('PostgreSQL driver ("pg") is not available.');
        const ClientCtor = pgMod.Client || pgMod.default?.Client;
        const client = new ClientCtor({ connectionString: dbConfig.uri, connectionTimeoutMillis: 4500 });
        await client.connect();
        try {
          await client.query('BEGIN');
          try {
            const opsApi = {
              findById: async (tbl, pkCol, recId) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const r = await client.query(`SELECT * FROM "${tbl}" WHERE CAST("${pkCol}" AS TEXT) = $1`, [String(recId)]);
                return r.rows[0] || null;
              },
              deleteById: async (tbl, pkCol, recId) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                await client.query(`DELETE FROM "${tbl}" WHERE CAST("${pkCol}" AS TEXT) = $1`, [String(recId)]);
              },
              restoreUpdated: async (tbl, pkCol, recId, originalEncoded) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const decoded = this.deserializeRecord(originalEncoded);
                const cols = Object.keys(decoded).filter(c => c !== pkCol && SAFE_IDENT_RX.test(c));
                const setClause = cols.map((c, idx) => `"${c}" = $${idx + 1}`).join(', ');
                const vals = cols.map(c => decoded[c]);
                await client.query(`UPDATE "${tbl}" SET ${setClause} WHERE CAST("${pkCol}" AS TEXT) = $${cols.length + 1}`, [...vals, String(recId)]);
              },
              restoreDeleted: async (tbl, pkCol, originalEncoded) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const decoded = this.deserializeRecord(originalEncoded);
                const cols = Object.keys(decoded).filter(c => SAFE_IDENT_RX.test(c));
                const colSql = cols.map(c => `"${c}"`).join(', ');
                const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
                const vals = cols.map(c => decoded[c]);
                try {
                  await client.query('SAVEPOINT sp_restore');
                  await client.query(`INSERT INTO "${tbl}" (${colSql}) VALUES (${placeholders})`, vals);
                  await client.query('RELEASE SAVEPOINT sp_restore');
                  return { ok: true };
                } catch (err) {
                  await client.query('ROLLBACK TO SAVEPOINT sp_restore').catch(() => {});
                  if (err?.code === '23505') {
                    return { uniqueConflict: true, conflictDetail: err.message };
                  }
                  throw err;
                }
              },
            };

            for (let i = 0; i < entries.length; i++) {
              await processSingleEntry(entries[i], opsApi, i);
            }
            await client.query('COMMIT');
            out.transactionCommitted = true;
          } catch (txErr) {
            await client.query('ROLLBACK').catch(() => {});
            throw txErr;
          }
        } finally {
          await client.end().catch(() => {});
        }
        return out;
      }

      if (dbConfig.dbType === 'mysql') {
        const mysqlMod = await loadOptionalDriver('mysql2/promise', workspaceDir);
        if (!mysqlMod) throw new Error('MySQL driver ("mysql2/promise") is not available.');
        const createConn = mysqlMod.createConnection || mysqlMod.default?.createConnection;
        const client = await createConn({ uri: dbConfig.uri, connectTimeout: 4500 });
        try {
          await client.beginTransaction();
          try {
            const opsApi = {
              findById: async (tbl, pkCol, recId) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const [rows] = await client.query(`SELECT * FROM \`${tbl}\` WHERE CAST(\`${pkCol}\` AS CHAR) = ?`, [String(recId)]);
                return rows[0] || null;
              },
              deleteById: async (tbl, pkCol, recId) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                await client.query(`DELETE FROM \`${tbl}\` WHERE CAST(\`${pkCol}\` AS CHAR) = ?`, [String(recId)]);
              },
              restoreUpdated: async (tbl, pkCol, recId, originalEncoded) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const decoded = this.deserializeRecord(originalEncoded);
                const cols = Object.keys(decoded).filter(c => c !== pkCol && SAFE_IDENT_RX.test(c));
                const setClause = cols.map(c => `\`${c}\` = ?`).join(', ');
                const vals = cols.map(c => decoded[c]);
                await client.query(`UPDATE \`${tbl}\` SET ${setClause} WHERE CAST(\`${pkCol}\` AS CHAR) = ?`, [...vals, String(recId)]);
              },
              restoreDeleted: async (tbl, pkCol, originalEncoded) => {
                if (!SAFE_IDENT_RX.test(tbl) || !SAFE_IDENT_RX.test(pkCol)) throw new Error(`Unsafe identifier ${tbl}.${pkCol}`);
                const decoded = this.deserializeRecord(originalEncoded);
                const cols = Object.keys(decoded).filter(c => SAFE_IDENT_RX.test(c));
                const colSql = cols.map(c => `\`${c}\``).join(', ');
                const placeholders = cols.map(() => '?').join(', ');
                const vals = cols.map(c => decoded[c]);
                try {
                  await client.query(`INSERT INTO \`${tbl}\` (${colSql}) VALUES (${placeholders})`, vals);
                  return { ok: true };
                } catch (err) {
                  if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
                    return { uniqueConflict: true, conflictDetail: err.message };
                  }
                  throw err;
                }
              },
            };

            for (let i = 0; i < entries.length; i++) {
              await processSingleEntry(entries[i], opsApi, i);
            }
            await client.commit();
            out.transactionCommitted = true;
          } catch (txErr) {
            await client.rollback().catch(() => {});
            throw txErr;
          }
        } finally {
          await client.end().catch(() => {});
        }
        return out;
      }

      throw new Error(`Transactional rollback not implemented for database engine: ${dbConfig.dbType}`);
    } catch (err) {
      out.transactionCommitted = false;
      out.deletedCount = 0;
      out.restoredCount = 0;
      out.error = err.message || 'Rollback transaction failed and was safely aborted.';
      out.details.push({ action: 'TRANSACTION_ABORTED', reason: out.error });
      return out;
    }
  }
}

export default DatabaseRollbackService;
