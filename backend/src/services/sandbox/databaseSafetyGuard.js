/**
 * DatabaseSafetyGuard
 *
 * Fail-closed architectural safeguard protecting:
 * 1. SSS Agent's control-plane database (process.env.MONGODB_URI)
 * 2. Original connected repository databases
 *
 * Prohibits destructive operations (dropDatabase, DROP DATABASE, TRUNCATE,
 * dropCollection, unrestricted deleteMany({})) in automated testing & rollback workflows.
 */

const DESTRUCTIVE_PATTERNS = [
  { code: 'DROP_DATABASE_FORBIDDEN', rx: /\bdropDatabase\s*\(/i, label: 'dropDatabase()' },
  { code: 'DROP_DATABASE_SQL_FORBIDDEN', rx: /\bDROP\s+DATABASE\b/i, label: 'DROP DATABASE' },
  { code: 'TRUNCATE_FORBIDDEN', rx: /\bTRUNCATE\s+(?:TABLE\s+)?/i, label: 'TRUNCATE' },
  { code: 'DROP_COLLECTION_FORBIDDEN', rx: /\bdropCollection\s*\(|\.drop\s*\(\s*\)/i, label: 'dropCollection() / .drop()' },
  { code: 'UNRESTRICTED_DELETE_MANY_FORBIDDEN', rx: /\.deleteMany\s*\(\s*\{\s*\}\s*\)/i, label: 'unrestricted deleteMany({})' },
];

export class DatabaseSafetyGuard {
  /**
   * Parses a database URI into strict identity components.
   * Never silently drops trailing slashes or substitutes default DB names without flagging it.
   */
  static parseDatabaseIdentity(uri = '') {
    const raw = String(uri || '').trim();
    if (!raw) return null;

    if (/^sqlite:/i.test(raw) || /\.sqlite3?$/i.test(raw)) {
      const filePath = raw.replace(/^sqlite:/i, '');
      return {
        protocol: 'sqlite',
        host: 'local-file',
        clusterKey: 'local-file',
        dbName: filePath,
        hasExplicitDbName: Boolean(filePath),
        normalizedTarget: `sqlite:${filePath.toLowerCase()}`,
      };
    }

    const match = raw.match(/^(mongodb(?:\+srv)?|postgres(?:ql)?|mysql):\/\/(?:[^@/?#]+@)?([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i);
    if (!match) return null;

    const protocol = match[1].toLowerCase().replace('+srv', '').replace('postgresql', 'postgres');
    const host = match[2].toLowerCase().split(',')[0].split(':')[0];
    const rawPath = (match[3] || '').replace(/^\/+/, '');
    const explicitDbName = rawPath.split('/')[0] || '';
    const effectiveDbName = explicitDbName || (protocol === 'mongodb' ? 'test' : '');

    return {
      protocol,
      host,
      clusterKey: host,
      dbName: effectiveDbName.toLowerCase(),
      hasExplicitDbName: Boolean(explicitDbName),
      normalizedTarget: `${protocol}://${host}/${effectiveDbName.toLowerCase()}`,
    };
  }

  /**
   * Builds the server-side protected database registry containing:
   * - SSS Agent's control-plane database (entire cluster host protected!)
   * - Original connected repository database (exact host + dbName protected!)
   */
  static buildProtectedRegistry({ controlPlaneUri = process.env.MONGODB_URI || '', originalRepoUri = '' } = {}) {
    const controlPlane = this.parseDatabaseIdentity(controlPlaneUri);
    const originalRepo = this.parseDatabaseIdentity(originalRepoUri);
    return {
      controlPlane,
      originalRepo,
    };
  }

  /**
   * Fails closed unless targetUri is conclusively verified as a separate,
   * non-control-plane, non-original-repo test database.
   */
  static assertSafeForSandboxWrite(targetUri = '', options = {}) {
    const target = this.parseDatabaseIdentity(targetUri);
    if (!target) {
      return { safe: false, code: 'INVALID_TARGET_URI', reason: 'Target database URI is empty or unparseable (fail-closed).' };
    }

    if (target.protocol !== 'sqlite' && !target.hasExplicitDbName) {
      return {
        safe: false,
        code: 'MISSING_DATABASE_NAME',
        reason: `Target URI for host "${target.host}" omits an explicit database name (fail-closed).`,
      };
    }

    const registry = this.buildProtectedRegistry({
      controlPlaneUri: options.controlPlaneUri !== undefined ? options.controlPlaneUri : (process.env.MONGODB_URI || ''),
      originalRepoUri: options.originalRepoUri || '',
    });

    // 1. NEVER allow ANY write/test operation on SSS Agent's control-plane cluster/database
    if (registry.controlPlane && target.host === registry.controlPlane.host) {
      return {
        safe: false,
        code: 'CONTROL_PLANE_DB_PROTECTED',
        reason: `Blocked: target host "${target.host}" belongs to SSS Agent's protected control-plane database cluster.`,
      };
    }

    // 2. NEVER allow sandbox write/rollback against the original connected repository database
    if (registry.originalRepo && target.normalizedTarget === registry.originalRepo.normalizedTarget) {
      return {
        safe: false,
        code: 'ORIGINAL_REPO_DB_PROTECTED',
        reason: `Blocked: target "${target.normalizedTarget}" is the original connected repository database.`,
      };
    }

    // 3. Require explicit isolated naming prefix unless caller opted in to a pre-approved dedicated test DB
    if (target.protocol !== 'sqlite' && !options.allowCustomTestDbName && !target.dbName.startsWith('sss_test_')) {
      return {
        safe: false,
        code: 'UNVERIFIED_TEST_DB_NAME',
        reason: `Blocked: target database "${target.dbName}" does not match the isolated prefix "sss_test_".`,
      };
    }

    // 4. Optional isolation marker verification
    if (options.requireIsolationMarker && !options.isolationMarkerValid) {
      return {
        safe: false,
        code: 'INVALID_ISOLATION_MARKER',
        reason: 'Blocked: isolation marker document (__sss_isolation_meta) is missing or invalid.',
      };
    }

    return { safe: true, target };
  }

  /**
   * Blocks destructive database/collection commands in automated testing & rollback code.
   */
  static assertSafeOperation(operationText = '') {
    const text = String(operationText || '');
    for (const p of DESTRUCTIVE_PATTERNS) {
      if (p.rx.test(text)) {
        return {
          safe: false,
          code: p.code,
          reason: `Blocked prohibited destructive operation: ${p.label}.`,
        };
      }
    }
    return { safe: true };
  }

  /**
   * Strips SSS Agent control-plane credentials if they match process.env values
   * so they are never leaked into a connected repository's sandbox environment.
   */
  static scrubControlPlaneEnv(env = {}, repoOwnEnv = {}) {
    const out = { ...(env || {}) };
    const cpMongo = process.env.MONGODB_URI;
    if (cpMongo && out.MONGODB_URI === cpMongo && repoOwnEnv?.MONGODB_URI !== cpMongo) {
      delete out.MONGODB_URI;
    }
    if (cpMongo && out.MONGO_URI === cpMongo && repoOwnEnv?.MONGO_URI !== cpMongo) {
      delete out.MONGO_URI;
    }
    if (process.env.JWT_SECRET && out.JWT_SECRET === process.env.JWT_SECRET && repoOwnEnv?.JWT_SECRET !== process.env.JWT_SECRET) {
      delete out.JWT_SECRET;
    }
    return out;
  }
}

export default DatabaseSafetyGuard;
