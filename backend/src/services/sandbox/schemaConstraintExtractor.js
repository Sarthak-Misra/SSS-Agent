/**
 * SchemaConstraintExtractor
 *
 * Repository-independent static extractor for Mongoose/JS schema constraints:
 * - required fields
 * - enum values (prevents invalid enum values like policyType: "Health")
 * - basic field types
 * - model relationships (ref)
 *
 * Never hardcodes domain-specific values.
 */
import fs from 'fs';
import path from 'path';

export class SchemaConstraintExtractor {
  /**
   * Extracts structured constraints from a single Mongoose schema source string.
   */
  static extractFromSource(source = '', modelHint = '') {
    const text = String(source || '');
    const modelNameMatch = text.match(/mongoose\.model\s*\(\s*['"]([A-Za-z0-9_]+)['"]/);
    const modelName = modelNameMatch?.[1] || modelHint || 'UnknownModel';
    const fields = {};

    // Match field definitions like: policyType: { type: String, enum: ['A', 'B'], required: true }
    const fieldBlockRx = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*\{([^{}]{1,400})\}/g;
    for (const m of text.matchAll(fieldBlockRx)) {
      const fieldName = m[1];
      const body = m[2];
      if (['timestamps', 'toJSON', 'toObject', 'options'].includes(fieldName)) continue;

      const typeMatch = body.match(/\btype\s*:\s*(?:mongoose\.Schema\.Types\.|Schema\.Types\.)?([A-Za-z0-9_]+)/);
      const requiredMatch = /\brequired\s*:\s*(?:true|\[?\s*true)/.test(body);
      const refMatch = body.match(/\bref\s*:\s*['"]([A-Za-z0-9_]+)['"]/);
      const enumMatch = body.match(/\benum\s*:\s*\[([^\]]+)\]/);

      const enumValues = enumMatch
        ? [...enumMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(em => em[1])
        : null;

      if (typeMatch || requiredMatch || enumValues || refMatch) {
        fields[fieldName] = {
          type: typeMatch?.[1] || null,
          required: requiredMatch,
          ...(enumValues && enumValues.length > 0 ? { enum: enumValues } : {}),
          ...(refMatch ? { ref: refMatch[1] } : {}),
        };
      }
    }

    return {
      modelName,
      collectionName: `${modelName.toLowerCase()}s`.replace(/ys$/, 'ies'),
      fields,
    };
  }

  /**
   * Scans a repository workspace for Mongoose model files and returns extracted constraints.
   */
  static extractFromWorkspace(workspaceDir = '') {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) return [];
    const results = [];
    const seen = new Set();

    const walk = (dir, depth = 0) => {
      if (depth > 4) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (['node_modules', '.git', 'dist', 'build', '.next'].includes(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full, depth + 1);
        else if (/\.(js|mjs|cjs|ts)$/i.test(e.name) && /model/i.test(full)) {
          try {
            const src = fs.readFileSync(full, 'utf8');
            if (/new\s+(?:mongoose\.)?Schema\s*\(|mongoose\.model\s*\(/.test(src)) {
              const info = this.extractFromSource(src, path.basename(e.name, path.extname(e.name)));
              if (!seen.has(info.modelName) && Object.keys(info.fields).length > 0) {
                seen.add(info.modelName);
                results.push(info);
              }
            }
          } catch { /* ignore unreadable files */ }
        }
      }
    };

    walk(workspaceDir);
    return results;
  }

  /**
   * Validates a scenario JSON payload against extracted model schema constraints.
   * For positive/normal scenarios, enum mismatches are hard validation errors.
   */
  static validatePayloadAgainstSchema(payload = {}, schemaInfo = null, { isNegativeTest = false } = {}) {
    const errors = [];
    if (!payload || typeof payload !== 'object' || !schemaInfo?.fields) return { valid: true, errors };

    for (const [field, rules] of Object.entries(schemaInfo.fields)) {
      if (rules.enum && payload[field] !== undefined && payload[field] !== null) {
        if (!rules.enum.includes(String(payload[field])) && !isNegativeTest) {
          errors.push({
            code: 'SCHEMA_ENUM_MISMATCH',
            field,
            actual: payload[field],
            allowed: rules.enum,
            message: `Field "${field}" value "${payload[field]}" is not in allowed enum [${rules.enum.join(', ')}] for model "${schemaInfo.modelName}".`,
          });
        }
      }
      if (rules.required && !isNegativeTest && (payload[field] === undefined || payload[field] === null || payload[field] === '')) {
        errors.push({
          code: 'SCHEMA_REQUIRED_FIELD_MISSING',
          field,
          message: `Required field "${field}" is missing for model "${schemaInfo.modelName}".`,
        });
      }
    }
    return { valid: errors.length === 0, errors };
  }
}
