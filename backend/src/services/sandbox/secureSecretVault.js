/**
 * Secure In-Memory Execution-Scoped Secret Vault
 * Holds user-supplied API keys and credentials in volatile memory for the duration
 * of an execution session. Never writes secrets to repository files, never exposes
 * them in logs, and redacts sensitive strings from output.
 */
export class SecureSecretVault {
  // Map: agentId -> { [key]: string }
  static vault = new Map();

  /**
   * Stores execution-scoped configuration secrets in volatile memory.
   */
  static storeSecrets(agentId, secrets = {}) {
    if (!agentId) return;
    const existing = this.vault.get(agentId) || {};
    this.vault.set(agentId, { ...existing, ...secrets });
  }

  /**
   * Retrieves active secrets for a specific agent execution session.
   */
  static getSecrets(agentId) {
    if (!agentId) return {};
    return { ...(this.vault.get(agentId) || {}) };
  }

  /**
   * Purges all secrets for an agent when the sandbox or session terminates.
   */
  static purgeSecrets(agentId) {
    if (!agentId) return;
    this.vault.delete(agentId);
  }

  /**
   * Redacts sensitive secret values from logs, stdout, stderr, or reports.
   */
  static redact(text = '', agentId = null) {
    if (!text || typeof text !== 'string') return text;

    let redacted = text;

    // 1. Redact specific secrets stored for this agent
    if (agentId && this.vault.has(agentId)) {
      const secrets = this.vault.get(agentId);
      for (const [k, val] of Object.entries(secrets)) {
        if (typeof val === 'string' && val.length > 3) {
          const escaped = val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          redacted = redacted.replace(new RegExp(escaped, 'g'), '[REDACTED_SECRET]');
        }
      }
    }

    // 2. Generic pattern redaction for common API keys and tokens (avoid re-redacting already masked strings)
    redacted = redacted
      .replace(/(AIzaSy[0-9A-Za-z-_]{33})/g, '[REDACTED_GEMINI_KEY]')
      .replace(/(sk-proj-[0-9A-Za-z-_]{30,})/g, '[REDACTED_OPENAI_KEY]')
      .replace(/(sk-ant-[0-9A-Za-z-_]{30,})/g, '[REDACTED_ANTHROPIC_KEY]')
      .replace(/(ghp_[0-9A-Za-z]{36})/g, '[REDACTED_GITHUB_TOKEN]')
      .replace(/((?:password|secret|key|token|auth)["']?\s*[:=]\s*["']?)(?!\[REDACTED)([^\s"',`]{6,})/gi, '$1[REDACTED]');

    return redacted;
  }

  /**
   * Validates submitted user configuration against requirement schema rules.
   */
  static validate(submittedConfig = {}, schema = { requirements: [] }) {
    const errors = {};
    const sanitized = {};

    const requirements = schema.requirements || [];

    for (const req of requirements) {
      const rawVal = submittedConfig[req.key];
      const valStr = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';

      // Check required
      if (req.required && (!valStr || valStr === '')) {
        errors[req.key] = `${req.label || req.key} is required.`;
        continue;
      }

      if (valStr) {
        // Validate URL format if type is url
        if (req.type === 'url') {
          const urlPattern = /^(https?|mongodb(\+srv)?|postgres(ql)?|mysql|redis(s)?):\/\/[^\s$.?#].[^\s]*$/i;
          if (!urlPattern.test(valStr)) {
            errors[req.key] = 'Must be a valid URL starting with http://, https://, or database protocol (e.g. mongodb+srv://).';
            continue;
          }
        }

        // Validate number if type is number (skip if defaultValue itself is non-numeric, e.g. model name)
        if (req.type === 'number') {
          const defaultIsNonNumeric = req.defaultValue !== null && req.defaultValue !== undefined && isNaN(Number(req.defaultValue));
          const num = Number(valStr);
          if (!defaultIsNonNumeric && isNaN(num)) {
            errors[req.key] = 'Must be a valid number.';
            continue;
          }
        }

        sanitized[req.key] = valStr;
      } else if (req.defaultValue !== null && req.defaultValue !== undefined) {
        sanitized[req.key] = req.defaultValue;
      }
    }

    // Preserve any additional custom environment variables supplied by the user
    const knownKeys = new Set(requirements.map(r => r.key));
    for (const [rawKey, rawVal] of Object.entries(submittedConfig || {})) {
      const cleanKey = String(rawKey || '').trim();
      if (!cleanKey || knownKeys.has(cleanKey)) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cleanKey)) {
        errors[cleanKey] = 'Environment variable name must start with a letter or underscore and contain only letters, numbers, and underscores.';
        continue;
      }
      const valStr = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';
      if (valStr !== '') {
        sanitized[cleanKey] = valStr;
      }
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors,
      sanitized,
    };
  }
}

export function redactSecrets(text = '', agentId = null) {
  return SecureSecretVault.redact(text, agentId);
}

export default SecureSecretVault;
