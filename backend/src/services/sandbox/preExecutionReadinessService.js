import dns from 'node:dns/promises';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { RuntimeEntryPointResolver } from './runtimeEntryPointResolver.js';
import { DatabaseStateVerifier } from './databaseStateVerifier.js';
import { SecureSecretVault } from './secureSecretVault.js';

function redactConnectionUri(uri = '') {
  return String(uri || '').replace(
    /((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis(?:s)?):\/\/[^:/\s]+:)([^@/\s]+)(@)/i,
    '$1***REDACTED***$3'
  );
}

function extractDbHostFromUri(uri = '') {
  const m = String(uri || '').match(/^(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis(?:s)?):\/\/(?:[^@/]+@)?([^/?#,]+)/i);
  if (!m) return null;
  const hostPort = m[1].trim();
  return hostPort.split(':')[0] || null;
}

/**
 * PreExecutionReadinessService
 *
 * Generic pre-execution gate verifying repository availability, env vars, dependencies,
 * database DNS SRV/TXT/A resolution & connectivity, and startup readiness BEFORE running
 * any test scenarios. Never mocks/substitutes databases or exposes credentials.
 */
export class PreExecutionReadinessService {
  static async _resolveDnsWithDiagnosis(host, isMongoSrv) {
    const systemResult = { srv: null, srvError: null, txt: null, txtError: null, a: null, aError: null };
    if (isMongoSrv) {
      try {
        systemResult.srv = await dns.resolveSrv(`_mongodb._tcp.${host}`);
      } catch (err) {
        systemResult.srvError = { code: err.code || 'DNS_ERROR', message: err.message };
      }
      try {
        systemResult.txt = await dns.resolveTxt(host);
      } catch (err) {
        systemResult.txtError = { code: err.code || 'DNS_ERROR', message: err.message };
      }
    } else {
      try {
        systemResult.a = await dns.resolve4(host);
      } catch (err) {
        systemResult.aError = { code: err.code || 'DNS_ERROR', message: err.message };
      }
    }

    const systemOk = isMongoSrv ? Boolean(systemResult.srv?.length) : Boolean(systemResult.a?.length);
    if (systemOk) {
      return { ok: true, host, systemResult, publicResult: null, diagnosis: 'OK' };
    }

    // Cross-check against public DNS resolvers (8.8.8.8, 1.1.1.1) to differentiate local DNS vs nonexistent cluster
    const publicResult = { srv: null, srvError: null, txt: null, txtError: null, a: null, aError: null };
    const pubResolver = new dns.Resolver();
    pubResolver.setServers(['8.8.8.8', '1.1.1.1']);
    try {
      if (isMongoSrv) {
        publicResult.srv = await pubResolver.resolveSrv(`_mongodb._tcp.${host}`);
      } else {
        publicResult.a = await pubResolver.resolve4(host);
      }
    } catch (err) {
      if (isMongoSrv) publicResult.srvError = { code: err.code || 'DNS_ERROR', message: err.message };
      else publicResult.aError = { code: err.code || 'DNS_ERROR', message: err.message };
    }

    const publicOk = isMongoSrv ? Boolean(publicResult.srv?.length) : Boolean(publicResult.a?.length);
    let diagnosis = 'HOST_NOT_FOUND';
    if (publicOk) {
      diagnosis = 'LOCAL_OR_SANDBOX_DNS_BLOCKED';
    } else if ((systemResult.srvError?.code || systemResult.aError?.code) === 'ETIMEOUT') {
      diagnosis = 'DNS_TIMEOUT';
    }

    return { ok: false, host, systemResult, publicResult, diagnosis };
  }

  static async _testMongoConnection(uri) {
    const conn = mongoose.createConnection(uri, {
      serverSelectionTimeoutMS: 4500,
      connectTimeoutMS: 4500,
    });
    try {
      await conn.asPromise();
      await conn.db.command({ ping: 1 });
      return { ok: true };
    } catch (err) {
      const msg = String(err.message || err);
      let code = 'DB_CONNECTION_FAILED';
      if (/ENOTFOUND|querySrv/i.test(msg)) code = 'DB_DNS_NOT_FOUND';
      else if (/authentication failed|bad auth|auth/i.test(msg)) code = 'DB_AUTH_FAILED';
      else if (/IP|whitelist|SSL|TLS|alert number 80|ReplicaSetNoPrimary|ETIMEDOUT|ECONNREFUSED/i.test(msg)) {
        code = 'DB_NETWORK_OR_IP_BLOCKED';
      }
      return { ok: false, code, error: redactConnectionUri(msg) };
    } finally {
      await conn.close().catch(() => {});
    }
  }

  /**
   * Executes full pre-execution readiness verification for any connected repository.
   */
  static async checkReadiness({ agent = {}, effectiveEnv = null, workspaceDir = null, manifest = null } = {}) {
    const checks = [];
    const effectiveManifest = manifest || agent?.manifest || {};
    const effectiveDir = workspaceDir || agent?.workspaceDir || effectiveManifest?.workspaceDir || '';
    const agentId = String(agent?._id || agent?.id || agent?.agentId || '');
    const mergedEnv = {
      ...(effectiveManifest?.environment || {}),
      ...(agent?.environment || {}),
      ...(agentId ? SecureSecretVault.getSecrets(agentId) : {}),
      ...(effectiveEnv || {}),
    };

    const fail = (status, code, title, message, redactedTarget = '', resolutionSteps = []) => ({
      ready: false,
      status, // 'CONFIGURATION_ERROR' | 'INFRASTRUCTURE_ERROR' | 'BLOCKED'
      checkedAt: new Date().toISOString(),
      checks,
      primaryFailure: {
        code,
        category: status === 'CONFIGURATION_ERROR' ? 'Configuration Error' : 'Infrastructure Error',
        title,
        message: redactConnectionUri(message),
        redactedTarget: redactConnectionUri(redactedTarget),
        resolutionSteps,
      },
    });

    // 1. Repository Workspace Availability
    if (!effectiveDir || !fs.existsSync(effectiveDir)) {
      checks.push({ id: 'repository', label: 'Repository Workspace', status: 'FAILED', detail: 'Workspace directory missing on disk.' });
      return fail(
        'CONFIGURATION_ERROR',
        'REPOSITORY_UNAVAILABLE',
        'Repository Workspace Not Available',
        'The cloned workspace directory for this repository does not exist on disk.',
        agent?.repoUrl || agent?.name || '',
        [
          'Reconnect or re-sync the repository from the Repositories page.',
          'Verify the repository URL and branch are accessible.',
        ]
      );
    }
    checks.push({ id: 'repository', label: 'Repository Workspace', status: 'PASSED', detail: 'Workspace directory accessible.' });

    // 2. Entry Point / Startup Target
    const targetRes = await RuntimeEntryPointResolver.resolveExecutionTarget(effectiveDir, {
      manifest: effectiveManifest,
      entrypoint: agent?.entryPoint || effectiveManifest?.entryPoint,
      startCommand: agent?.startCommand || effectiveManifest?.startCommand,
      runtime: agent?.runtime || effectiveManifest?.runtime,
    }).catch(e => ({ ok: false, errorCode: 'ENTRY_POINT_NOT_FOUND', reason: e.message }));

    if (!targetRes.ok) {
      checks.push({ id: 'entrypoint', label: 'Application Entry Point', status: 'FAILED', detail: targetRes.reason || 'No valid entry point found.' });
      return fail(
        'CONFIGURATION_ERROR',
        targetRes.errorCode || 'ENTRY_POINT_NOT_FOUND',
        'Application Entry Point Missing',
        targetRes.reason || 'Could not resolve a runnable entry point or start script.',
        effectiveDir,
        [
          'Ensure package.json defines a valid "start" script or the repository includes an entry file (e.g., server.js, app.js, main.py).',
        ]
      );
    }
    checks.push({ id: 'entrypoint', label: 'Application Entry Point', status: 'PASSED', detail: targetRes.startCommand || targetRes.entryPoint || 'Resolved.' });

    // 3. Required Environment Variables
    const envReqs = Array.isArray(effectiveManifest?.envRequirements) ? effectiveManifest.envRequirements : [];
    const missingRequired = envReqs
      .filter(r => r.required && !r.defaultable && (mergedEnv[r.name] === undefined || String(mergedEnv[r.name]).trim() === ''))
      .map(r => r.name);

    if (missingRequired.length > 0 && process.env.AUTO_INJECT_SANDBOX_MOCKS === 'false') {
      checks.push({ id: 'env', label: 'Environment Variables', status: 'FAILED', detail: `Missing: ${missingRequired.join(', ')}` });
      return fail(
        'CONFIGURATION_ERROR',
        'MISSING_REQUIRED_ENV',
        'Missing Required Environment Variables',
        `Required environment variable(s) not configured: ${missingRequired.join(', ')}`,
        missingRequired.join(', '),
        [
          'Open the repository configuration panel and provide values for all missing environment variables.',
          'Save the configuration and retry the test run.',
        ]
      );
    }
    checks.push({
      id: 'env',
      label: 'Environment Variables',
      status: missingRequired.length > 0 ? 'WARNING' : 'PASSED',
      detail: missingRequired.length > 0
        ? `Optional/unconfigured: ${missingRequired.join(', ')}`
        : `Configured ${Object.keys(mergedEnv).length} environment variable(s).`,
    });

    // 4. Dependency Check (non-blocking warning if node_modules missing, auto-installed during run)
    const hasPkgJson = fs.existsSync(path.join(effectiveDir, 'package.json'));
    const hasNodeModules = fs.existsSync(path.join(effectiveDir, 'node_modules'));
    checks.push({
      id: 'dependencies',
      label: 'Dependencies',
      status: hasPkgJson && !hasNodeModules ? 'WARNING' : 'PASSED',
      detail: hasPkgJson
        ? (hasNodeModules ? 'node_modules present.' : 'node_modules will be installed during preparation.')
        : 'No root package.json detected.',
    });

    // 5. Database DNS SRV/TXT & Live Connectivity Check (never silently replaced with mock!)
    const dbConfigs = DatabaseStateVerifier.extractDatabaseConfigs(mergedEnv, effectiveDir);
    for (const dbCfg of dbConfigs) {
      if (dbCfg.dbType === 'sqlite') {
        const exists = dbCfg.filePath && fs.existsSync(dbCfg.filePath);
        checks.push({
          id: `db_${dbCfg.key}`,
          label: `Database (${dbCfg.dbLabel})`,
          status: exists ? 'PASSED' : 'WARNING',
          detail: exists ? `SQLite file accessible (${path.basename(dbCfg.filePath)}).` : 'SQLite file not yet created.',
        });
        continue;
      }

      if (dbCfg.dbType === 'mongodb' && dbCfg.uri) {
        const isSrv = /^mongodb\+srv:\/\//i.test(dbCfg.uri);
        const host = extractDbHostFromUri(dbCfg.uri);
        const redactedUri = redactConnectionUri(dbCfg.uri);

        if (!host) {
          checks.push({ id: `db_${dbCfg.key}`, label: `Database (${dbCfg.key})`, status: 'FAILED', detail: 'Invalid MongoDB connection URI format.' });
          return fail(
            'CONFIGURATION_ERROR',
            'INVALID_MONGODB_URI',
            'Invalid Database Connection String',
            `Configured ${dbCfg.key} does not contain a valid hostname: ${redactedUri}`,
            redactedUri,
            [
              `Update ${dbCfg.key} in your repository Environment Credentials with a valid mongodb:// or mongodb+srv:// URI.`,
              'Retry the test run after saving.',
            ]
          );
        }

        const dnsCheck = await this._resolveDnsWithDiagnosis(host, isSrv);
        if (!dnsCheck.ok) {
          const srvCode = dnsCheck.systemResult.srvError?.code || dnsCheck.systemResult.aError?.code || 'ENOTFOUND';
          const isLocalBlock = dnsCheck.diagnosis === 'LOCAL_OR_SANDBOX_DNS_BLOCKED';
          checks.push({
            id: `db_dns_${dbCfg.key}`,
            label: `Database DNS (${host})`,
            status: 'FAILED',
            detail: isSrv
              ? `querySrv ${srvCode} _mongodb._tcp.${host} (public DNS: ${dnsCheck.publicResult?.srv?.length ? 'RESOLVED' : (dnsCheck.publicResult?.srvError?.code || 'ENOTFOUND')})`
              : `queryA ${srvCode} ${host}`,
          });

          const resolutionSteps = isLocalBlock
            ? [
                `The cluster hostname "${host}" resolves on public DNS (8.8.8.8/1.1.1.1) but failed on the local/sandbox DNS resolver.`,
                'Check local firewall/VPN/corporate proxy DNS settings or sandbox DNS configuration.',
                'Alternatively, use the standard mongodb:// shard seedlist connection string from MongoDB Atlas.',
              ]
            : [
                `The MongoDB hostname "${host}" does not exist in system OR public DNS (8.8.8.8 / 1.1.1.1).`,
                'Open MongoDB Atlas and verify that the cluster exists, is not deleted/paused, and copy the current connection string.',
                `Update ${dbCfg.key} in the repository Environment Credentials with a valid, active isolated test database URI.`,
                'Do not run application tests until database connectivity passes.',
              ];

          return fail(
            'INFRASTRUCTURE_ERROR',
            'DB_DNS_NOT_FOUND',
            isLocalBlock ? 'Database DNS Blocked in Local/Sandbox Resolver' : 'MongoDB Atlas Hostname Not Found (ENOTFOUND)',
            isSrv
              ? `Database DNS SRV lookup failed: querySrv ${srvCode} _mongodb._tcp.${host} (configured via ${dbCfg.key}: ${redactedUri})`
              : `Database DNS lookup failed: ${srvCode} ${host} (configured via ${dbCfg.key}: ${redactedUri})`,
            redactedUri,
            resolutionSteps
          );
        }

        checks.push({
          id: `db_dns_${dbCfg.key}`,
          label: `Database DNS (${host})`,
          status: 'PASSED',
          detail: isSrv ? `SRV resolved (${dnsCheck.systemResult.srv.length} shard record(s)).` : 'DNS A record resolved.',
        });

        const connTest = await this._testMongoConnection(dbCfg.uri);
        if (!connTest.ok) {
          checks.push({ id: `db_conn_${dbCfg.key}`, label: `Database Connectivity (${host})`, status: 'FAILED', detail: connTest.error });
          const steps = connTest.code === 'DB_AUTH_FAILED'
            ? [
                `Verify the database username and password in ${dbCfg.key}.`,
                'Ensure the database user has read/write permissions on the target test database.',
              ]
            : [
                'In MongoDB Atlas Network Access, verify your current IP address (or test environment IP) is allowlisted.',
                'Confirm the cluster is running and not paused.',
                'Verify outbound TCP port 27017 is not blocked by firewall/VPN.',
              ];
          return fail(
            connTest.code === 'DB_AUTH_FAILED' ? 'CONFIGURATION_ERROR' : 'INFRASTRUCTURE_ERROR',
            connTest.code,
            connTest.code === 'DB_AUTH_FAILED' ? 'Database Authentication Failed' : 'Database Connection Failed',
            `Could not connect to MongoDB (${host}): ${connTest.error}`,
            redactedUri,
            steps
          );
        }
        checks.push({ id: `db_conn_${dbCfg.key}`, label: `Database Connectivity (${host})`, status: 'PASSED', detail: 'Ping succeeded.' });
      }
    }

    return {
      ready: true,
      status: 'READY',
      checkedAt: new Date().toISOString(),
      checks,
      primaryFailure: null,
    };
  }
}

export default PreExecutionReadinessService;
