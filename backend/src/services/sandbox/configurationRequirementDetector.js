import fs from 'fs';
import path from 'path';

/**
 * Universal Dynamic Repository Configuration & Requirement Detector
 * Scans repository manifests, environment templates, and source code to identify
 * genuine runtime requirements, classifying them and generating a dynamic form schema.
 */
export class ConfigurationRequirementDetector {
  static CLASSIFICATIONS = {
    REQUIRED_USER_INPUT: 'REQUIRED_USER_INPUT',
    OPTIONAL_USER_INPUT: 'OPTIONAL_USER_INPUT',
    AUTO_DETECTABLE: 'AUTO_DETECTABLE',
    AVAILABLE_IN_REPOSITORY: 'AVAILABLE_IN_REPOSITORY',
    AVAILABLE_IN_SANDBOX: 'AVAILABLE_IN_SANDBOX',
    MOCKABLE_SERVICE: 'MOCKABLE_SERVICE',
    UNAVAILABLE_REQUIREMENT: 'UNAVAILABLE_REQUIREMENT',
    UNKNOWN_REQUIREMENT: 'UNKNOWN_REQUIREMENT',
  };

  static SYSTEM_ENV_VARS = new Set([
    'PORT', 'HOST', 'NODE_ENV', 'PYTHONPATH', 'NODE_PATH', 'PATH', 'PWD', 'HOME',
    'USER', 'CI', 'TEMP', 'TMP', 'SHELL', 'TERM', 'LANG', 'SHLVL', '_',
    'npm_config_prefix', 'npm_package_json', 'MOCK_SERVER_URL', 'MOCK_SERVICES',
  ]);

  static SECRET_REGEX = /(key|secret|token|password|auth|private|cert|credential|bearer)/i;
  static URL_REGEX = /(?:^|_)(url|uri|endpoint|dsn|webhook)(?:_|$)/i;
  static NUMBER_REGEX = /(?:^|_)(port|timeout|max|min|limit|retries|delay|count|ttl|size)(?:_|$)/i;
  static BOOLEAN_REGEX = /(?:^|_)(enable|enabled|disable|disabled|debug|use|is|flag|dry_run|verbose|headless)(?:_|$)/i;

  /**
   * Analyzes a repository workspace directory and produces a dynamic requirement schema.
   * @param {string} projectDir - Absolute path to repository
   * @param {object} options - { existingEnv: {}, allowAutoMock: true }
   * @returns {Promise<object>} Complete configuration schema
   */
  static async detectRequirements(projectDir, options = {}) {
    const existingEnv = options.existingEnv || {};
    const allowAutoMock = options.allowAutoMock !== false;

    if (!fs.existsSync(projectDir)) {
      throw new Error(`Directory does not exist for analysis: ${projectDir}`);
    }

    const files = this._collectFiles(projectDir);
    const requirementsMap = new Map(); // key -> requirementObj

    const getOrCreate = (key) => {
      const cleanKey = key.trim();
      if (!requirementsMap.has(cleanKey)) {
        requirementsMap.set(cleanKey, {
          key: cleanKey,
          label: this._generateLabel(cleanKey),
          description: '',
          type: this._inferType(cleanKey),
          required: false,
          sensitive: this.SECRET_REGEX.test(cleanKey),
          defaultValue: null,
          sources: [],
          detectedLocations: [],
          classification: this.CLASSIFICATIONS.UNKNOWN_REQUIREMENT,
          canMockSafely: this._isMockable(cleanKey),
          canProceedWithout: false,
          validation: null,
        });
      }
      return requirementsMap.get(cleanKey);
    };

    // 1. Inspect .env.example, .env.sample, .env.template, .env.defaults, .env.dist
    this._scanEnvTemplateFiles(files, getOrCreate);

    // 2. Inspect README and documentation
    this._scanDocumentationFiles(files, getOrCreate);

    // 3. Inspect Dockerfile and docker-compose
    this._scanDockerFiles(files, getOrCreate);

    // 4. Inspect package.json / pyproject.toml
    this._scanManifestFiles(files, getOrCreate);

    // 5. Inspect Source Code (.py, .js, .ts, etc.)
    this._scanSourceCodeFiles(files, getOrCreate);

    // Finalize classification & validation rules for all detected requirements
    const allRequirements = [];
    const autoDetected = [];
    const mockableServices = [];
    const userRequirements = [];

    for (const [key, req] of requirementsMap.entries()) {
      if (this.SYSTEM_ENV_VARS.has(key)) {
        req.classification = this.CLASSIFICATIONS.AVAILABLE_IN_SANDBOX;
        req.required = false;
        autoDetected.push(req);
        continue;
      }

      // Check if value already provided by user in existingEnv
      const userValue = existingEnv[key];
      const hasUserValue = userValue !== undefined && String(userValue).trim() !== '';

      if (hasUserValue) {
        req.classification = this.CLASSIFICATIONS.AVAILABLE_IN_REPOSITORY;
        req.required = false;
        req.currentValue = userValue;
      } else if (req.defaultValue !== null && req.defaultValue !== '') {
        // Safe default available: optional for user to customize
        req.classification = this.CLASSIFICATIONS.OPTIONAL_USER_INPUT;
        req.required = false;
        autoDetected.push(req);
      } else if (req.canMockSafely && allowAutoMock) {
        // Can be simulated safely in sandbox (e.g. mock DB URI)
        req.classification = this.CLASSIFICATIONS.MOCKABLE_SERVICE;
        req.required = false;
        mockableServices.push(req);
      } else if (req.required) {
        req.classification = this.CLASSIFICATIONS.REQUIRED_USER_INPUT;
      } else {
        req.classification = this.CLASSIFICATIONS.OPTIONAL_USER_INPUT;
      }

      // Generate description if not populated
      if (!req.description) {
        req.description = this._generateDescription(req);
      }

      // Build validation rules
      req.validation = this._buildValidation(req);

      // Primary source string
      req.source = req.detectedLocations[0] || req.sources[0] || 'Repository Analysis';

      allRequirements.push(req);

      if (req.classification === this.CLASSIFICATIONS.REQUIRED_USER_INPUT ||
          req.classification === this.CLASSIFICATIONS.OPTIONAL_USER_INPUT) {
        userRequirements.push(req);
      }
    }

    // Sort: required first, then sensitive, then alphabetical
    userRequirements.sort((a, b) => {
      if (a.required !== b.required) return a.required ? -1 : 1;
      if (a.sensitive !== b.sensitive) return a.sensitive ? -1 : 1;
      return a.key.localeCompare(b.key);
    });

    const requiresUserInput = userRequirements.some(r => r.required && r.classification === this.CLASSIFICATIONS.REQUIRED_USER_INPUT);

    // Collect custom env keys already present in existingEnv that were not detected in repo
    const customEnv = {};
    for (const [k, v] of Object.entries(existingEnv || {})) {
      if (!requirementsMap.has(k) && v !== undefined && String(v).trim() !== '') {
        customEnv[k] = v;
      }
    }

    return {
      requiresUserInput,
      totalDetected: allRequirements.length,
      requiredCount: userRequirements.filter(r => r.required).length,
      optionalCount: userRequirements.filter(r => !r.required).length,
      requirements: userRequirements,
      autoDetected,
      mockableServices,
      allRequirements,
      customEnv,
    };
  }

  /**
   * Scans .env template files for keys, placeholders, and default values.
   */
  static _scanEnvTemplateFiles(files, getOrCreate) {
    const envFiles = files.filter(f =>
      /^\.env[\.\-_](example|sample|template|defaults|dist)$/i.test(f.name) ||
      f.name.toLowerCase() === '.env.example' ||
      f.name.toLowerCase() === '.env.sample'
    );

    for (const ef of envFiles) {
      try {
        const content = fs.readFileSync(ef.fullPath, 'utf8');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const trimmed = lines[i].trim();
          if (!trimmed) continue;
          const isCommented = trimmed.startsWith('#');
          const stripped = isCommented ? trimmed.replace(/^#+\s*/, '') : trimmed;
          const match = stripped.match(/^([A-Z0-9_]{2,})\s*=\s*(.*)$/);
          if (match) {
            const varName = match[1];
            if (this.SYSTEM_ENV_VARS.has(varName)) continue;

            const rawVal = match[2].trim().replace(/^['"]|['"]$/g, '');
            const item = getOrCreate(varName);
            item.sources.push(ef.name);
            item.detectedLocations.push(`${ef.relativePath}:${i + 1}`);

            const isPlaceholder = !rawVal ||
              /^(your[-_]?|placeholder|changeme|xxx|<|todo|my[-_]|enter[-_])/i.test(rawVal) ||
              rawVal.includes('...');

            if (!isPlaceholder && rawVal.length > 0 && !isCommented) {
              item.defaultValue = rawVal;
              item.required = false;
            } else if (!isCommented) {
              item.required = true;
            }
          }
        }
      } catch {}
    }
  }

  /**
   * Scans README and Markdown documentation for configuration instructions.
   */
  static _scanDocumentationFiles(files, getOrCreate) {
    const docFiles = files.filter(f =>
      /^readme(\.md|\.txt|\.markdown)?$/i.test(f.name) ||
      (f.relativePath.startsWith('docs/') && f.name.endsWith('.md'))
    ).slice(0, 10);

    for (const df of docFiles) {
      try {
        const content = fs.readFileSync(df.fullPath, 'utf8');

        // Look for export VAR=... or VAR=... in code blocks
        const exportMatches = content.matchAll(/export\s+([A-Z0-9_]{2,})\s*=\s*(.*)/g);
        for (const m of exportMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push(df.name);
          item.detectedLocations.push(df.relativePath);
          const val = m[2].trim().replace(/^['"]|['"]$/g, '');
          if (val && !/^(your|<|xxx)/i.test(val)) {
            item.defaultValue = val;
          } else {
            item.required = true;
          }
        }

        // Look for backticked environment variable names
        const backtickMatches = content.matchAll(/`([A-Z0-9_]{3,})`/g);
        for (const m of backtickMatches) {
          const varName = m[1];
          if (this.SECRET_REGEX.test(varName) && !this.SYSTEM_ENV_VARS.has(varName)) {
            const item = getOrCreate(varName);
            item.sources.push(df.name);
            item.detectedLocations.push(df.relativePath);
            item.required = true;
          }
        }
      } catch {}
    }
  }

  /**
   * Scans Dockerfile and docker-compose files.
   */
  static _scanDockerFiles(files, getOrCreate) {
    const dockerFiles = files.filter(f =>
      f.name.toLowerCase() === 'dockerfile' ||
      /docker-compose.*\.ya?ml$/i.test(f.name)
    );

    for (const df of dockerFiles) {
      try {
        const content = fs.readFileSync(df.fullPath, 'utf8');

        const envMatches = content.matchAll(/ENV\s+([A-Z0-9_]{2,})(?:=|\s+)([^\n\r]+)/g);
        for (const m of envMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push(df.name);
          item.detectedLocations.push(df.relativePath);
          const val = m[2].trim().replace(/^['"]|['"]$/g, '');
          if (val && !/^(your|<|xxx)/i.test(val)) {
            item.defaultValue = val;
          }
        }

        const composeEnvMatches = content.matchAll(/^\s*(?:-\s*)?([A-Z0-9_]{2,})(?::|=)\s*(.*)$/gm);
        for (const m of composeEnvMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push(df.name);
          item.detectedLocations.push(df.relativePath);
        }
      } catch {}
    }
  }

  /**
   * Scans package.json scripts and pyproject.toml configuration.
   */
  static _scanManifestFiles(files, getOrCreate) {
    const pkgJson = files.find(f => f.name === 'package.json');
    if (pkgJson) {
      try {
        const content = fs.readFileSync(pkgJson.fullPath, 'utf8');
        const envInScripts = content.matchAll(/(?:cross-env\s+)?([A-Z0-9_]{2,})=([^\s&]+)/g);
        for (const m of envInScripts) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('package.json');
          item.detectedLocations.push('package.json');
          item.defaultValue = m[2];
        }
      } catch {}
    }
  }

  /**
   * Scans source code for direct environment variable usage and API client patterns.
   */
  static _scanSourceCodeFiles(files, getOrCreate) {
    const codeFiles = files.filter(f =>
      /\.(js|ts|mjs|cjs|py|go|java|sh)$/i.test(f.name) &&
      !f.name.endsWith('.min.js') &&
      !f.name.includes('.test.') &&
      !f.name.includes('.spec.')
    ).slice(0, 150);

    for (const cf of codeFiles) {
      try {
        const content = fs.readFileSync(cf.fullPath, 'utf8');

        // Python os.environ['VAR'] -> strictly required (raises KeyError if missing)
        const pyStrictMatches = content.matchAll(/os\.environ\[['"]([A-Z0-9_]+)['"]\]/g);
        for (const m of pyStrictMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('source_code');
          item.detectedLocations.push(`${cf.relativePath}`);
          item.required = true;
        }

        // Python os.getenv('VAR', default) or os.environ.get('VAR', default)
        const pyGetMatches = content.matchAll(/os\.(?:getenv|environ\.get)\(['"]([A-Z0-9_]+)['"](?:\s*,\s*([^)]+))?\)/g);
        for (const m of pyGetMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('source_code');
          item.detectedLocations.push(`${cf.relativePath}`);
          if (m[2]) {
            const rawDefault = m[2].trim().replace(/^['"]|['"]$/g, '');
            if (rawDefault && rawDefault !== 'None') {
              item.defaultValue = rawDefault;
              item.required = false;
            }
          } else if (item.sensitive) {
            item.required = true;
          }
        }

        // Node.js process.env.VAR
        const jsMatches = content.matchAll(/process\.env\.([A-Z0-9_]{2,})/g);
        for (const m of jsMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('source_code');
          item.detectedLocations.push(`${cf.relativePath}`);

          // Check if followed by || default or ?? default
          const subIdx = m.index + m[0].length;
          const following = content.slice(subIdx, subIdx + 50);
          const defaultMatch = following.match(/^\s*(?:\|\||\?\?)\s*['"]([^'"]+)['"]/);
          if (defaultMatch) {
            item.defaultValue = defaultMatch[1];
            item.required = false;
          } else if (item.sensitive) {
            item.required = true;
          }
        }

        // Node.js process.env['VAR'] / process.env["VAR"]
        const jsBracketMatches = content.matchAll(/process\.env\[['"]([A-Z0-9_]{2,})['"]\]/g);
        for (const m of jsBracketMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('source_code');
          item.detectedLocations.push(`${cf.relativePath}`);
          if (item.sensitive) {
            item.required = true;
          }
        }

        // Node.js destructuring: const { VAR1, VAR2 = 'default' } = process.env
        const jsDestructMatches = content.matchAll(/\{\s*([^}\n;]+)\s*\}\s*=\s*process\.env/g);
        for (const m of jsDestructMatches) {
          const parts = m[1].split(',');
          for (const part of parts) {
            const nameMatch = part.trim().match(/^([A-Z0-9_]{2,})(?:\s*=\s*['"]([^'"]*)['"])?/);
            if (!nameMatch) continue;
            const varName = nameMatch[1];
            if (this.SYSTEM_ENV_VARS.has(varName)) continue;
            const item = getOrCreate(varName);
            item.sources.push('source_code');
            item.detectedLocations.push(`${cf.relativePath}`);
            if (nameMatch[2] !== undefined) {
              item.defaultValue = nameMatch[2];
              item.required = false;
            } else if (item.sensitive) {
              item.required = true;
            }
          }
        }

        // JS throw/exit if !process.env.VAR
        const jsRequiredMatches = content.matchAll(/if\s*\(\s*!process\.env\.([A-Z0-9_]{2,})\s*\)\s*(?:\{?\s*(?:throw|process\.exit|return))/g);
        for (const m of jsRequiredMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('source_code');
          item.detectedLocations.push(`${cf.relativePath}`);
          item.required = true;
        }

        // Vite / frontend import.meta.env.VITE_VAR
        const viteMatches = content.matchAll(/import\.meta\.env\.([A-Z0-9_]{2,})/g);
        for (const m of viteMatches) {
          const varName = m[1];
          if (this.SYSTEM_ENV_VARS.has(varName) || ['MODE', 'BASE_URL', 'PROD', 'DEV', 'SSR'].includes(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.push('source_code');
          item.detectedLocations.push(`${cf.relativePath}`);
          if (item.sensitive) {
            item.required = true;
          }
        }
      } catch {}
    }
  }

  /**
   * Helper to collect all files in project up to safe depth.
   */
  static _collectFiles(rootDir, maxDepth = 5) {
    const list = [];
    const walk = (d, depth) => {
      if (depth > maxDepth) return;
      try {
        const entries = fs.readdirSync(d, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name === '.git' || e.name === '__pycache__' || e.name === 'dist' || e.name === 'build') continue;
          const full = path.join(d, e.name);
          if (e.isDirectory()) {
            walk(full, depth + 1);
          } else if (e.isFile()) {
            list.push({
              name: e.name,
              fullPath: full,
              relativePath: path.relative(rootDir, full).replace(/\\/g, '/'),
            });
          }
        }
      } catch {}
    };
    walk(rootDir, 0);
    return list;
  }

  static _inferType(key) {
    if (this.SECRET_REGEX.test(key)) return 'secret';
    if (this.URL_REGEX.test(key)) return 'url';
    if (this.NUMBER_REGEX.test(key)) return 'number';
    if (this.BOOLEAN_REGEX.test(key)) return 'boolean';
    return 'string';
  }

  static _isMockable(key) {
    return /(database|mongo|postgres|mysql|redis|smtp|webhook)/i.test(key);
  }

  static _generateLabel(key) {
    // E.g. GEMINI_API_KEY -> "Gemini API Key"
    return key
      .toLowerCase()
      .split('_')
      .map(word => {
        if (word === 'api') return 'API';
        if (word === 'url') return 'URL';
        if (word === 'uri') return 'URI';
        if (word === 'id') return 'ID';
        if (word === 'db') return 'Database';
        if (word === 'jwt') return 'JWT';
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(' ');
  }

  static _generateDescription(req) {
    const k = req.key.toUpperCase();
    if (k.includes('OPENAI')) return 'OpenAI API credentials for language model execution.';
    if (k.includes('GEMINI')) return 'Google Gemini API key for agent reasoning and tool orchestration.';
    if (k.includes('ANTHROPIC')) return 'Anthropic Claude API key for model initialization.';
    if (k.includes('MONGO')) return 'MongoDB connection URI required for agent data persistence.';
    if (k.includes('POSTGRES') || k.includes('DATABASE_URL')) return 'PostgreSQL database connection string.';
    if (k.includes('REDIS')) return 'Redis connection URL for caching and state.';
    if (req.type === 'secret') return `Secret authentication credential required by ${req.source || 'the application'}.`;
    if (req.type === 'url') return `Service endpoint URL detected in ${req.source || 'configuration'}.`;
    return `Configuration parameter used in ${req.source || 'repository'}.`;
  }

  static _buildValidation(req) {
    if (req.type === 'secret') {
      return {
        type: 'string',
        minLength: req.required ? 1 : 0,
        message: `${req.label} is required for repository execution.`,
      };
    }
    if (req.type === 'url') {
      return {
        type: 'url',
        pattern: '^(https?|mongodb(\\+srv)?|postgres(ql)?|mysql|redis(s)?)://',
        message: 'Must be a valid service URI (e.g. https://... or mongodb+srv://...).',
      };
    }
    if (req.type === 'number') {
      return {
        type: 'number',
        min: 0,
        max: 65535,
        message: 'Must be a valid port or numeric limit.',
      };
    }
    return {
      type: 'string',
      minLength: req.required ? 1 : 0,
    };
  }
}

export default ConfigurationRequirementDetector;
