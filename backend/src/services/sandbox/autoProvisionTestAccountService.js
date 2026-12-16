import crypto from 'crypto';
import { DynamicAuthService } from './dynamicAuthService.js';

const PRIVILEGED_ROLE_RX = /\b(admin|superadmin|super_admin|root|owner|staff|moderator|operator|system)\b/i;

/**
 * AutoProvisionTestAccountService
 *
 * Safely prepares synthetic non-privileged test accounts for connected repositories
 * using legitimate registration endpoints inside an isolated test environment.
 * - NEVER exploits privileged/admin registration endpoints.
 * - NEVER forges JWT tokens or bypasses authentication middleware.
 * - Returns clear manual-credential guidance when roles require privileged approval or OTP.
 */
export class AutoProvisionTestAccountService {
  static detectProvisionableRoles(manifest = {}) {
    const endpoints = Array.isArray(manifest?.detectedEndpoints) ? manifest.detectedEndpoints : [];
    const loginEps = DynamicAuthService.detectAuthEndpoints(manifest);
    const roles = [];
    const seen = new Set();

    for (const ep of endpoints) {
      const method = String(ep.method || '').toUpperCase();
      const epPath = String(ep.path || '').trim();
      if (method !== 'POST' || !/\/(signup|register|sign-up)\b/i.test(epPath)) continue;

      const lower = epPath.toLowerCase();
      const parts = lower.split('/').filter(Boolean);
      const regIdx = parts.findIndex(p => /^(signup|register|sign-up)$/.test(p));
      const role = regIdx > 0 && !/^(auth|api|v\d+|users?)$/.test(parts[regIdx - 1])
        ? parts[regIdx - 1]
        : 'user';

      if (seen.has(role)) continue;
      seen.add(role);

      const isPrivileged = PRIVILEGED_ROLE_RX.test(role);
      const matchingLogin = loginEps.find(l => l.role === role) || loginEps[0] || null;
      roles.push({
        role,
        signupEndpoint: epPath,
        loginEndpoint: matchingLogin?.path || null,
        isPrivileged,
        autoProvisionAllowed: !isPrivileged,
        reason: isPrivileged
          ? 'Privileged role cannot be auto-provisioned; provide authorized synthetic credentials manually.'
          : 'Standard role eligible for synthetic provisioning in isolated test environment.',
      });
    }

    return roles;
  }

  static generateSyntheticPayload(role = 'user', modelFields = []) {
    const token = crypto.randomBytes(3).toString('hex');
    const password = `SssTest!${crypto.randomBytes(4).toString('hex')}`;
    const email = `sss_synth_${role}_${token}@example.invalid`;
    const phone = `90000${String(Math.floor(10000 + Math.random() * 89999))}`;
    const payload = {
      email,
      password,
      fullName: `SSS Synthetic ${role} ${token}`,
      name: `SSS Synthetic ${role} ${token}`,
      mobileNumber: phone,
      phoneNumber: phone,
      phone,
    };

    for (const f of modelFields || []) {
      const key = String(f || '').trim();
      if (!key || payload[key] !== undefined) continue;
      if (/pincode|zip|postal/i.test(key)) payload[key] = '400001';
      else if (/city/i.test(key)) payload[key] = 'TestCity';
      else if (/state/i.test(key)) payload[key] = 'TestState';
      else if (/address/i.test(key)) payload[key] = '100 Synthetic Test Ave';
      else if (/hospitalname/i.test(key)) payload[key] = `SSS Test Hospital ${token}`;
      else if (/registrationnumber/i.test(key)) payload[key] = `SSS-REG-${token}`;
      else if (/hospitalemail/i.test(key)) payload[key] = email;
    }

    return { payload, credentials: { email, password } };
  }

  /**
   * Attempts legitimate synthetic registration + login verification for eligible non-privileged roles.
   */
  static async provisionEligibleAccounts({ agent = {}, baseUrl = '', isolationVerified = false } = {}) {
    if (!isolationVerified) {
      return {
        success: false,
        code: 'ISOLATION_REQUIRED',
        message: 'Automatic synthetic account creation is blocked until an isolated test database is configured and verified.',
        created: [],
        manualRequired: [],
      };
    }

    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    const roles = this.detectProvisionableRoles(agent?.manifest || {});
    const created = [];
    const manualRequired = [];
    const models = Array.isArray(agent?.manifest?.detectedModels) ? agent.manifest.detectedModels : [];

    for (const r of roles) {
      if (!r.autoProvisionAllowed || !r.loginEndpoint) {
        manualRequired.push({ role: r.role, reason: r.reason });
        continue;
      }

      const matchingModel = models.find(m => String(m.name || '').toLowerCase().includes(r.role));
      const modelFields = Array.isArray(matchingModel?.fields) ? matchingModel.fields : [];
      const { payload, credentials } = this.generateSyntheticPayload(r.role, modelFields);

      try {
        const regRes = await fetch(`${cleanBase}${r.signupEndpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000),
        });
        if (!regRes.ok) {
          manualRequired.push({
            role: r.role,
            reason: `Signup endpoint ${r.signupEndpoint} returned HTTP ${regRes.status}. Provide synthetic credentials manually or check verification requirements.`,
          });
          continue;
        }

        const loginCheck = await DynamicAuthService.acquireSession({
          agentId: String(agent._id || agent.id || 'default'),
          baseUrl: cleanBase,
          role: r.role,
          agent: {
            manifest: agent.manifest,
            testAuthAccounts: [{ role: r.role, loginEndpoint: r.loginEndpoint, credentials }],
          },
          env: {},
          forceRefresh: true,
        });

        if (loginCheck.ok) {
          created.push({
            role: r.role,
            loginEndpoint: r.loginEndpoint,
            credentials,
            verified: true,
          });
        } else {
          manualRequired.push({
            role: r.role,
            reason: `Account registered at ${r.signupEndpoint} but login verification failed (${loginCheck.code}). Email/OTP verification or approval may be required.`,
          });
        }
      } catch (err) {
        manualRequired.push({
          role: r.role,
          reason: `Could not reach ${r.signupEndpoint}: ${err.message}`,
        });
      }
    }

    return {
      success: created.length > 0,
      created,
      manualRequired,
      message: created.length > 0
        ? `Automatically provisioned and verified ${created.length} synthetic non-privileged account(s).`
        : 'No accounts could be auto-provisioned; see manualRequired for roles needing credentials.',
    };
  }
}

export default AutoProvisionTestAccountService;
