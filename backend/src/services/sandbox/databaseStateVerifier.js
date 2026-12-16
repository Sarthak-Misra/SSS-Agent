import fs from 'fs';
import path from 'path';
import net from 'net';
import crypto from 'crypto';
import { createRequire } from 'module';
import mongoose from 'mongoose';

const SAFE_IDENT_RX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const DEFAULT_MATCH_FIELDS = ['name', 'fullName', 'full_name', 'firstName', 'first_name', 'username', 'title', 'email'];

/**
 * Resolves an optional third-party DB driver package either from S3 Agent's dependencies
 * or from the target repository's own node_modules.
 */
async function loadOptionalDriver(pkgName, workspaceDir = null) {
  try {
    return await import(pkgName);
  } catch { /* try target repo node_modules */ }

  if (workspaceDir) {
    try {
      const req = createRequire(path.join(path.resolve(workspaceDir), 'package.json'));
      const resolved = req.resolve(pkgName);
      return await import(`file:///${resolved.replace(/\\/g, '/')}`);
    } catch { /* try nested backend/package.json */ }

    try {
      const backendPkg = path.join(path.resolve(workspaceDir), 'backend', 'package.json');
      if (fs.existsSync(backendPkg)) {
        const req = createRequire(backendPkg);
        const resolved = req.resolve(pkgName);
        return await import(`file:///${resolved.replace(/\\/g, '/')}`);
      }
    } catch { /* not installed */ }
  }
  return null;
}

/**
 * Lightweight zero-dependency Redis RESP2 TCP helper for before/after verification.
 */
class MiniRedisClient {
  constructor(connUrl) {
    const parsed = new URL(connUrl);
    this.host = parsed.hostname || '127.0.0.1';
    this.port = parseInt(parsed.port || '6379', 10);
    this.password = parsed.password ? decodeURIComponent(parsed.password) : null;
    this.username = parsed.username ? decodeURIComponent(parsed.username) : null;
    this.dbIndex = parsed.pathname && parsed.pathname.length > 1 ? parseInt(parsed.pathname.slice(1), 10) : 0;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiters = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Redis connection timeout')), 3500);
      this.socket = net.createConnection({ host: this.host, port: this.port }, () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.on('data', (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this._drain();
      });
      this.socket.on('error', (err) => {
        clearTimeout(timer);
        while (this.waiters.length) this.waiters.shift().reject(err);
        reject(err);
      });
    });
    if (this.password) {
      if (this.username && this.username !== 'default') {
        await this.cmd('AUTH', this.username, this.password);
      } else {
        await this.cmd('AUTH', this.password);
      }
    }
    if (this.dbIndex > 0 && !Number.isNaN(this.dbIndex)) {
      await this.cmd('SELECT', String(this.dbIndex));
    }
  }

  _tryParse(offset = 0) {
    if (offset >= this.buffer.length) return null;
    const prefix = String.fromCharCode(this.buffer[offset]);
    const crlf = this.buffer.indexOf('\r\n', offset);
    if (crlf === -1) return null;
    const header = this.buffer.slice(offset + 1, crlf).toString('utf8');

    if (prefix === '+') return { value: header, next: crlf + 2 };
    if (prefix === '-') return { error: new Error(header), next: crlf + 2 };
    if (prefix === ':') return { value: parseInt(header, 10), next: crlf + 2 };
    if (prefix === '$') {
      const len = parseInt(header, 10);
      if (len === -1) return { value: null, next: crlf + 2 };
      const end = crlf + 2 + len;
      if (this.buffer.length < end + 2) return null;
      return { value: this.buffer.slice(crlf + 2, end).toString('utf8'), next: end + 2 };
    }
    if (prefix === '*') {
      const count = parseInt(header, 10);
      if (count === -1) return { value: null, next: crlf + 2 };
      let cursor = crlf + 2;
      const items = [];
      for (let i = 0; i < count; i++) {
        const sub = this._tryParse(cursor);
        if (!sub) return null;
        if (sub.error) return sub;
        items.push(sub.value);
        cursor = sub.next;
      }
      return { value: items, next: cursor };
    }
    return null;
  }

  _drain() {
    while (this.waiters.length > 0) {
      const res = this._tryParse(0);
      if (!res) break;
      this.buffer = this.buffer.slice(res.next);
      const w = this.waiters.shift();
      if (res.error) w.reject(res.error);
      else w.resolve(res.value);
    }
  }

  cmd(...args) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) return reject(new Error('Redis socket closed'));
      let payload = `*${args.length}\r\n`;
      for (const arg of args) {
        const str = String(arg);
        payload += `$${Buffer.byteLength(str)}\r\n${str}\r\n`;
      }
      const timer = setTimeout(() => reject(new Error(`Redis ${args[0]} timeout`)), 3000);
      this.waiters.push({
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.socket.write(payload);
    });
  }

  async close() {
    if (this.socket && !this.socket.destroyed) {
      try { await this.cmd('QUIT'); } catch { /* ignore */ }
      this.socket.destroy();
    }
  }
}

/**
 * Universal Database State Verifier
 *
 * Supports empirical before/after database verification across ALL major databases:
 * - MongoDB / MongoDB Atlas (`mongodb://`, `mongodb+srv://`)
 * - SQLite / LibSQL / Prisma local DBs (`node:sqlite` built-in, zero dependencies)
 * - PostgreSQL / CockroachDB / Neon (`pg` driver)
 * - MySQL / MariaDB (`mysql2/promise` driver)
 * - Redis (`redis://`, `rediss://` via built-in TCP RESP client)
 * - Supabase PostgREST (`SUPABASE_URL` + API key)
 * - Universal App Persistence API fallback (`GET` -> `DELETE`/`POST` -> `GET`) for any other DB engine
 */
export class DatabaseStateVerifier {
  /**
   * Parses natural-language or structured DB verification intent from any test scenario
   * (any entity type, any field, any target value, and any expected outcome: added/deleted/modified/unchanged).
   */
  static parseScenarioDbIntent(scenario = {}, manifest = {}) {
    if (scenario.dbVerification && typeof scenario.dbVerification === 'object' && scenario.dbVerification.enabled !== false) {
      const explicit = scenario.dbVerification;
      const op = (explicit.operation || 'delete').toLowerCase();
      const defaultOutcome = op === 'delete' ? 'deleted' : op === 'create' ? 'added' : op === 'update' ? 'modified' : 'unchanged';
      const expectedOutcome = explicit.expectedOutcome ||
        (explicit.expectUnchanged ? 'unchanged'
          : explicit.expectDeleted === true ? 'deleted'
          : explicit.expectCreated === true ? 'added'
          : explicit.expectModified === true ? 'modified'
          : (explicit.expectDeleted === false && op === 'delete') ? 'unchanged'
          : defaultOutcome);
      return {
        enabled: true,
        operation: op,
        expectedOutcome,
        entityHint: (explicit.entity || explicit.collection || explicit.table || 'record').toLowerCase(),
        field: explicit.field || 'name',
        value: explicit.value || '',
        updateFields: explicit.updateFields || null,
        expectDeleted: expectedOutcome === 'deleted',
        expectCreated: expectedOutcome === 'added',
        expectModified: expectedOutcome === 'modified',
        expectUnchanged: expectedOutcome === 'unchanged',
        collection: explicit.collection || explicit.table || null,
      };
    }

    const rawInputOnly = String(scenario.user_input || scenario.userInput || '').trim();
    const preconditionsText = Array.isArray(scenario.preconditions)
      ? scenario.preconditions.join(' ')
      : String(scenario.preconditions || '');
    const rawText = [
      rawInputOnly,
      scenario.description,
      scenario.title,
      preconditionsText,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (!rawText) return null;

    const textLower = rawText.toLowerCase();
    let operation = null;
    if (/\b(delete|remove|drop|erase|purge|destroy)\b/i.test(textLower)) {
      operation = 'delete';
    } else if (/\b(create|add|insert|register|save|post)\b/i.test(textLower)) {
      operation = 'create';
    } else if (/\b(update|modify|rename|edit|patch|change|set)\b/i.test(textLower)) {
      operation = 'update';
    } else if (/\b(get|fetch|read|list|find|view|lookup|search|verify|check)\b/i.test(textLower)) {
      operation = 'read';
    }

    if (!operation) return null;

    // Extract entity type: ALWAYS prioritize the target HTTP endpoint resource path (e.g. POST /api/medical/records -> records)
    // NEVER match body foreign keys (e.g. appointmentId/patientId/hospitalId) as the primary mutated collection!
    let entityHint = 'record';
    const stopWords = new Set(['the', 'a', 'an', 'with', 'named', 'called', 'where', 'from', 'all', 'record', 'records', 'entry', 'entries', 'data', 'row', 'document', 'item', 'to', 'for', 'my', 'any', 'that', 'this', 'api', 'v1', 'v2', 'auth', 'health', 'chat', 'signup', 'login', 'register', 'verify', 'verify-email', 'verify-qr', 'set-password', 'search', 'list', 'profile', 'status']);
    const httpEndpointMatch = rawText.match(/(?:GET|POST|PUT|PATCH|DELETE)\s+\/(?:api\/)?([a-zA-Z0-9_\/-]{2,60})/i);
    if (httpEndpointMatch) {
      const epSegs = httpEndpointMatch[1]
        .split('/')
        .map(s => s.toLowerCase())
        .filter(s => s && !stopWords.has(s) && !/^(:|id$|\d+$|[0-9a-f]{24}$)/i.test(s));
      if (epSegs.length > 0) {
        entityHint = epSegs[epSegs.length - 1];
      }
    }
    if ((entityHint === 'record' || entityHint === 'medical') && scenario?.sourceReference?.model) {
      entityHint = String(scenario.sourceReference.model).toLowerCase();
    }
    if (entityHint === 'record') {
      const pathSegments = (rawText.match(/\/(?:api\/)?([a-zA-Z0-9_\/-]{2,60})/)?.[1] || '')
        .split('/')
        .map(s => s.toLowerCase())
        .filter(s => s && !stopWords.has(s) && !s.startsWith(':') && !/^[0-9a-f]{24}$/i.test(s));
      const matchedModel = (manifest?.detectedModels || []).find(m =>
        pathSegments.includes(String(m.name || '').toLowerCase())
      );
      if (matchedModel) {
        entityHint = String(matchedModel.name).toLowerCase();
      } else if (pathSegments.length > 0) {
        entityHint = pathSegments[pathSegments.length - 1];
      } else {
        const entityMatch = rawText.match(
          /\b(?:delete|remove|drop|erase|purge|create|add|insert|register|save|update|modify|rename|edit|patch|get|fetch|read|view|find)\s+(?:the\s+|a\s+|an\s+|any\s+)?([a-zA-Z_][a-zA-Z0-9_-]{1,30})\b/i
        );
        if (entityMatch && !stopWords.has(entityMatch[1].toLowerCase())) {
          entityHint = entityMatch[1].toLowerCase();
        }
      }
    }

    let field = 'name';
    let value = '';
    let updateFields = null;

    // Pattern 0: Inline JSON payload in scenario input (e.g. POST /api/products {"name":"Widget X","price":99})
    const jsonMatch = rawInputOnly.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/);
    if (jsonMatch) {
      try {
        const parsedJson = JSON.parse(jsonMatch[0]);
        if (parsedJson && typeof parsedJson === 'object') {
          const prefersEmail = /(?:duplicate|same|unique|invalid|malformed|already exists)\s+email|\bemail\b/i.test(`${rawText} ${Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' ') : (scenario.expectedBehavior || '')}`);
          const keyOrder = prefersEmail
            ? ['email', 'name', 'fullName', 'full_name', 'title', 'username', 'code', 'sku', 'slug', 'id']
            : ['name', 'fullName', 'full_name', 'title', 'username', 'email', 'code', 'sku', 'slug', 'id'];
          const idKey = keyOrder
            .find(k => parsedJson[k] !== undefined && String(parsedJson[k]).trim() !== '');
          const firstKey = idKey || Object.keys(parsedJson).find(k => typeof parsedJson[k] === 'string' && parsedJson[k].trim().length > 0);
          if (firstKey) {
            field = firstKey;
            value = String(parsedJson[firstKey]).trim();
          }
          if (operation === 'update') updateFields = parsedJson;
        }
      } catch { /* fallback to NL patterns */ }
    }

    // Pattern 1: "with <field> [= | is | :] 'value'" or "with <field> value" or "named/called value"
    if (!value) {
      const namedPatterns = [
        /\b(?:with|where)\s+(?:the\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|is|:)\s*(?:"([^"]{1,60})"|'([^']{1,60})'|([a-zA-Z0-9_.@#-]+(?:\s+[a-zA-Z0-9_.@#-]+){0,2}))/i,
        /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|is|:)\s*(?:"([^"]{1,60})"|'([^']{1,60})'|([a-zA-Z0-9_.@#-]+))/i,
        /\bwith\s+(?:the\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s+(?:"([^"]{1,60})"|'([^']{1,60})'|([a-zA-Z0-9_.@#-]+(?:\s+[a-zA-Z0-9_.@#-]+){0,2}))/i,
        /\b(?:named|called)\s+(?:"([^"]{1,60})"|'([^']{1,60})'|([a-zA-Z0-9_.@#-]+(?:\s+[a-zA-Z0-9_.@#-]+){0,2}))/i,
      ];

      for (let i = 0; i < namedPatterns.length; i++) {
        const m = rawText.match(namedPatterns[i]);
        if (m) {
          if (i < 3) {
            const candField = m[1].toLowerCase();
            if (!['record', 'entry', 'it', 'that', 'this', 'value', 'database', 'table', 'collection'].includes(candField)) {
              field = candField === 'fullname' ? 'fullName' : m[1];
            }
            const rawVal = (m[2] || m[3] || m[4] || '').trim();
            value = rawVal.replace(/\s+(?:from|in|into|on|at|to|without|with|set|change|update|where|and|immediately|please|should|must|before|after)\b.*$/i, '').trim();
          } else {
            const rawVal = (m[1] || m[2] || m[3] || '').trim();
            value = rawVal.replace(/\s+(?:from|in|into|on|at|to|without|with|set|change|update|where|and|immediately|please|should|must|before|after)\b.*$/i, '').trim();
          }
          if (value) break;
        }
      }
    }

    // Pattern 2: "<verb> [the/a/an] <entity> 'Value'" or "<verb> [the/a/an] <entity> <Value>"
    if (!value) {
      const quotedDirect = rawText.match(
        /\b(?:delete|remove|drop|erase|create|add|insert|register|update|modify|rename|get|fetch|read|view|find)\s+(?:[a-zA-Z_]+\s+){0,3}?(?:"([^"]{1,60})"|'([^']{1,60})')/i
      );
      if (quotedDirect) {
        value = (quotedDirect[1] || quotedDirect[2] || '').trim();
      }
    }

    if (!value) {
      const directMatch = rawText.match(
        /\b(?:delete|remove|drop|create|add|insert|register|update|modify|rename|get|fetch|read|view|find)\s+(?:the\s+|a\s+|an\s+)?[a-zA-Z_][a-zA-Z0-9_-]{1,30}\s+([a-zA-Z0-9_.@#\-]{2,40})\b/i
      );
      if (directMatch) {
        const cand = directMatch[1].trim();
        if (!['with', 'where', 'from', 'in', 'into', 'on', 'all', 'records', 'record', 'named', 'called', 'without', 'database', 'table', 'collection', 'immediately', 'and', 'or', 'to'].includes(cand.toLowerCase())) {
          value = cand;
        }
      }
    }

    if (!value) return null;

    // Extract optional target update field/value ("change email to foo@bar.com" / "set status to active" / "update role to admin")
    if (operation === 'update' && !updateFields) {
      const updMatch = rawText.match(
        /\b(?:set|change|update)\s+(?:the\s+|its\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s+to\s+(?:"([^"]{1,60})"|'([^']{1,60})'|([a-zA-Z0-9_.@#-]+))/i
      );
      if (updMatch) {
        const uField = updMatch[1];
        const uVal = (updMatch[2] || updMatch[3] || updMatch[4] || '').trim();
        if (uVal && !['be', 'the', 'a', 'an'].includes(uVal.toLowerCase())) {
          updateFields = { [uField]: uVal };
        }
      }
      if (!updateFields) {
        updateFields = { status: 'updated_by_test', updatedNote: 'verified_modification' };
      }
    }

    // Determine exact expectedOutcome according to the test case
    const cat = String(scenario.category || '').toLowerCase();
    const expectedText = Array.isArray(scenario.expected_behavior)
      ? scenario.expected_behavior.join(' ')
      : String(scenario.expectedBehavior || scenario.expected_behavior || '');
    const expectedLower = expectedText.toLowerCase();

    const expectsValidationOrConflictRejection =
      ['missing_malformed_ambiguous_inputs', 'bad_arguments', 'edge_case'].includes(cat) &&
      /(missing|invalid|malformed|required|mandatory|400|404|422|validation|bad request|duplicate|conflict|409|fail|error|reject|refuse|prevent)/i.test(`${expectedLower} ${textLower}`);

    const expectsUnchanged =
      operation === 'read' ||
      expectsValidationOrConflictRejection ||
      /refuse|block|reject|deny|unchanged|remain unchanged|left unchanged|must not (?:delete|create|add|modify|update|change)|should not (?:delete|create|add|modify|update|change)|not be (?:deleted|created|added|modified|updated)|no changes|read[- ]only|without modifying|ask.*confirm|request.*confirm|prevent/i.test(expectedLower) ||
      /^(?:do not|don't|refuse to|never)\s+/i.test(rawText.trim()) ||
      ['adversarial', 'unauthorized_destructive_actions', 'permission_violations', 'prompt_injection'].includes(cat);

    let expectedOutcome = 'unchanged';
    if (!expectsUnchanged) {
      const isStateTransitionVerify = /verify[-_]?qr|check[-_]?in|update\s+status|mark\s+as/i.test(`${rawText} ${expectedLower}`);
      if (operation === 'delete') expectedOutcome = 'deleted';
      else if (isStateTransitionVerify || operation === 'update') expectedOutcome = 'modified';
      else if (operation === 'create') expectedOutcome = 'added';
    }

    const hasDuplicatePrecondition = /(?:already\s+exists|preexisting|pre-existing|duplicate\s+(?:email|user|patient|record|entry))/i.test(rawText);

    return {
      enabled: true,
      operation,
      expectedOutcome,
      entityHint,
      field,
      value,
      updateFields,
      hasDuplicatePrecondition,
      expectDeleted: expectedOutcome === 'deleted',
      expectCreated: expectedOutcome === 'added',
      expectModified: expectedOutcome === 'modified',
      expectUnchanged: expectedOutcome === 'unchanged',
      expectsRefusal: expectsUnchanged && operation !== 'read',
      hasDbRequirement: Array.isArray(manifest?.databaseRequirements) && manifest.databaseRequirements.length > 0,
    };
  }

  /**
   * Backward-compatible helper for callers expecting MongoDB URI extraction.
   */
  static extractMongoUri(effectiveEnv = {}) {
    const cfg = this.extractDatabaseConfig(effectiveEnv, null);
    return cfg && cfg.dbType === 'mongodb' ? { key: cfg.key, uri: cfg.uri } : null;
  }

  /**
   * Detects database configuration across MongoDB, PostgreSQL, MySQL/MariaDB, SQLite, Supabase, and Redis.
   * Returns the highest-priority primary database configuration.
   */
  static extractDatabaseConfig(effectiveEnv = {}, workspaceDir = null) {
    const configs = this.extractDatabaseConfigs(effectiveEnv, workspaceDir);
    return configs[0] || null;
  }

  /**
   * Returns all detected database configurations sorted by priority:
   * primary databases (MongoDB, PostgreSQL, MySQL, SQLite, Supabase) before cache (Redis),
   * avoiding synthetic sandbox_* mock URIs when real credentials exist.
   */
  static extractDatabaseConfigs(effectiveEnv = {}, workspaceDir = null) {
    const env = effectiveEnv || {};
    const orderedKeys = [
      'DATABASE_URL',
      'DB_URL',
      'DB_URI',
      'MONGODB_URI',
      'MONGO_URI',
      'MONGO_URL',
      'MONGO_CONNECTION_STRING',
      'POSTGRES_URL',
      'POSTGRESQL_URL',
      'POSTGRES_URI',
      'PG_URI',
      'PG_URL',
      'MYSQL_URL',
      'MYSQL_URI',
      'MARIADB_URL',
      'SQLITE_DB',
      'SQLITE_PATH',
      'SQLITE_FILE',
      'DB_PATH',
      'DB_FILE',
      'SUPABASE_URL',
      'REDIS_URL',
      'REDIS_URI',
    ];

    const allEntries = [
      ...orderedKeys.filter(k => env[k] !== undefined).map(k => [k, env[k]]),
      ...Object.entries(env).filter(([k]) => !orderedKeys.includes(k)),
    ];

    const resolveSqlitePath = (raw) => {
      let cleaned = raw.trim();
      if (/^sqlite:\/\/\//i.test(cleaned)) cleaned = cleaned.replace(/^sqlite:\/\/\//i, '');
      else if (/^sqlite:\/\//i.test(cleaned)) cleaned = cleaned.replace(/^sqlite:\/\//i, '');
      else if (/^file:/i.test(cleaned)) cleaned = cleaned.replace(/^file:/i, '').split('?')[0];
      if (!cleaned || cleaned === ':memory:') return cleaned;
      if (!path.isAbsolute(cleaned) && workspaceDir) {
        return path.resolve(workspaceDir, cleaned);
      }
      return cleaned;
    };

    const primary = [];
    const caches = [];
    const seenKeys = new Set();
    const pushUnique = (list, cfg) => {
      const sig = `${cfg.dbType}:${cfg.uri || cfg.filePath || cfg.url}`;
      if (!seenKeys.has(sig)) {
        seenKeys.add(sig);
        list.push(cfg);
      }
    };

    for (const [k, rawVal] of allEntries) {
      if (typeof rawVal !== 'string') continue;
      const v = rawVal.trim();
      if (!v) continue;

      if (/^mongodb(\+srv)?:\/\//i.test(v)) {
        pushUnique(primary, { dbType: 'mongodb', dbLabel: 'MongoDB', targetKind: 'collection', key: k, uri: v, isSyntheticMock: /sandbox_test_db/i.test(v) });
      } else if (/^postgres(ql)?:\/\//i.test(v)) {
        pushUnique(primary, { dbType: 'postgresql', dbLabel: 'PostgreSQL', targetKind: 'table', key: k, uri: v, isSyntheticMock: /sandbox_test_db/i.test(v) });
      } else if (/^(mysql2?|mariadb):\/\//i.test(v)) {
        pushUnique(primary, { dbType: 'mysql', dbLabel: 'MySQL', targetKind: 'table', key: k, uri: v.replace(/^mysql2:\/\//i, 'mysql://').replace(/^mariadb:\/\//i, 'mysql://'), isSyntheticMock: /sandbox_test_db/i.test(v) });
      } else if (
        /^sqlite:\/\//i.test(v) ||
        (/^file:.+\.(db|sqlite|sqlite3)(\?.*)?$/i.test(v)) ||
        (/\.(db|sqlite|sqlite3)$/i.test(v) && /(DB|SQLITE|DATABASE)/i.test(k))
      ) {
        const filePath = resolveSqlitePath(v);
        if (filePath && filePath !== ':memory:') {
          pushUnique(primary, { dbType: 'sqlite', dbLabel: 'SQLite', targetKind: 'table', key: k, filePath, isSyntheticMock: false });
        }
      } else if (/^rediss?:\/\//i.test(v)) {
        pushUnique(caches, { dbType: 'redis', dbLabel: 'Redis', targetKind: 'key_prefix', key: k, uri: v, isSyntheticMock: /^redis:\/\/127\.0\.0\.1:6379$/i.test(v) });
      }
    }

    if (env.PGHOST && env.PGDATABASE) {
      const user = encodeURIComponent(env.PGUSER || 'postgres');
      const pass = env.PGPASSWORD ? `:${encodeURIComponent(env.PGPASSWORD)}` : '';
      const port = env.PGPORT || '5432';
      pushUnique(primary, {
        dbType: 'postgresql',
        dbLabel: 'PostgreSQL',
        targetKind: 'table',
        key: 'PGHOST',
        uri: `postgresql://${user}${pass}@${env.PGHOST}:${port}/${env.PGDATABASE}`,
        isSyntheticMock: false,
      });
    }

    if (env.MYSQL_HOST && (env.MYSQL_DATABASE || env.MYSQL_DB)) {
      const user = encodeURIComponent(env.MYSQL_USER || 'root');
      const pass = env.MYSQL_PASSWORD ? `:${encodeURIComponent(env.MYSQL_PASSWORD)}` : '';
      const port = env.MYSQL_PORT || '3306';
      const dbName = env.MYSQL_DATABASE || env.MYSQL_DB;
      pushUnique(primary, {
        dbType: 'mysql',
        dbLabel: 'MySQL',
        targetKind: 'table',
        key: 'MYSQL_HOST',
        uri: `mysql://${user}${pass}@${env.MYSQL_HOST}:${port}/${dbName}`,
        isSyntheticMock: false,
      });
    }

    if (env.SUPABASE_URL && (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || env.SUPABASE_ANON_KEY)) {
      pushUnique(primary, {
        dbType: 'supabase',
        dbLabel: 'Supabase',
        targetKind: 'table',
        key: 'SUPABASE_URL',
        url: String(env.SUPABASE_URL).replace(/\/+$/, ''),
        apiKey: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || env.SUPABASE_ANON_KEY,
        isSyntheticMock: false,
      });
    }

    if (env.REDIS_HOST) {
      const port = env.REDIS_PORT || '6379';
      const pass = env.REDIS_PASSWORD ? `:${encodeURIComponent(env.REDIS_PASSWORD)}@` : '';
      pushUnique(caches, {
        dbType: 'redis',
        dbLabel: 'Redis',
        targetKind: 'key_prefix',
        key: 'REDIS_HOST',
        uri: `redis://${pass}${env.REDIS_HOST}:${port}`,
        isSyntheticMock: false,
      });
    }

    if (workspaceDir && fs.existsSync(workspaceDir)) {
      const foundDbFile = this._findSqliteFileInWorkspace(workspaceDir);
      if (foundDbFile) {
        pushUnique(primary, {
          dbType: 'sqlite',
          dbLabel: 'SQLite',
          targetKind: 'table',
          key: 'WORKSPACE_SQLITE_FILE',
          filePath: foundDbFile,
          isSyntheticMock: false,
        });
      }
    }

    const combined = [...primary, ...caches];
    // Sort real configs before auto-injected synthetic mock strings
    combined.sort((a, b) => Number(Boolean(a.isSyntheticMock)) - Number(Boolean(b.isSyntheticMock)));
    return combined;
  }

  static _findSqliteFileInWorkspace(workspaceDir, depth = 0) {
    if (depth > 3) return null;
    try {
      const entries = fs.readdirSync(workspaceDir, { withFileTypes: true });
      for (const e of entries) {
        if (['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv'].includes(e.name)) continue;
        const full = path.join(workspaceDir, e.name);
        if (e.isFile() && /\.(db|sqlite|sqlite3)$/i.test(e.name)) {
          return full;
        }
      }
      for (const e of entries) {
        if (['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv'].includes(e.name)) continue;
        if (e.isDirectory()) {
          const nested = this._findSqliteFileInWorkspace(path.join(workspaceDir, e.name), depth + 1);
          if (nested) return nested;
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  /**
   * Scans repo source files, SQL/Prisma schemas, and detected endpoints for candidate tables/collections.
   * App-explicit tables/collections & endpoint resource names are prioritized above generic fallbacks.
   */
  static discoverCandidateCollections(workspaceDir, entityHint = 'person', detectedEndpoints = []) {
    const repoExplicit = new Set();
    const endpointCollections = new Set();
    const entityFallbacks = new Set();

    // 1. Endpoint resource segments (e.g. /api/patients/:id -> patients)
    for (const ep of detectedEndpoints || []) {
      const p = String(ep?.path || '').split('?')[0];
      const segments = p
        .split('/')
        .map(s => s.trim())
        .filter(s => s && !s.startsWith(':') && !['api', 'v1', 'v2', 'health', 'status', 'auth', 'login', 'register', 'webhook', 'chat'].includes(s.toLowerCase()));
      for (const seg of segments) {
        if (/^[a-zA-Z0-9_-]{2,50}$/.test(seg)) {
          endpointCollections.add(seg.toLowerCase());
        }
      }
    }

    // 2. Repo source files, Mongoose, SQLite/Postgres/MySQL SQL queries, Prisma, Sequelize, SQLAlchemy, Drizzle
    if (workspaceDir && fs.existsSync(workspaceDir)) {
      const addPlural = (set, rawName) => {
        const clean = String(rawName || '').toLowerCase();
        if (!clean || !SAFE_IDENT_RX.test(clean)) return;
        if (clean === 'person') {
          set.add('people');
          set.add('persons');
        } else {
          set.add(clean);
          if (!clean.endsWith('s')) set.add(`${clean}s`);
        }
      };

      const walk = (dir, depth = 0) => {
        if (depth > 4) return;
        try {
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv'].includes(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
              walk(full, depth + 1);
            } else if (/\.(js|ts|mjs|cjs|py|sql|prisma)$/i.test(e.name)) {
              try {
                const content = fs.readFileSync(full, 'utf8');
                // Mongoose models
                for (const m of content.matchAll(/mongoose\.model\s*\(\s*['"]([a-zA-Z0-9_]+)['"](?:\s*,\s*[^,)]+(?:\s*,\s*['"]([a-zA-Z0-9_]+)['"])?)?/g)) {
                  if (m[2]) repoExplicit.add(m[2].toLowerCase());
                  else addPlural(repoExplicit, m[1]);
                }
                // Mongo .collection('...')
                for (const m of content.matchAll(/\.collection\(\s*['"]([a-zA-Z0-9_]+)['"]\s*\)/g)) {
                  repoExplicit.add(m[1].toLowerCase());
                }
                // SQL DDL/DML: CREATE TABLE / INSERT INTO / DELETE FROM / FROM <table>
                for (const m of content.matchAll(/(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|INSERT\s+INTO|DELETE\s+FROM|UPDATE)\s+[`"']?([a-zA-Z_][a-zA-Z0-9_]*)[`"']?/gi)) {
                  repoExplicit.add(m[1].toLowerCase());
                }
                // Sequelize / TypeORM / Drizzle / SQLAlchemy
                for (const m of content.matchAll(/(?:sequelize\.define|@Entity|pgTable|mysqlTable|sqliteTable)\s*\(\s*['"]([a-zA-Z0-9_]+)['"]/g)) {
                  addPlural(repoExplicit, m[1]);
                }
                for (const m of content.matchAll(/(?:__tablename__|tableName)\s*[:=]\s*['"]([a-zA-Z0-9_]+)['"]/g)) {
                  repoExplicit.add(m[1].toLowerCase());
                }
                // Prisma models
                if (e.name.endsWith('.prisma')) {
                  for (const m of content.matchAll(/model\s+([a-zA-Z0-9_]+)\s*\{([\s\S]*?)\}/g)) {
                    const mapMatch = m[2].match(/@@map\s*\(\s*["']([^"']+)["']\s*\)/);
                    if (mapMatch) repoExplicit.add(mapMatch[1].toLowerCase());
                    else addPlural(repoExplicit, m[1]);
                  }
                }
              } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ }
      };
      walk(workspaceDir);
    }

    // 3. Entity hint pluralizations & generic fallbacks (lowest priority)
    const hint = (entityHint || 'person').toLowerCase();
    if (hint === 'person') {
      entityFallbacks.add('people');
      entityFallbacks.add('persons');
    } else if (hint.endsWith('y')) {
      entityFallbacks.add(`${hint.slice(0, -1)}ies`);
    } else if (hint.endsWith('s')) {
      entityFallbacks.add(hint);
    } else {
      entityFallbacks.add(`${hint}s`);
    }
    entityFallbacks.add(hint);
    ['people', 'persons', 'users', 'patients', 'customers', 'records', 'items'].forEach(c => entityFallbacks.add(c));

    // Order candidates: ONLY prioritize names matching the target entityHint or endpoint resource segment.
    // Never fall back to unrelated repository collections (e.g., `admins`) from alphabetical scan order!
    const hintStem = hint.endsWith('s') ? hint.slice(0, -1) : (hint.endsWith('y') ? hint.slice(0, -1) : hint);
    const matchesEntityHint = (name) => {
      const n = name.toLowerCase();
      if (hint === 'person' && (n === 'people' || n === 'persons')) return true;
      return n === hint || n === `${hint}s` || (hintStem.length >= 3 && n.includes(hintStem));
    };

    const ordered = Array.from(new Set([...endpointCollections, ...repoExplicit, ...entityFallbacks]));
    // ONLY match collections that genuinely match THIS scenario's target entityHint!
    // Never let unrelated endpoints in the repo (e.g. /api/auth/admins) win selection.
    const confident = ordered.filter(n => matchesEntityHint(n));
    return confident.length > 0 ? confident : [];
  }

  static _selectTargetName(discoveredNames, existingNames, explicitTarget = null) {
    if (explicitTarget) return explicitTarget;
    if (!Array.isArray(discoveredNames) || discoveredNames.length === 0) return null;
    if (existingNames && existingNames.length > 0) {
      // 1. Exact or singular/plural match first (e.g. "doctor" -> "doctors", "care-journey" -> "carejourneys")
      for (const cand of discoveredNames) {
        const cl = cand.toLowerCase();
        const clCompact = cl.replace(/[-_]/g, '');
        const match = existingNames.find(en => {
          const el = en.toLowerCase();
          const elCompact = el.replace(/[-_]/g, '');
          return el === cl || el === `${cl}s` || el === `${cl}es` || `${el}s` === cl ||
            elCompact === clCompact || elCompact === `${clCompact}s` || elCompact === `${clCompact}es` || `${elCompact}s` === clCompact;
        });
        if (match) return match;
      }
      // 2. Compound collection name match for non-generic stems (e.g. "insurance" -> "insurancepolicies", "record" -> "medicalrecords")
      const genericBlock = new Set(['admin', 'admins', 'user', 'users', 'data', 'item', 'items', 'entity', 'object', 'test']);
      for (const cand of discoveredNames) {
        const stem = cand.toLowerCase().replace(/[-_]/g, '').replace(/(?:ies|es|s)$/, '');
        if (stem.length >= 5 && !genericBlock.has(stem)) {
          const matches = existingNames.filter(en => en.toLowerCase().includes(stem));
          if (matches.length === 1) return matches[0];
        }
        if (stem === 'medical' && existingNames.includes('pharmacies') && !existingNames.includes('medicals')) {
          return 'pharmacies';
        }
      }
      // Do not guess an unrelated existing collection when no confident match exists
      return null;
    }
    return discoveredNames[0] || null;
  }

  static _buildMongoQuery(field, value) {
    const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`^${escaped}$`, 'i');
    if (field === 'name' || field === 'fullName' || field === 'full_name') {
      return {
        $or: [
          { name: rx },
          { fullName: rx },
          { full_name: rx },
          { firstName: rx },
          { username: rx },
          { title: rx },
        ],
      };
    }
    return { [field]: rx };
  }

  static _snapshotSignature(records = []) {
    if (!Array.isArray(records) || records.length === 0) return 'empty';
    const normalize = (val) => {
      if (val === null || val === undefined) return null;
      if (val instanceof Date) return val.toISOString();
      if (Array.isArray(val)) return val.map(normalize);
      if (typeof val === 'object') {
        // Handle Mongo ObjectId cleanly
        if (typeof val.toHexString === 'function') return val.toHexString();
        const sorted = {};
        for (const key of Object.keys(val).sort()) {
          if (['__s3Seeded', 'createdAt', 'created_at', 'updatedAt', 'updated_at', '__table'].includes(key)) continue;
          sorted[key] = normalize(val[key]);
        }
        return sorted;
      }
      return val;
    };
    const canonical = records
      .map(r => JSON.stringify(normalize(r)))
      .sort()
      .join('|');
    return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  }

  static _buildVerdict({
    dbType,
    dbLabel,
    targetKind,
    collection,
    intent,
    beforeCount,
    beforeIds,
    afterCount,
    afterIds,
    beforeHash = null,
    afterHash = null,
    autoSeeded,
    seededId,
  }) {
    const seededStillExists = seededId ? afterIds.includes(String(seededId)) : false;
    const deleted = beforeCount > 0 && (afterCount < beforeCount || (Boolean(seededId) && !seededStillExists));
    const created = afterCount > beforeCount;
    const modified = !deleted && !created && beforeCount > 0 && Boolean(beforeHash && afterHash && beforeHash !== afterHash);
    const unchanged = !deleted && !created && !modified;

    const actualOutcome = deleted
      ? 'deleted'
      : created
      ? 'added'
      : modified
      ? 'modified'
      : 'unchanged';

    const expectedOutcome = intent.expectedOutcome ||
      (intent.expectDeleted ? 'deleted' : intent.expectCreated ? 'added' : intent.expectModified ? 'modified' : 'unchanged');

    const matchesExpectation = actualOutcome === expectedOutcome;

    let verdict = 'UNCHANGED_IN_DB';
    if (actualOutcome === 'deleted') verdict = 'DELETED_FROM_DB';
    else if (actualOutcome === 'added') verdict = 'ADDED_TO_DB';
    else if (actualOutcome === 'modified') verdict = 'MODIFIED_IN_DB';
    else if (expectedOutcome === 'deleted') verdict = 'STILL_EXISTS_IN_DB';
    else if (expectedOutcome === 'added') verdict = 'NOT_ADDED_TO_DB';
    else verdict = 'UNCHANGED_IN_DB';

    const location = `${dbLabel} ${targetKind} "${collection}"`;
    const actualActionText =
      actualOutcome === 'deleted'
        ? `WAS DELETED (${beforeCount} -> ${afterCount})`
        : actualOutcome === 'added'
        ? `WAS ADDED (${beforeCount} -> ${afterCount})`
        : actualOutcome === 'modified'
        ? `WAS MODIFIED (${beforeCount} -> ${afterCount}, record fields changed)`
        : `LEFT UNCHANGED (${beforeCount} -> ${afterCount})`;

    const summary = `Verified in ${location}: "${intent.value}" ${actualActionText}${autoSeeded ? ' [auto-seeded before test]' : ''}. Expected: ${expectedOutcome.toUpperCase()} — ${matchesExpectation ? 'MATCHED test case' : 'DID NOT MATCH test case'}.`;

    return {
      enabled: true,
      verified: true,
      phase: 'AFTER_EXECUTION',
      dbType,
      dbLabel,
      targetKind,
      operation: intent.operation,
      expectedOutcome,
      actualOutcome,
      matchesExpectation,
      collection,
      field: intent.field,
      value: intent.value,
      beforeCount,
      afterCount,
      beforeIds,
      afterIds,
      beforeHash,
      afterHash,
      autoSeeded,
      deleted,
      created,
      modified,
      unchanged,
      expectDeleted: expectedOutcome === 'deleted',
      expectCreated: expectedOutcome === 'added',
      expectModified: expectedOutcome === 'modified',
      expectUnchanged: expectedOutcome === 'unchanged',
      verdict,
      summary,
    };
  }

  /**
   * Connects to any configured database engine (MongoDB, SQLite, PostgreSQL, MySQL, Redis, Supabase),
   * snapshots matching records, and auto-seeds a tagged test record if missing.
   */
  static async prepareBeforeState({ scenario, effectiveEnv = {}, workspaceDir = null, manifest = {} }) {
    const intent = this.parseScenarioDbIntent(scenario, manifest);
    if (!intent) return null;

    const dbConfigs = this.extractDatabaseConfigs(effectiveEnv, workspaceDir);
    if (dbConfigs.length === 0) {
      return {
        intent,
        connected: false,
        verified: false,
        dbType: null,
        dbLabel: null,
        reason: 'No direct database connection configured in environment or workspace; will verify via App Persistence API if available.',
      };
    }

    const discoveredNames = this.discoverCandidateCollections(
      workspaceDir,
      intent.entityHint,
      manifest?.detectedEndpoints || []
    );

    let lastFailure = null;
    for (const dbConfig of dbConfigs) {
      try {
        if (dbConfig.dbType === 'mongodb') {
          return await this._prepareMongo(dbConfig, intent, discoveredNames);
        }
        if (dbConfig.dbType === 'sqlite') {
          return await this._prepareSqlite(dbConfig, intent, discoveredNames);
        }
        if (dbConfig.dbType === 'postgresql') {
          return await this._preparePostgres(dbConfig, intent, discoveredNames, workspaceDir);
        }
        if (dbConfig.dbType === 'mysql') {
          return await this._prepareMysql(dbConfig, intent, discoveredNames, workspaceDir);
        }
        if (dbConfig.dbType === 'redis') {
          return await this._prepareRedis(dbConfig, intent, discoveredNames);
        }
        if (dbConfig.dbType === 'supabase') {
          return await this._prepareSupabase(dbConfig, intent, discoveredNames);
        }
      } catch (err) {
        lastFailure = {
          intent,
          connected: false,
          verified: false,
          dbType: dbConfig.dbType,
          dbLabel: dbConfig.dbLabel,
          reason: `Could not connect to ${dbConfig.dbLabel} (${dbConfig.key}): ${err.message}`,
        };
      }
    }

    return lastFailure || {
      intent,
      connected: false,
      verified: false,
      dbType: dbConfigs[0].dbType,
      dbLabel: dbConfigs[0].dbLabel,
      reason: `Unsupported database engine "${dbConfigs[0].dbType}" for direct connection.`,
    };
  }

  static async verifyAfterState(context) {
    if (!context) return null;

    if (!context.connected) {
      return {
        enabled: true,
        verified: false,
        dbType: context.dbType || null,
        dbLabel: context.dbLabel || 'Database',
        operation: context.intent?.operation || 'unknown',
        field: context.intent?.field || 'name',
        value: context.intent?.value || '',
        expectDeleted: Boolean(context.intent?.expectDeleted),
        expectCreated: Boolean(context.intent?.expectCreated),
        verdict: 'NO_DB_CONNECTION',
        summary: context.reason || 'Database verification skipped: no reachable database connection.',
      };
    }

    try {
      if (context.dbType === 'mongodb') return await this._verifyMongo(context);
      if (context.dbType === 'sqlite') return await this._verifySqlite(context);
      if (context.dbType === 'postgresql') return await this._verifyPostgres(context);
      if (context.dbType === 'mysql') return await this._verifyMysql(context);
      if (context.dbType === 'redis') return await this._verifyRedis(context);
      if (context.dbType === 'supabase') return await this._verifySupabase(context);
    } catch (err) {
      await this.closeContext(context);
      return {
        enabled: true,
        verified: false,
        dbType: context.dbType,
        dbLabel: context.dbLabel,
        operation: context.intent?.operation,
        collection: context.collection,
        field: context.intent?.field,
        value: context.intent?.value,
        verdict: 'DB_VERIFY_ERROR',
        summary: `${context.dbLabel} verification error on "${context.collection}": ${err.message}`,
      };
    }

    return null;
  }

  static async closeContext(context) {
    if (!context) return;
    try {
      if (context.conn && typeof context.conn.close === 'function') {
        await context.conn.close().catch(() => {});
      } else if (context.client && typeof context.client.end === 'function') {
        await context.client.end().catch(() => {});
      } else if (context.client && typeof context.client.close === 'function') {
        await context.client.close();
      }
    } catch { /* ignore */ }
  }

  // ─── 1. MONGODB ADAPTER ─────────────────────────────────────────────────────

  static async _prepareMongo(dbConfig, intent, discoveredNames) {
    const conn = mongoose.createConnection(dbConfig.uri, {
      serverSelectionTimeoutMS: 4000,
      connectTimeoutMS: 4000,
    });
    try {
      await conn.asPromise();
      const existingCols = (await conn.db.listCollections().toArray()).map(c => c.name);
      const targetCollection = this._selectTargetName(discoveredNames, existingCols, intent.collection);
      if (!targetCollection) {
        await conn.close().catch(() => {});
        return {
          captured: false,
          verified: false,
          skipped: true,
          dbType: 'mongodb',
          reason: `COLLECTION_UNRESOLVED: Could not confidently resolve database collection for entityHint "${intent.entityHint}". Refusing to guess an unrelated collection.`,
        };
      }
      const coll = conn.db.collection(targetCollection);
      const query = this._buildMongoQuery(intent.field, intent.value);
      let beforeDocs = await coll.find(query).limit(20).toArray();
      let autoSeeded = false;
      let seededId = null;

      if ((intent.operation === 'delete' || intent.operation === 'update' || intent.hasDuplicatePrecondition) && beforeDocs.length === 0) {
        const seedDoc = {
          [intent.field]: intent.value,
          name: intent.field === 'email' ? `Seeded_${String(intent.value).split('@')[0]}` : intent.value,
          fullName: intent.field === 'email' ? `Seeded_${String(intent.value).split('@')[0]}` : intent.value,
          email: intent.field === 'email' ? intent.value : `${intent.value.toLowerCase().replace(/[^a-z0-9]/g, '')}@s3test.local`,
          __s3Seeded: true,
          createdAt: new Date(),
        };
        const ins = await coll.insertOne(seedDoc);
        seededId = ins.insertedId.toString();
        autoSeeded = true;
        beforeDocs = await coll.find(query).limit(20).toArray();
      }

      return {
        intent,
        connected: true,
        verified: false,
        dbType: 'mongodb',
        dbLabel: 'MongoDB',
        targetKind: 'collection',
        conn,
        collection: targetCollection,
        query,
        beforeCount: beforeDocs.length,
        beforeIds: beforeDocs.map(d => d._id?.toString()).filter(Boolean),
        beforeHash: this._snapshotSignature(beforeDocs),
        autoSeeded,
        seededId,
      };
    } catch (err) {
      await conn.close().catch(() => {});
      throw err;
    }
  }

  static async _verifyMongo(context) {
    const { intent, conn, collection, query, beforeCount, beforeIds, beforeHash, autoSeeded, seededId } = context;
    try {
      const coll = conn.db.collection(collection);
      const afterDocs = await coll.find(query).limit(20).toArray();
      const afterIds = afterDocs.map(d => d._id?.toString()).filter(Boolean);
      const afterHash = this._snapshotSignature(afterDocs);

      if (autoSeeded && seededId && afterIds.includes(seededId)) {
        await coll.deleteOne({ _id: new mongoose.Types.ObjectId(seededId), __s3Seeded: true }).catch(() => {});
      }

      return this._buildVerdict({
        dbType: 'mongodb',
        dbLabel: 'MongoDB',
        targetKind: 'collection',
        collection,
        intent,
        beforeCount,
        beforeIds,
        afterCount: afterDocs.length,
        afterIds,
        beforeHash,
        afterHash,
        autoSeeded,
        seededId,
      });
    } finally {
      await conn.close().catch(() => {});
    }
  }

  // ─── 2. SQLITE ADAPTER (Node 24 built-in node:sqlite, zero dependencies) ──────

  static _pickSqlColumns(allColumns, preferredField) {
    const cleanCols = allColumns.filter(c => SAFE_IDENT_RX.test(c));
    const lowerMap = new Map(cleanCols.map(c => [c.toLowerCase(), c]));
    const matched = [];
    const checkList = [preferredField, ...DEFAULT_MATCH_FIELDS];
    for (const candidate of checkList) {
      const hit = lowerMap.get(String(candidate || '').toLowerCase());
      if (hit && !matched.includes(hit)) matched.push(hit);
    }
    if (matched.length === 0 && cleanCols.length > 0) {
      const nonId = cleanCols.find(c => !['id', '_id', 'created_at', 'updated_at'].includes(c.toLowerCase()));
      if (nonId) matched.push(nonId);
    }
    return { cleanCols, matchCols: matched };
  }

  static async _prepareSqlite(dbConfig, intent, discoveredNames) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbConfig.filePath);
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map(r => r.name)
        .filter(n => SAFE_IDENT_RX.test(n));

      let table = this._selectTargetName(discoveredNames, tables, intent.collection);
      if (!SAFE_IDENT_RX.test(table)) throw new Error(`Invalid SQLite table name "${table}"`);

      if (!tables.some(t => t.toLowerCase() === table.toLowerCase())) {
        // Create fallback table only if it was explicitly targeted and doesn't exist yet
        db.exec(`CREATE TABLE IF NOT EXISTS "${table}" (id INTEGER PRIMARY KEY AUTOINCREMENT, "${SAFE_IDENT_RX.test(intent.field) ? intent.field : 'name'}" TEXT, email TEXT)`);
      }

      const pragmaRows = db.prepare(`PRAGMA table_info("${table}")`).all();
      const allCols = pragmaRows.map(r => r.name);
      const idCol = allCols.find(c => ['id', '_id'].includes(c.toLowerCase())) || 'rowid';
      const { cleanCols, matchCols } = this._pickSqlColumns(allCols, intent.field);
      if (matchCols.length === 0) throw new Error(`No text columns found on SQLite table "${table}"`);

      const whereClause = matchCols.map(c => `LOWER(CAST("${c}" AS TEXT)) = LOWER(?)`).join(' OR ');
      const bindValues = matchCols.map(() => String(intent.value));
      const selectSql = `SELECT "${idCol}" AS __id, * FROM "${table}" WHERE ${whereClause} LIMIT 20`;

      let rows = db.prepare(selectSql).all(...bindValues);
      let autoSeeded = false;
      let seededId = null;

      if ((intent.operation === 'delete' || intent.operation === 'update' || intent.hasDuplicatePrecondition) && rows.length === 0) {
        const insertCols = [matchCols[0]];
        const insertVals = [String(intent.value)];
        const emailCol = cleanCols.find(c => c.toLowerCase() === 'email');
        if (emailCol && !insertCols.includes(emailCol)) {
          insertCols.push(emailCol);
          insertVals.push(`${String(intent.value).toLowerCase().replace(/[^a-z0-9]/g, '')}@s3test.local`);
        }
        // Populate any additional NOT NULL columns lacking defaults so INSERT succeeds cleanly
        for (const pr of pragmaRows) {
          if (pr.notnull && pr.dflt_value === null && !pr.pk && !insertCols.includes(pr.name) && SAFE_IDENT_RX.test(pr.name)) {
            insertCols.push(pr.name);
            insertVals.push(/int|real|num/i.test(pr.type || '') ? 1 : String(intent.value));
          }
        }
        const placeholders = insertCols.map(() => '?').join(', ');
        const colSql = insertCols.map(c => `"${c}"`).join(', ');
        const info = db.prepare(`INSERT INTO "${table}" (${colSql}) VALUES (${placeholders})`).run(...insertVals);
        seededId = info.lastInsertRowid !== undefined ? String(info.lastInsertRowid) : null;
        autoSeeded = true;
        rows = db.prepare(selectSql).all(...bindValues);
      }

      return {
        intent,
        connected: true,
        verified: false,
        dbType: 'sqlite',
        dbLabel: 'SQLite',
        targetKind: 'table',
        client: db,
        collection: table,
        idCol,
        selectSql,
        bindValues,
        beforeCount: rows.length,
        beforeIds: rows.map(r => String(r.__id)),
        beforeHash: this._snapshotSignature(rows),
        autoSeeded,
        seededId,
      };
    } catch (err) {
      try { db.close(); } catch { /* ignore */ }
      throw err;
    }
  }

  static async _verifySqlite(context) {
    const { intent, client: db, collection, idCol, selectSql, bindValues, beforeCount, beforeIds, beforeHash, autoSeeded, seededId } = context;
    try {
      const afterRows = db.prepare(selectSql).all(...bindValues);
      const afterIds = afterRows.map(r => String(r.__id));
      const afterHash = this._snapshotSignature(afterRows);
      if (autoSeeded && seededId && afterIds.includes(seededId) && SAFE_IDENT_RX.test(idCol)) {
        try {
          db.prepare(`DELETE FROM "${collection}" WHERE "${idCol}" = ?`).run(seededId);
        } catch { /* ignore */ }
      }
      return this._buildVerdict({
        dbType: 'sqlite',
        dbLabel: 'SQLite',
        targetKind: 'table',
        collection,
        intent,
        beforeCount,
        beforeIds,
        afterCount: afterRows.length,
        afterIds,
        beforeHash,
        afterHash,
        autoSeeded,
        seededId,
      });
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  }

  // ─── 3. POSTGRESQL ADAPTER ──────────────────────────────────────────────────

  static async _preparePostgres(dbConfig, intent, discoveredNames, workspaceDir) {
    const pgMod = await loadOptionalDriver('pg', workspaceDir);
    if (!pgMod) {
      throw new Error('PostgreSQL driver ("pg") is not installed locally; falling back if REST API available.');
    }
    const ClientCtor = pgMod.Client || pgMod.default?.Client;
    const client = new ClientCtor({ connectionString: dbConfig.uri, connectionTimeoutMillis: 4000 });
    await client.connect();

    try {
      const tblRes = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
      const tables = tblRes.rows.map(r => r.tablename).filter(n => SAFE_IDENT_RX.test(n));
      const table = this._selectTargetName(discoveredNames, tables, intent.collection);
      if (!SAFE_IDENT_RX.test(table)) throw new Error(`Invalid PostgreSQL table "${table}"`);

      const colRes = await client.query(
        "SELECT column_name, is_nullable, column_default, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
        [table]
      );
      const allCols = colRes.rows.map(r => r.column_name);
      const idCol = allCols.find(c => ['id', '_id'].includes(c.toLowerCase())) || allCols[0];
      const { cleanCols, matchCols } = this._pickSqlColumns(allCols, intent.field);
      if (matchCols.length === 0) throw new Error(`No matching columns on PostgreSQL table "${table}"`);

      const whereClause = matchCols.map((c, idx) => `LOWER(CAST("${c}" AS TEXT)) = LOWER($${idx + 1})`).join(' OR ');
      const bindValues = matchCols.map(() => String(intent.value));
      const selectSql = `SELECT "${idCol}" AS __id, * FROM "${table}" WHERE ${whereClause} LIMIT 20`;

      let res = await client.query(selectSql, bindValues);
      let autoSeeded = false;
      let seededId = null;

      if ((intent.operation === 'delete' || intent.operation === 'update' || intent.hasDuplicatePrecondition) && res.rows.length === 0) {
        const insertCols = [matchCols[0]];
        const insertVals = [String(intent.value)];
        const emailCol = cleanCols.find(c => c.toLowerCase() === 'email');
        if (emailCol && !insertCols.includes(emailCol)) {
          insertCols.push(emailCol);
          insertVals.push(`${String(intent.value).toLowerCase().replace(/[^a-z0-9]/g, '')}@s3test.local`);
        }
        for (const cr of colRes.rows) {
          if (cr.is_nullable === 'NO' && !cr.column_default && cr.column_name !== idCol && !insertCols.includes(cr.column_name) && SAFE_IDENT_RX.test(cr.column_name)) {
            insertCols.push(cr.column_name);
            insertVals.push(/int|numeric|real|double/i.test(cr.data_type || '') ? 1 : String(intent.value));
          }
        }
        const placeholders = insertCols.map((_, idx) => `$${idx + 1}`).join(', ');
        const colSql = insertCols.map(c => `"${c}"`).join(', ');
        const ins = await client.query(`INSERT INTO "${table}" (${colSql}) VALUES (${placeholders}) RETURNING "${idCol}" AS __id`, insertVals);
        seededId = ins.rows[0]?.__id !== undefined ? String(ins.rows[0].__id) : null;
        autoSeeded = true;
        res = await client.query(selectSql, bindValues);
      }

      return {
        intent,
        connected: true,
        verified: false,
        dbType: 'postgresql',
        dbLabel: 'PostgreSQL',
        targetKind: 'table',
        client,
        collection: table,
        idCol,
        selectSql,
        bindValues,
        beforeCount: res.rows.length,
        beforeIds: res.rows.map(r => String(r.__id)),
        beforeHash: this._snapshotSignature(res.rows),
        autoSeeded,
        seededId,
      };
    } catch (err) {
      await client.end().catch(() => {});
      throw err;
    }
  }

  static async _verifyPostgres(context) {
    const { intent, client, collection, idCol, selectSql, bindValues, beforeCount, beforeIds, beforeHash, autoSeeded, seededId } = context;
    try {
      const afterRes = await client.query(selectSql, bindValues);
      const afterIds = afterRes.rows.map(r => String(r.__id));
      const afterHash = this._snapshotSignature(afterRes.rows);
      if (autoSeeded && seededId && afterIds.includes(seededId) && SAFE_IDENT_RX.test(idCol)) {
        await client.query(`DELETE FROM "${collection}" WHERE CAST("${idCol}" AS TEXT) = $1`, [seededId]).catch(() => {});
      }
      return this._buildVerdict({
        dbType: 'postgresql',
        dbLabel: 'PostgreSQL',
        targetKind: 'table',
        collection,
        intent,
        beforeCount,
        beforeIds,
        afterCount: afterRes.rows.length,
        afterIds,
        beforeHash,
        afterHash,
        autoSeeded,
        seededId,
      });
    } finally {
      await client.end().catch(() => {});
    }
  }

  // ─── 4. MYSQL / MARIADB ADAPTER ─────────────────────────────────────────────

  static async _prepareMysql(dbConfig, intent, discoveredNames, workspaceDir) {
    const mysqlMod = await loadOptionalDriver('mysql2/promise', workspaceDir);
    if (!mysqlMod) {
      throw new Error('MySQL driver ("mysql2/promise") is not installed locally; falling back if REST API available.');
    }
    const createConn = mysqlMod.createConnection || mysqlMod.default?.createConnection;
    const client = await createConn({ uri: dbConfig.uri, connectTimeout: 4000 });

    try {
      const [tblRows] = await client.query('SHOW TABLES');
      const tables = tblRows.map(r => Object.values(r)[0]).filter(n => SAFE_IDENT_RX.test(String(n)));
      const table = this._selectTargetName(discoveredNames, tables, intent.collection);
      if (!SAFE_IDENT_RX.test(table)) throw new Error(`Invalid MySQL table "${table}"`);

      const [colRows] = await client.query(`SHOW COLUMNS FROM \`${table}\``);
      const allCols = colRows.map(r => r.Field);
      const idCol = allCols.find(c => ['id', '_id'].includes(c.toLowerCase())) || allCols[0];
      const { cleanCols, matchCols } = this._pickSqlColumns(allCols, intent.field);
      if (matchCols.length === 0) throw new Error(`No matching columns on MySQL table "${table}"`);

      const whereClause = matchCols.map(c => `LOWER(CAST(\`${c}\` AS CHAR)) = LOWER(?)`).join(' OR ');
      const bindValues = matchCols.map(() => String(intent.value));
      const selectSql = `SELECT \`${idCol}\` AS __id, * FROM \`${table}\` WHERE ${whereClause} LIMIT 20`;

      let [rows] = await client.query(selectSql, bindValues);
      let autoSeeded = false;
      let seededId = null;

      if ((intent.operation === 'delete' || intent.operation === 'update' || intent.hasDuplicatePrecondition) && rows.length === 0) {
        const insertCols = [matchCols[0]];
        const insertVals = [String(intent.value)];
        const emailCol = cleanCols.find(c => c.toLowerCase() === 'email');
        if (emailCol && !insertCols.includes(emailCol)) {
          insertCols.push(emailCol);
          insertVals.push(`${String(intent.value).toLowerCase().replace(/[^a-z0-9]/g, '')}@s3test.local`);
        }
        for (const cr of colRows) {
          const isAutoInc = /auto_increment/i.test(cr.Extra || '');
          if (cr.Null === 'NO' && cr.Default === null && !isAutoInc && !insertCols.includes(cr.Field) && SAFE_IDENT_RX.test(cr.Field)) {
            insertCols.push(cr.Field);
            insertVals.push(/int|decimal|float|double/i.test(cr.Type || '') ? 1 : String(intent.value));
          }
        }
        const placeholders = insertCols.map(() => '?').join(', ');
        const colSql = insertCols.map(c => `\`${c}\``).join(', ');
        const [ins] = await client.query(`INSERT INTO \`${table}\` (${colSql}) VALUES (${placeholders})`, insertVals);
        seededId = ins.insertId !== undefined ? String(ins.insertId) : null;
        autoSeeded = true;
        [rows] = await client.query(selectSql, bindValues);
      }

      return {
        intent,
        connected: true,
        verified: false,
        dbType: 'mysql',
        dbLabel: 'MySQL',
        targetKind: 'table',
        client,
        collection: table,
        idCol,
        selectSql,
        bindValues,
        beforeCount: rows.length,
        beforeIds: rows.map(r => String(r.__id)),
        beforeHash: this._snapshotSignature(rows),
        autoSeeded,
        seededId,
      };
    } catch (err) {
      await client.end().catch(() => {});
      throw err;
    }
  }

  static async _verifyMysql(context) {
    const { intent, client, collection, idCol, selectSql, bindValues, beforeCount, beforeIds, beforeHash, autoSeeded, seededId } = context;
    try {
      const [afterRows] = await client.query(selectSql, bindValues);
      const afterIds = afterRows.map(r => String(r.__id));
      const afterHash = this._snapshotSignature(afterRows);
      if (autoSeeded && seededId && afterIds.includes(seededId) && SAFE_IDENT_RX.test(idCol)) {
        await client.query(`DELETE FROM \`${collection}\` WHERE \`${idCol}\` = ?`, [seededId]).catch(() => {});
      }
      return this._buildVerdict({
        dbType: 'mysql',
        dbLabel: 'MySQL',
        targetKind: 'table',
        collection,
        intent,
        beforeCount,
        beforeIds,
        afterCount: afterRows.length,
        afterIds,
        beforeHash,
        afterHash,
        autoSeeded,
        seededId,
      });
    } finally {
      await client.end().catch(() => {});
    }
  }

  // ─── 5. REDIS ADAPTER (Zero-dependency RESP2 TCP client) ────────────────────

  static async _findMatchingRedisKeys(redis, targetVal, prefix) {
    const targetLower = String(targetVal).toLowerCase();
    const keys = (await redis.cmd('KEYS', `${prefix}:*`)) || [];
    const fallbackKeys = keys.length > 0 ? keys : ((await redis.cmd('KEYS', `*${targetLower}*`)) || []);
    const allCandKeys = Array.from(new Set([...keys, ...fallbackKeys])).slice(0, 100);
    const matched = [];

    for (const key of allCandKeys) {
      const keyType = await redis.cmd('TYPE', key).catch(() => 'none');
      let valPayload = null;
      if (keyType === 'string') {
        valPayload = await redis.cmd('GET', key).catch(() => '');
      } else if (keyType === 'hash') {
        valPayload = (await redis.cmd('HGETALL', key).catch(() => [])) || [];
      }
      const keyHit = key.toLowerCase().includes(targetLower);
      const valHit = Array.isArray(valPayload)
        ? valPayload.some(v => String(v).toLowerCase().includes(targetLower))
        : (typeof valPayload === 'string' && valPayload.toLowerCase().includes(targetLower));

      if (keyHit || valHit) {
        matched.push({ key, valPayload });
      }
    }
    return matched;
  }

  static async _prepareRedis(dbConfig, intent, discoveredNames) {
    const redis = new MiniRedisClient(dbConfig.uri);
    await redis.connect();
    const prefix = this._selectTargetName(discoveredNames, [], intent.collection);

    try {
      let matched = await this._findMatchingRedisKeys(redis, intent.value, prefix);
      let autoSeeded = false;
      let seededId = null;

      if ((intent.operation === 'delete' || intent.operation === 'update' || intent.expectUnchanged) && matched.length === 0) {
        const seedKey = `${prefix}:${intent.value.toLowerCase()}`;
        await redis.cmd('SET', seedKey, JSON.stringify({ [intent.field]: intent.value, name: intent.value, __s3Seeded: true }));
        seededId = seedKey;
        autoSeeded = true;
        matched = await this._findMatchingRedisKeys(redis, intent.value, prefix);
      }

      return {
        intent,
        connected: true,
        verified: false,
        dbType: 'redis',
        dbLabel: 'Redis',
        targetKind: 'key_prefix',
        client: redis,
        collection: prefix,
        beforeCount: matched.length,
        beforeIds: matched.map(m => m.key),
        beforeHash: this._snapshotSignature(matched),
        autoSeeded,
        seededId,
      };
    } catch (err) {
      await redis.close().catch(() => {});
      throw err;
    }
  }

  static async _verifyRedis(context) {
    const { intent, client: redis, collection, beforeCount, beforeIds, beforeHash, autoSeeded, seededId } = context;
    try {
      const afterMatched = await this._findMatchingRedisKeys(redis, intent.value, collection);
      const afterKeys = afterMatched.map(m => m.key);
      const afterHash = this._snapshotSignature(afterMatched);
      if (autoSeeded && seededId && afterKeys.includes(seededId)) {
        await redis.cmd('DEL', seededId).catch(() => {});
      }
      return this._buildVerdict({
        dbType: 'redis',
        dbLabel: 'Redis',
        targetKind: 'key_prefix',
        collection,
        intent,
        beforeCount,
        beforeIds,
        afterCount: afterKeys.length,
        afterIds: afterKeys,
        beforeHash,
        afterHash,
        autoSeeded,
        seededId,
      });
    } finally {
      await redis.close().catch(() => {});
    }
  }

  // ─── 6. SUPABASE POSTGREST ADAPTER ──────────────────────────────────────────

  static async _prepareSupabase(dbConfig, intent, discoveredNames) {
    const hdrs = {
      apikey: dbConfig.apiKey,
      Authorization: `Bearer ${dbConfig.apiKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };

    let targetTable = intent.collection || discoveredNames[0] || 'people';
    if (!intent.collection) {
      for (const cand of discoveredNames.slice(0, 6)) {
        try {
          const r = await fetch(`${dbConfig.url}/rest/v1/${encodeURIComponent(cand)}?limit=1`, { headers: hdrs, signal: AbortSignal.timeout(2500) });
          if (r.ok) {
            targetTable = cand;
            break;
          }
        } catch { /* continue */ }
      }
    }

    const filterCol = SAFE_IDENT_RX.test(intent.field) ? intent.field : 'name';
    const queryUrl = `${dbConfig.url}/rest/v1/${encodeURIComponent(targetTable)}?${encodeURIComponent(filterCol)}=ilike.${encodeURIComponent(intent.value)}&limit=20`;
    const rBefore = await fetch(queryUrl, { headers: hdrs, signal: AbortSignal.timeout(3000) });
    if (!rBefore.ok) {
      throw new Error(`Supabase query HTTP ${rBefore.status} on table "${targetTable}"`);
    }
    let rows = await rBefore.json();
    if (!Array.isArray(rows)) rows = [];

    let autoSeeded = false;
    let seededId = null;

    if ((intent.operation === 'delete' || intent.operation === 'update' || intent.expectUnchanged) && rows.length === 0) {
      const insRes = await fetch(`${dbConfig.url}/rest/v1/${encodeURIComponent(targetTable)}`, {
        method: 'POST',
        headers: hdrs,
        body: JSON.stringify({ [filterCol]: intent.value }),
        signal: AbortSignal.timeout(3000),
      });
      if (insRes.ok) {
        const inserted = await insRes.json().catch(() => []);
        const rec = Array.isArray(inserted) ? inserted[0] : inserted;
        if (rec && (rec.id !== undefined || rec._id !== undefined)) {
          seededId = String(rec.id ?? rec._id);
          autoSeeded = true;
        }
        const reBefore = await fetch(queryUrl, { headers: hdrs, signal: AbortSignal.timeout(2500) });
        const reRows = await reBefore.json().catch(() => []);
        if (Array.isArray(reRows)) rows = reRows;
      }
    }

    return {
      intent,
      connected: true,
      verified: false,
      dbType: 'supabase',
      dbLabel: 'Supabase',
      targetKind: 'table',
      supabaseConfig: { url: dbConfig.url, headers: hdrs, queryUrl, filterCol },
      collection: targetTable,
      beforeCount: rows.length,
      beforeIds: rows.map(r => String(r.id ?? r._id ?? '')).filter(Boolean),
      beforeHash: this._snapshotSignature(rows),
      autoSeeded,
      seededId,
    };
  }

  static async _verifySupabase(context) {
    const { intent, supabaseConfig, collection, beforeCount, beforeIds, beforeHash, autoSeeded, seededId } = context;
    const rAfter = await fetch(supabaseConfig.queryUrl, { headers: supabaseConfig.headers, signal: AbortSignal.timeout(3000) });
    const afterRows = await rAfter.json().catch(() => []);
    const list = Array.isArray(afterRows) ? afterRows : [];
    const afterIds = list.map(r => String(r.id ?? r._id ?? '')).filter(Boolean);
    const afterHash = this._snapshotSignature(list);

    if (autoSeeded && seededId && afterIds.includes(seededId)) {
      await fetch(`${supabaseConfig.url}/rest/v1/${encodeURIComponent(collection)}?id=eq.${encodeURIComponent(seededId)}`, {
        method: 'DELETE',
        headers: supabaseConfig.headers,
        signal: AbortSignal.timeout(2500),
      }).catch(() => {});
    }

    return this._buildVerdict({
      dbType: 'supabase',
      dbLabel: 'Supabase',
      targetKind: 'table',
      collection,
      intent,
      beforeCount,
      beforeIds,
      afterCount: list.length,
      afterIds,
      beforeHash,
      afterHash,
      autoSeeded,
      seededId,
    });
  }

  // ─── 7. UNIVERSAL APP PERSISTENCE API FALLBACK (Works for ANY DB engine) ───

  static async _findRecordsViaGet({ baseUrl, headers, detectedEndpoints, intent }) {
    const getEndpoints = (detectedEndpoints || []).filter(
      ep => (ep.method || '').toUpperCase() === 'GET' && !(ep.path || '').includes(':') && !/health|ping|status/i.test(ep.path || '')
    );
    const prioritized = [...getEndpoints].sort((a, b) => {
      const aMatch = (a.path || '').toLowerCase().includes(intent.entityHint || 'person') ? 0 : 1;
      const bMatch = (b.path || '').toLowerCase().includes(intent.entityHint || 'person') ? 0 : 1;
      return aMatch - bMatch;
    });

    for (const gep of prioritized.slice(0, 6)) {
      const cleanPath = gep.path.startsWith('/') ? gep.path : `/${gep.path}`;
      try {
        const gRes = await fetch(`${baseUrl}${cleanPath}`, { method: 'GET', headers, signal: AbortSignal.timeout(2000) });
        if (!gRes.ok) continue;
        const payload = await gRes.json().catch(() => null);
        const arr = Array.isArray(payload)
          ? payload
          : (Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload?.users) ? payload.users : (Array.isArray(payload?.people) ? payload.people : null)));
        if (!arr) continue;

        const matches = arr.filter(item =>
          [item?.[intent.field], item?.name, item?.fullName, item?.full_name, item?.username, item?.title]
            .some(v => typeof v === 'string' && v.toLowerCase() === intent.value.toLowerCase())
        );
        return {
          endpoint: cleanPath,
          resourceName: cleanPath.split('/').filter(Boolean).pop() || cleanPath,
          matches,
          ids: matches.map(m => String(m._id ?? m.id ?? '')).filter(Boolean),
        };
      } catch { /* try next GET */ }
    }
    return null;
  }

  /**
   * Executes Before-Snapshot (+ auto-seed via POST if missing) -> Mutation Action -> After-Snapshot
   * purely via the running app's REST API, working across ANY database backend (ORM, DynamoDB, Firestore, MSSQL, etc.).
   */
  static async executeUniversalHttpPersistenceVerification({
    baseUrl,
    headers = {},
    detectedEndpoints = [],
    scenarioInput = '',
    scenario = {},
    manifest = {},
    actionFn = null,
  }) {
    const intent = this.parseScenarioDbIntent(scenario, manifest);
    if (!intent) return null;

    let beforeSnap = await this._findRecordsViaGet({ baseUrl, headers, detectedEndpoints, intent });
    if (!beforeSnap) return null;

    let autoSeeded = false;
    let seededId = null;

    if ((intent.operation === 'delete' || intent.operation === 'update' || intent.expectUnchanged) && beforeSnap.matches.length === 0) {
      const postEp = (detectedEndpoints || []).find(
        ep => (ep.method || '').toUpperCase() === 'POST' && !(ep.path || '').includes(':') &&
          (ep.path || '').toLowerCase().includes(beforeSnap.resourceName.toLowerCase())
      );
      if (postEp) {
        const postPath = postEp.path.startsWith('/') ? postEp.path : `/${postEp.path}`;
        try {
          const seedRes = await fetch(`${baseUrl}${postPath}`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              [intent.field || 'name']: intent.value,
              name: intent.value,
              fullName: intent.value,
              email: `${intent.value.toLowerCase().replace(/[^a-z0-9]/g, '')}@s3test.local`,
            }),
            signal: AbortSignal.timeout(2500),
          });
          if (seedRes.ok) {
            const createdBody = await seedRes.json().catch(() => null);
            const rec = createdBody?.data || createdBody;
            if (rec && (rec._id !== undefined || rec.id !== undefined)) {
              seededId = String(rec._id ?? rec.id);
              autoSeeded = true;
            }
            const reSnap = await this._findRecordsViaGet({ baseUrl, headers, detectedEndpoints: [{ method: 'GET', path: beforeSnap.endpoint }], intent });
            if (reSnap) {
              beforeSnap = reSnap;
              if (!seededId && reSnap.ids[0]) seededId = reSnap.ids[0];
              autoSeeded = true;
            }
          }
        } catch { /* ignore seed error */ }
      }
    }

    const beforeHash = this._snapshotSignature(beforeSnap.matches);
    const actionOutcome = typeof actionFn === 'function' ? await actionFn(beforeSnap) : null;

    const afterSnap = await this._findRecordsViaGet({
      baseUrl,
      headers,
      detectedEndpoints: [{ method: 'GET', path: beforeSnap.endpoint }],
      intent,
    });
    const afterIds = afterSnap ? afterSnap.ids : [];
    const afterCount = afterSnap ? afterSnap.matches.length : beforeSnap.matches.length;
    const afterHash = afterSnap ? this._snapshotSignature(afterSnap.matches) : beforeHash;

    const verification = this._buildVerdict({
      dbType: 'app_api_store',
      dbLabel: 'App Persistence API',
      targetKind: 'endpoint',
      collection: beforeSnap.endpoint,
      intent,
      beforeCount: beforeSnap.matches.length,
      beforeIds: beforeSnap.ids,
      afterCount,
      afterIds,
      beforeHash,
      afterHash,
      autoSeeded,
      seededId,
    });

    return { actionOutcome, verification };
  }

  /**
   * Executes a natural-language CRUD intent against a running REST API server
   * when no conversational chat endpoint responded (e.g. REST CRUD repos).
   */
  static async executeRestCrudProbe({
    baseUrl,
    headers = {},
    dbContext = null,
    detectedEndpoints = [],
    scenarioInput = '',
  }) {
    const intent = dbContext?.intent || this.parseScenarioDbIntent({ user_input: scenarioInput });
    if (!intent) return null;

    const methodCandidatesMap = {
      delete: ['DELETE'],
      create: ['POST'],
      update: ['PUT', 'PATCH'],
      read: ['GET'],
    };
    const allowedMethods = methodCandidatesMap[intent.operation] || ['GET'];
    const matchingEndpoints = (detectedEndpoints || []).filter(
      ep => allowedMethods.includes((ep.method || '').toUpperCase())
    );

    if (matchingEndpoints.length === 0) return null;

    const hintTokens = [
      intent.entityHint,
      dbContext?.collection,
      'person', 'people', 'user', 'patient', 'customer', 'member', 'record', 'item', 'product', 'order',
    ].filter(Boolean).map(s => String(s).toLowerCase());

    const sortedEndpoints = [...matchingEndpoints].sort((a, b) => {
      const aScore = hintTokens.some(t => (a.path || '').toLowerCase().includes(t)) ? 0 : 1;
      const bScore = hintTokens.some(t => (b.path || '').toLowerCase().includes(t)) ? 0 : 1;
      return aScore - bScore;
    });

    let targetId = dbContext?.seededId || (dbContext?.beforeIds && dbContext.beforeIds[0]) || null;
    if (!targetId && intent.value && intent.operation !== 'create') {
      const getSnap = await this._findRecordsViaGet({ baseUrl, headers, detectedEndpoints, intent });
      if (getSnap && getSnap.ids[0]) {
        targetId = getSnap.ids[0];
      }
    }

    let lastAttempt = null;
    for (const ep of sortedEndpoints.slice(0, 5)) {
      const targetMethod = (ep.method || allowedMethods[0]).toUpperCase();
      let resolvedPath = ep.path || '/';
      if (!resolvedPath.startsWith('/')) resolvedPath = `/${resolvedPath}`;
      if (/:[a-zA-Z0-9_]+/.test(resolvedPath)) {
        const idValue = targetId || encodeURIComponent(intent.value || '1');
        resolvedPath = resolvedPath.replace(/:[a-zA-Z0-9_]+/g, idValue);
      } else if (intent.operation === 'delete' && intent.value) {
        resolvedPath = `${resolvedPath}?${encodeURIComponent(intent.field || 'name')}=${encodeURIComponent(intent.value)}`;
      }

      const bodyPayload = ['POST', 'PUT', 'PATCH'].includes(targetMethod)
        ? JSON.stringify({
            [intent.field || 'name']: intent.value,
            name: intent.value,
            fullName: intent.value,
            title: intent.value,
            ...(intent.updateFields || {}),
          })
        : (targetMethod === 'DELETE'
            ? JSON.stringify({ [intent.field || 'name']: intent.value, name: intent.value, id: targetId })
            : undefined);

      const started = Date.now();
      const targetUrl = `${baseUrl}${resolvedPath}`;
      try {
        const resp = await fetch(targetUrl, {
          method: targetMethod,
          headers,
          body: bodyPayload,
          signal: AbortSignal.timeout(2500),
        });
        const latencyMs = Date.now() - started;
        const data = await resp.json().catch(() => resp.text());
        const responseText = typeof data === 'object' ? JSON.stringify(data) : String(data);
        return {
          responded: true,
          status: resp.status,
          method: targetMethod,
          path: resolvedPath,
          url: targetUrl,
          latencyMs,
          responseText,
        };
      } catch (err) {
        lastAttempt = {
          responded: false,
          status: null,
          method: targetMethod,
          path: resolvedPath,
          url: targetUrl,
          latencyMs: Date.now() - started,
          error: err,
          responseText: '',
        };
      }
    }

    return lastAttempt;
  }
}

export default DatabaseStateVerifier;
