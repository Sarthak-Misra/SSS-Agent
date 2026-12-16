import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { Agent, CustomTestCase, AgentVersion } from '../models/schema.js';
import { onboardedAgentsRegistry } from '../controllers/agentController.js';
import { AgentAnalyzer } from './agentAnalyzer.js';
import { CruxService } from './cruxService.js';
import { defaultGeminiService } from './geminiService.js';
import { ScenarioRelevanceValidator } from './scenarioRelevanceValidator.js';
import { DatabaseRollbackService, SecureSecretVault, ApiVerificationService } from './sandbox/index.js';
import {
  normalizeImportedRecord,
  normalizePriority,
  parseCsvRecords,
  parseJsonRecords,
  parseXlsxRecords,
  serializeCsv,
  serializeXlsxBuffer,
} from '../utils/tabularTestFileCodec.js';

import { validateTestScriptSafety } from '../utils/customScriptSandbox.js';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';

function sanitizeOutputText(text, agent = {}) {
  if (!text || typeof text !== 'string') return '';
  const agentId = String(agent._id || agent.id || agent.agentId || '');
  const env = {
    ...(agent.manifest?.environment || {}),
    ...(agent.environment || {}),
    ...(agentId ? SecureSecretVault.getSecrets(agentId) : {}),
  };
  let cleaned = SecureSecretVault.redact(text, agentId);
  cleaned = ApiVerificationService.redactText(cleaned, env);
  return cleaned;
}

function normalizeStringList(val) {
  if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean);
  if (typeof val === 'string') {
    return val.split(/\r?\n|;/).map(s => s.trim()).filter(Boolean);
  }
  return [];
}

function normalizeInputData(val) {
  if (val === null || val === undefined) return {};
  if (typeof val === 'object') return val;
  const s = String(val).trim();
  if (!s) return {};
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
    try {
      return JSON.parse(s);
    } catch {
      return s;
    }
  }
  return s;
}

export class CustomTestCaseService {
  /**
   * Resolves the connected repository / Agent context, refreshing static analysis if needed.
   */
  static async resolveAgentContext({ agentId = '', repositoryId = '', userId = null } = {}) {
    let agentDoc = null;

    if (agentId) {
      const mem = onboardedAgentsRegistry.get(String(agentId));
      if (mem) agentDoc = mem;

      if (!agentDoc && mongoose.connection.readyState === 1) {
        if (/^[0-9a-fA-F]{24}$/.test(String(agentId))) {
          agentDoc = await Agent.findById(agentId).lean().catch(() => null);
        }
        if (!agentDoc) {
          agentDoc = await Agent.findOne({
            $or: [{ name: agentId }, { fullName: agentId }, { repoUrl: agentId }, { workspaceId: agentId }],
            ...(userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}),
          }).lean().catch(() => null);
        }
      }
    }

    if (!agentDoc && repositoryId && mongoose.connection.readyState === 1) {
      const candidates = await Agent.find(
        userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}
      ).sort({ updatedAt: -1 }).lean().catch(() => []);
      agentDoc = candidates.find(a => DatabaseRollbackService.resolveRepositoryId(a) === repositoryId) || null;
      if (!agentDoc) {
        for (const mem of onboardedAgentsRegistry.values()) {
          if (DatabaseRollbackService.resolveRepositoryId(mem) === repositoryId) {
            agentDoc = mem;
            break;
          }
        }
      }
    }

    if (agentDoc && !agentDoc.manifest?.detectedEndpoints && agentDoc._id && mongoose.connection.readyState === 1) {
      const ver = await AgentVersion.findOne({ agentId: agentDoc._id }).sort({ createdAt: -1 }).lean().catch(() => null);
      if (ver?.manifest) {
        agentDoc = { ...agentDoc, manifest: ver.manifest };
      }
    }

    let manifest = agentDoc?.manifest || null;
    const workspaceDir = agentDoc?.workspaceDir || manifest?.workspaceDir || '';
    if (workspaceDir && fs.existsSync(workspaceDir)) {
      const needsRefresh = !manifest ||
        !Array.isArray(manifest.detectedEndpoints) ||
        !Array.isArray(manifest.detectedModels) ||
        !Array.isArray(manifest.detectedFrontendFeatures);
      if (needsRefresh) {
        try {
          manifest = await AgentAnalyzer.analyze(workspaceDir, {
            repoUrl: agentDoc?.repoUrl || '',
            branch: agentDoc?.branch || 'main',
          });
        } catch { /* ignore analyzer errors */ }
      }
    }

    const resolvedRepoId = repositoryId ||
      (agentDoc ? DatabaseRollbackService.resolveRepositoryId(agentDoc) : (agentId ? String(agentId) : ''));

    return {
      agent: agentDoc || null,
      manifest: manifest || {},
      crux: agentDoc?.crux || {},
      workspaceDir,
      repositoryId: resolvedRepoId,
      repositoryName: agentDoc?.fullName || agentDoc?.name || resolvedRepoId,
      repoUrl: agentDoc?.repoUrl || '',
      branch: agentDoc?.branch || 'main',
      agentId: agentDoc ? String(agentDoc._id || agentDoc.id || '') : String(agentId || ''),
    };
  }

  /**
   * Static safety scan for uploaded or pasted user test scripts.
   */
  static validateTestScriptSafety(testScript = '') {
    return validateTestScriptSafety(testScript);
  }

  /**
   * Returns frameworks supported by the connected repository based on runtime and dependencies.
   */
  static getSupportedFrameworks(manifest = {}) {
    const runtime = String(manifest?.runtime || '').toLowerCase();
    const deps = new Set(
      (Array.isArray(manifest?.dependencies) ? manifest.dependencies : [])
        .map(d => String(typeof d === 'string' ? d : (d?.name || '')).toLowerCase())
    );

    if (runtime === 'python') {
      const frameworks = ['unittest', 'pytest'];
      return {
        runtime: 'python',
        installed: [
          'unittest',
          ...(deps.has('pytest') ? ['pytest'] : []),
        ],
        supported: frameworks,
      };
    }

    const nodeInstalled = ['node:test', 'custom_node'];
    for (const fw of ['jest', 'vitest', 'mocha', 'playwright']) {
      if (deps.has(fw)) nodeInstalled.push(fw);
    }
    return {
      runtime: runtime || 'node',
      installed: nodeInstalled,
      supported: ['node:test', 'jest', 'vitest', 'mocha', 'playwright', 'custom_node'],
    };
  }

  /**
   * Repository-based validation for a custom test case.
   * Never silently alters expectedOutput or objective.
   */
  static validateAgainstRepository(customTest = {}, repoContext = {}) {
    const errors = [];
    const warnings = [];
    const missingDependencies = [];
    let matchedTarget = null;

    const manifest = repoContext?.manifest || {};
    const crux = repoContext?.crux || {};
    const endpoints = Array.isArray(manifest.detectedEndpoints) ? manifest.detectedEndpoints : [];
    const models = Array.isArray(manifest.detectedModels) ? manifest.detectedModels : [];
    const frontendFeatures = Array.isArray(manifest.detectedFrontendFeatures) ? manifest.detectedFrontendFeatures : [];
    const tools = Array.isArray(manifest.detectedTools) ? manifest.detectedTools : [];

    const name = String(customTest.name || '').trim();
    const expectedOutput = String(customTest.expectedOutput || '').trim();
    const endpoint = String(customTest.endpoint || '').trim();
    const httpMethod = String(customTest.httpMethod || '').trim().toUpperCase();
    const targetFeature = String(customTest.targetFeature || '').trim();
    const executionMode = customTest.executionMode === 'script' || customTest.inputMethod === 'code_editor'
      ? 'script'
      : 'scenario';
    const targetType = customTest.targetType || (executionMode === 'script' ? 'script' : 'api');

    if (!name) errors.push('REQUIRED_FIELD: Test case name is required.');
    if (!expectedOutput) errors.push('REQUIRED_FIELD: Expected output is required and cannot be empty.');

    if (executionMode === 'script') {
      const safety = this.validateTestScriptSafety(customTest.testScript || '');
      if (!safety.safe) {
        errors.push(...safety.violations);
      }

      const fwSupport = this.getSupportedFrameworks(manifest);
      const chosenFw = String(customTest.testFramework || '').trim().toLowerCase();
      if (!chosenFw) {
        errors.push(`FRAMEWORK_REQUIRED: Specify a test framework supported by this ${fwSupport.runtime} repository (${fwSupport.supported.join(', ')}).`);
      } else if (!fwSupport.supported.includes(chosenFw)) {
        errors.push(`UNSUPPORTED_FRAMEWORK: Framework "${customTest.testFramework}" is not supported by repository runtime "${fwSupport.runtime}". Supported: ${fwSupport.supported.join(', ')}.`);
      } else if (!fwSupport.installed.includes(chosenFw)) {
        missingDependencies.push(chosenFw);
        warnings.push(`MISSING_TEST_DEPENDENCY: Framework "${chosenFw}" is not listed in repository dependencies; execution may fall back or require installing "${chosenFw}".`);
      }
    }

    // Validate API endpoint & HTTP method against detected repository endpoints
    if (endpoint && (targetType === 'api' || endpoint.startsWith('/'))) {
      if (endpoints.length > 0) {
        const reqMethod = httpMethod || 'GET';
        const exactMatch = endpoints.find(ep =>
          String(ep.method || 'GET').toUpperCase() === reqMethod &&
          ScenarioRelevanceValidator.matchRoutePattern(ep.path, endpoint)
        );
        const pathOnlyMatch = endpoints.find(ep => ScenarioRelevanceValidator.matchRoutePattern(ep.path, endpoint));

        if (!exactMatch) {
          if (pathOnlyMatch && !httpMethod) {
            matchedTarget = { type: 'endpoint', method: pathOnlyMatch.method, path: pathOnlyMatch.path, source: pathOnlyMatch.source || '' };
          } else if (pathOnlyMatch && httpMethod) {
            const testingWrongMethod = /405|method not allowed|unsupported method/i.test(`${name} ${customTest.description || ''} ${expectedOutput}`);
            if (!testingWrongMethod) {
              errors.push(`HTTP_METHOD_MISMATCH: Endpoint "${endpoint}" exists in repository for ${String(pathOnlyMatch.method || 'GET').toUpperCase()}, not "${reqMethod}".`);
            } else {
              matchedTarget = { type: 'endpoint', method: pathOnlyMatch.method, path: pathOnlyMatch.path, source: pathOnlyMatch.source || '' };
            }
          } else {
            const samplePaths = endpoints.slice(0, 6).map(e => `${String(e.method || 'GET').toUpperCase()} ${e.path}`).join(', ');
            errors.push(`ENDPOINT_NOT_FOUND: Endpoint "${reqMethod} ${endpoint}" was not found in the connected repository.${samplePaths ? ` Available endpoints include: ${samplePaths}.` : ''}`);
          }
        } else {
          matchedTarget = { type: 'endpoint', method: exactMatch.method, path: exactMatch.path, source: exactMatch.source || '' };
        }
      } else {
        warnings.push('No API endpoints were statically detected in the connected repository; endpoint will be verified dynamically at runtime.');
      }

      // Validate inputData keys against endpoint bodyFields / repository model fields
      const parsedInput = normalizeInputData(customTest.inputData);
      if (parsedInput && typeof parsedInput === 'object' && !Array.isArray(parsedInput)) {
        const payloadKeys = Object.keys(parsedInput);
        const schemaFields = new Set([
          ...(matchedTarget && endpoints.find(e => e.path === matchedTarget.path)?.bodyFields || []).map(f => f.toLowerCase()),
          ...models.flatMap(m => (m.fields || []).map(f => f.toLowerCase())),
        ]);
        const testingNegativePayload = /invalid|malformed|unknown|missing|extra|negative|reject|error|empty/i.test(
          `${name} ${customTest.description || ''} ${expectedOutput} ${customTest.category || ''}`
        );

        if (payloadKeys.length > 0 && schemaFields.size > 0 && !testingNegativePayload) {
          const unknownKeys = payloadKeys.filter(k =>
            !schemaFields.has(k.toLowerCase()) &&
            !['id', '_id', 'token', 'search', 'query', 'page', 'limit', 'status', 'password', 'email', 'name'].includes(k.toLowerCase())
          );
          if (unknownKeys.length > 0 && unknownKeys.length === payloadKeys.length) {
            errors.push(`SCHEMA_FIELD_MISMATCH: None of the input fields (${unknownKeys.join(', ')}) match detected repository model fields (${Array.from(schemaFields).slice(0, 10).join(', ')}).`);
          } else if (unknownKeys.length > 0) {
            warnings.push(`Unrecognized input field(s): ${unknownKeys.join(', ')} — verify against repository schema if unintentional.`);
          }
        }
      }
    } else if (endpoint && targetType === 'function') {
      const corpus = ScenarioRelevanceValidator._buildRepoCorpus(manifest, crux, '', repoContext.agent || {});
      const cleanFn = endpoint.replace(/\(\)\s*$/, '').toLowerCase();
      const matchedTool = tools.find(t => String(t.name || t).toLowerCase() === cleanFn);
      if (matchedTool) {
        matchedTarget = { type: 'function', name: matchedTool.name || endpoint };
      } else if (corpus && !corpus.includes(cleanFn)) {
        errors.push(`FUNCTION_NOT_FOUND: Function or tool "${endpoint}" was not detected in the connected repository.`);
      } else {
        matchedTarget = { type: 'function', name: endpoint };
      }
    } else if (endpoint && targetType === 'ui_element') {
      const uiCorpus = [
        ...frontendFeatures.map(f => `${f.feature} ${(f.formFields || []).join(' ')} ${(f.apiCalls || []).join(' ')}`),
        ...(Array.isArray(crux?.implementedFeatures) ? crux.implementedFeatures : []),
      ].join(' ').toLowerCase();
      if (frontendFeatures.length > 0 && !uiCorpus.includes(endpoint.toLowerCase())) {
        warnings.push(`UI element "${endpoint}" could not be statically matched to extracted frontend forms/components.`);
      } else if (endpoint) {
        matchedTarget = { type: 'ui_element', element: endpoint };
      }
    }

    // Check targetFeature existence if repository analysis has features/endpoints/models
    if (targetFeature && executionMode !== 'script') {
      const featureCorpus = ScenarioRelevanceValidator._buildRepoCorpus(manifest, crux, '', repoContext.agent || {});
      const tokens = targetFeature.toLowerCase().split(/[\s/_-]+/).filter(t => t.length >= 3 && !['the', 'and', 'with', 'for', 'test', 'feature', 'module'].includes(t));
      const matchedToken = tokens.some(tok => featureCorpus.includes(tok));
      if (featureCorpus && tokens.length > 0 && !matchedToken && !matchedTarget) {
        errors.push(`FEATURE_NOT_FOUND: Target feature "${targetFeature}" does not appear to exist in the connected repository "${repoContext.repositoryName || 'selected repo'}".`);
      }
    }

    // Check missing runtime environment variables from manifest
    const missingEnvVars = Array.isArray(manifest.missingVariables) ? manifest.missingVariables : [];
    const savedVaultSecrets = repoContext.agentId ? SecureSecretVault.getSecrets(repoContext.agentId) : {};
    const unresolvedEnv = missingEnvVars.filter(v =>
      !manifest?.environment?.[v] &&
      !repoContext.agent?.environment?.[v] &&
      !savedVaultSecrets?.[v]
    );
    if (unresolvedEnv.length > 0) {
      missingDependencies.push(...unresolvedEnv.map(v => `ENV:${v}`));
      warnings.push(`PRECONDITION_ENV_MISSING: Required repository environment variable(s) not yet configured: ${unresolvedEnv.join(', ')}.`);
    }

    // Also run ScenarioRelevanceValidator if structured API/feature scenario has enough info
    if (executionMode !== 'script' && !endpoint && (endpoints.length > 0 || tools.length > 0 || models.length > 0)) {
      const previewScenario = {
        title: name,
        description: customTest.description || name,
        userInput: typeof customTest.inputData === 'string' && customTest.inputData.trim()
          ? customTest.inputData
          : `${targetFeature} ${customTest.description || name}`,
        targetFeature,
      };
      const rel = ScenarioRelevanceValidator.validateScenario(previewScenario, {
        manifest,
        crux,
        agentData: repoContext.agent || {},
      });
      if (!rel.relevant) {
        for (const r of rel.reasons) {
          if (!errors.includes(r)) errors.push(r);
        }
      }
    }

    const status = errors.length > 0 ? 'invalid' : (warnings.length > 0 ? 'warning' : 'valid');
    return {
      valid: errors.length === 0,
      status,
      errors,
      warnings,
      missingDependencies: [...new Set(missingDependencies)],
      matchedTarget,
      validatedAt: new Date(),
    };
  }

  /**
   * Lists persisted CustomTestCase records isolated to the repository.
   */
  static async listCustomTestCases({ userId = null, agentId = '', repositoryId = '', source = '', priority = '', status = '', category = '', search = '' } = {}) {
    const repoCtx = await this.resolveAgentContext({ agentId, repositoryId, userId });
    const targetRepoId = repositoryId || repoCtx.repositoryId;

    const query = {};
    if (targetRepoId) query.repositoryId = targetRepoId;
    if (userId) {
      query.$or = [{ userId }, { userId: { $exists: false } }, { userId: null }];
    }
    if (source && source !== 'All') query.source = source;
    if (priority && priority !== 'All') query.priority = priority;
    if (status && status !== 'All') query.status = status;
    if (category && category !== 'All') query.category = category;
    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$and = [
        ...(query.$and || []),
        { $or: [{ name: rx }, { description: rx }, { targetFeature: rx }, { endpoint: rx }, { customTestId: rx }] },
      ];
    }

    const testCases = await CustomTestCase.find(query).sort({ updatedAt: -1 }).lean();

    const stats = {
      total: testCases.length,
      ready: testCases.filter(t => t.status === 'Ready').length,
      passed: testCases.filter(t => t.status === 'Passed' || t.status === 'Fixed').length,
      failed: testCases.filter(t => ['Failed', 'Still Failing', 'Regression Detected'].includes(t.status)).length,
      invalid: testCases.filter(t => t.status === 'Invalid' || t.validation?.valid === false).length,
      bySource: {
        userCreated: testCases.filter(t => t.source === 'User Created').length,
        userImported: testCases.filter(t => t.source === 'User Imported').length,
        aiAssisted: testCases.filter(t => t.source === 'AI Assisted').length,
      },
    };

    return {
      testCases,
      stats,
      repositoryId: targetRepoId,
      repositoryName: repoCtx.repositoryName,
      supportedFrameworks: this.getSupportedFrameworks(repoCtx.manifest),
      detectedEndpoints: (repoCtx.manifest?.detectedEndpoints || []).slice(0, 40),
      detectedFeatures: Array.isArray(repoCtx.crux?.implementedFeatures) ? repoCtx.crux.implementedFeatures : [],
    };
  }

  /**
   * Validates and persists a new custom test case associated with the selected repository.
   */
  static async createCustomTestCase(payload = {}, { userId = null } = {}) {
    const repoCtx = await this.resolveAgentContext({
      agentId: payload.agentId || '',
      repositoryId: payload.repositoryId || '',
      userId,
    });

    if (!repoCtx.repositoryId) {
      throw new Error('No connected repository selected. Please connect or select a repository first.');
    }

    const inputMethod = ['manual', 'natural_language', 'file_upload', 'code_editor'].includes(payload.inputMethod)
      ? payload.inputMethod
      : (payload.testScript ? 'code_editor' : 'manual');

    const source = payload.source && ['User Created', 'User Imported', 'AI Assisted'].includes(payload.source)
      ? payload.source
      : (inputMethod === 'file_upload'
          ? 'User Imported'
          : inputMethod === 'natural_language'
          ? 'AI Assisted'
          : 'User Created');

    const executionMode = payload.executionMode === 'script' || inputMethod === 'code_editor' ? 'script' : 'scenario';

    const candidate = {
      name: String(payload.name || payload.title || '').trim(),
      description: String(payload.description || '').trim(),
      targetFeature: String(payload.targetFeature || '').trim(),
      category: String(payload.category || 'normal').trim() || 'normal',
      targetType: payload.targetType || (executionMode === 'script' ? 'script' : 'api'),
      endpoint: String(payload.endpoint || '').trim(),
      httpMethod: String(payload.httpMethod || payload.method || '').trim().toUpperCase(),
      preconditions: normalizeStringList(payload.preconditions),
      executionSteps: normalizeStringList(payload.executionSteps),
      inputData: normalizeInputData(payload.inputData),
      expectedOutput: String(payload.expectedOutput ?? (Array.isArray(payload.expectedStatuses) && payload.expectedStatuses.length ? `HTTP ${payload.expectedStatuses.join('/')}` : '')).trim(),
      expectedStatuses: Array.isArray(payload.expectedStatuses) ? payload.expectedStatuses.map(Number).filter(n => !Number.isNaN(n)) : [],
      expectedDbOutcome: String(payload.expectedDbOutcome || '').trim(),
      assertions: Array.isArray(payload.assertions) ? payload.assertions : [],
      prerequisitePlan: Array.isArray(payload.prerequisitePlan) ? payload.prerequisitePlan : [],
      requiredRole: String(payload.requiredRole || '').trim(),
      authenticationIntent: String(payload.authenticationIntent || '').trim(),
      priority: normalizePriority(payload.priority),
      executionMode,
      testFramework: String(payload.testFramework || '').trim(),
      testScript: String(payload.testScript || ''),
    };

    const validation = this.validateAgainstRepository(candidate, repoCtx);

    // Block saving code editor scripts that violate safety rules
    if (executionMode === 'script') {
      const safety = this.validateTestScriptSafety(candidate.testScript);
      if (!safety.safe) {
        const err = new Error(safety.violations.join(' | '));
        err.code = 'SCRIPT_SECURITY_VIOLATION';
        err.validation = validation;
        throw err;
      }
    }

    const existingCustomCount = await CustomTestCase.countDocuments({ agentId: repoCtx.agentId, isArchived: { $ne: true } });
    const seqNum = existingCustomCount + 1;
    const doc = await CustomTestCase.create({
      customTestId: `ctc_${crypto.randomUUID()}`,
      displayId: `TC${seqNum}`,
      sequenceNumber: seqNum,
      userId: userId || undefined,
      agentId: repoCtx.agentId,
      repositoryId: repoCtx.repositoryId,
      repositoryName: repoCtx.repositoryName,
      repoUrl: repoCtx.repoUrl,
      branch: repoCtx.branch,
      ...candidate,
      source,
      inputMethod,
      originalNaturalLanguage: String(payload.originalNaturalLanguage || ''),
      aiConversionApproved: inputMethod === 'natural_language' ? Boolean(payload.aiConversionApproved !== false) : true,
      importMetadata: payload.importMetadata || null,
      validation,
      status: validation.valid ? 'Ready' : 'Invalid',
    });

    return doc.toObject();
  }

  /**
   * Updates an existing custom test case and re-validates against the repository.
   * Preserves user-supplied expectedOutput verbatim.
   */
  static async updateCustomTestCase(customTestId, updates = {}, { userId = null } = {}) {
    const existing = await CustomTestCase.findOne({
      customTestId,
      ...(userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}),
    });
    if (!existing) {
      return null;
    }

    const repoCtx = await this.resolveAgentContext({
      agentId: existing.agentId,
      repositoryId: existing.repositoryId,
      userId,
    });

    const nextFields = {
      name: updates.name !== undefined ? String(updates.name).trim() : existing.name,
      description: updates.description !== undefined ? String(updates.description).trim() : existing.description,
      targetFeature: updates.targetFeature !== undefined ? String(updates.targetFeature).trim() : existing.targetFeature,
      category: updates.category !== undefined ? String(updates.category).trim() : existing.category,
      targetType: updates.targetType !== undefined ? updates.targetType : existing.targetType,
      endpoint: updates.endpoint !== undefined ? String(updates.endpoint).trim() : existing.endpoint,
      httpMethod: updates.httpMethod !== undefined ? String(updates.httpMethod).trim().toUpperCase() : existing.httpMethod,
      preconditions: updates.preconditions !== undefined ? normalizeStringList(updates.preconditions) : existing.preconditions,
      executionSteps: updates.executionSteps !== undefined ? normalizeStringList(updates.executionSteps) : existing.executionSteps,
      inputData: updates.inputData !== undefined ? normalizeInputData(updates.inputData) : existing.inputData,
      expectedOutput: updates.expectedOutput !== undefined ? String(updates.expectedOutput).trim() : existing.expectedOutput,
      priority: updates.priority !== undefined ? normalizePriority(updates.priority) : existing.priority,
      executionMode: updates.executionMode !== undefined ? updates.executionMode : existing.executionMode,
      testFramework: updates.testFramework !== undefined ? String(updates.testFramework).trim() : existing.testFramework,
      testScript: updates.testScript !== undefined ? String(updates.testScript) : existing.testScript,
    };

    if (nextFields.executionMode === 'script') {
      const safety = this.validateTestScriptSafety(nextFields.testScript);
      if (!safety.safe) {
        const err = new Error(safety.violations.join(' | '));
        err.code = 'SCRIPT_SECURITY_VIOLATION';
        throw err;
      }
    }

    const validation = this.validateAgainstRepository(nextFields, repoCtx);
    Object.assign(existing, nextFields);
    existing.validation = validation;
    if (validation.valid && existing.status === 'Invalid') {
      existing.status = 'Ready';
    } else if (!validation.valid) {
      existing.status = 'Invalid';
    }
    await existing.save();
    return existing.toObject();
  }

  /**
   * Duplicates a saved custom test case within the same repository.
   */
  static async duplicateCustomTestCase(customTestId, { userId = null } = {}) {
    const existing = await CustomTestCase.findOne({
      customTestId,
      ...(userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}),
    }).lean();
    if (!existing) return null;

    const doc = await CustomTestCase.create({
      ...existing,
      _id: undefined,
      customTestId: `ctc_${crypto.randomUUID()}`,
      name: `${existing.name} (Copy)`,
      source: existing.source === 'AI Assisted' ? 'AI Assisted' : 'User Created',
      status: existing.validation?.valid === false ? 'Invalid' : 'Ready',
      totalAttempts: 0,
      lastExecutedAt: null,
      lastTestRunId: '',
      lastActualOutput: '',
      lastFailureReason: '',
      executionHistory: [],
      createdAt: undefined,
      updatedAt: undefined,
    });
    return doc.toObject();
  }

  /**
   * Deletes a custom test case permanently from SSS Agent's database.
   */
  static async deleteCustomTestCase(customTestId, { userId = null } = {}) {
    const res = await CustomTestCase.deleteOne({
      customTestId,
      ...(userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}),
    });
    return { deleted: res.deletedCount > 0, deletedCount: res.deletedCount || 0 };
  }

  /**
   * Validates a candidate custom test payload or existing saved test against the connected repository without saving.
   */
  static async validateCustomTestPayload(payload = {}, { userId = null } = {}) {
    const repoCtx = await this.resolveAgentContext({
      agentId: payload.agentId || '',
      repositoryId: payload.repositoryId || '',
      userId,
    });
    const validation = this.validateAgainstRepository(
      {
        ...payload,
        inputData: normalizeInputData(payload.inputData),
        preconditions: normalizeStringList(payload.preconditions),
        executionSteps: normalizeStringList(payload.executionSteps),
      },
      repoCtx
    );
    return {
      validation,
      repositoryId: repoCtx.repositoryId,
      repositoryName: repoCtx.repositoryName,
      supportedFrameworks: this.getSupportedFrameworks(repoCtx.manifest),
    };
  }

  /**
   * Converts plain English natural language into a structured executable custom test draft using Gemini.
   * Returns draft for explicit user review & approval (never auto-executes or alters user goal).
   */
  static async convertNaturalLanguageToCustomTest({ naturalLanguage = '', agentId = '', repositoryId = '', userId = null } = {}) {
    const text = String(naturalLanguage || '').trim();
    if (!text) {
      throw new Error('Natural language description is required.');
    }

    const repoCtx = await this.resolveAgentContext({ agentId, repositoryId, userId });
    if (!defaultGeminiService.isConfigured() || !defaultGeminiService.client) {
      throw new Error('GEMINI_NOT_CONFIGURED: Gemini API key is required for natural language conversion.');
    }

    const manifest = repoCtx.manifest || {};
    const crux = repoCtx.crux || {};
    const endpoints = (manifest.detectedEndpoints || []).slice(0, 35).map(e => ({
      method: (e.method || 'GET').toUpperCase(),
      path: e.path,
      bodyFields: e.bodyFields || [],
      requiresAuth: Boolean(e.requiresAuth),
      source: e.source || '',
    }));
    const models = (manifest.detectedModels || []).slice(0, 20).map(m => ({
      name: m.name,
      fields: m.fields || [],
    }));
    let codeExcerpt = '';
    if (repoCtx.workspaceDir && fs.existsSync(repoCtx.workspaceDir)) {
      try {
        codeExcerpt = CruxService.collectWorkspaceContext(repoCtx.workspaceDir, {
          maxFiles: 12,
          maxCharsPerFile: 2000,
          maxTotalChars: 14000,
        }).formattedExcerpt;
      } catch { /* optional */ }
    }

    const prompt = `Convert the user's plain-English test requirement into ONE structured executable custom test case strictly targeting the connected repository below.

CRITICAL RULES:
1. Preserve the user's exact testing objective and expected outcome faithfully — DO NOT change what the user wants to assert.
2. Select ONLY real endpoints, HTTP methods, and database/input field names present in the repository analysis below.
3. Return ONLY valid JSON (no markdown fences) matching this exact schema:
{
  "name": "Short clear test case title",
  "description": "Clear test description preserving the user's objective",
  "targetFeature": "Matched repository feature/module",
  "category": "normal | edge_case | failure | adversarial | validation | security",
  "targetType": "api | function | ui_element",
  "endpoint": "/exact/api/path or functionName",
  "httpMethod": "GET | POST | PUT | PATCH | DELETE",
  "preconditions": ["Any prerequisite state, e.g., record already exists"],
  "executionSteps": ["Step 1", "Step 2"],
  "inputData": { "key": "synthetic test value matching repo fields" },
  "expectedOutput": "Exact expected outcome preserving the user's stated expectation",
  "priority": "Low | Medium | High | Critical"
}

CONNECTED REPOSITORY CONTEXT:
Repository: ${repoCtx.repositoryName || 'Target Repository'}
Domain: ${crux.domain || manifest.framework || 'Application'}
Purpose: ${crux.projectPurpose || manifest.description || ''}
Implemented Features: ${(crux.implementedFeatures || []).join(', ') || 'See endpoints'}
Detected Endpoints: ${JSON.stringify(endpoints)}
Detected Models: ${JSON.stringify(models)}
${codeExcerpt ? `\nCode Excerpts:\n${codeExcerpt.slice(0, 10000)}` : ''}

USER NATURAL LANGUAGE TEST CASE:
"""
${text}
"""`;

    const response = await defaultGeminiService.client.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: { temperature: 0.15, responseMimeType: 'application/json' },
    });

    const rawText = (typeof response.text === 'function' ? response.text() : response.text) || '';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    const draft = {
      name: String(parsed.name || text.slice(0, 70)).trim(),
      description: String(parsed.description || text).trim(),
      targetFeature: String(parsed.targetFeature || '').trim(),
      category: String(parsed.category || 'normal').trim(),
      targetType: ['api', 'function', 'ui_element'].includes(parsed.targetType) ? parsed.targetType : 'api',
      endpoint: String(parsed.endpoint || '').trim(),
      httpMethod: String(parsed.httpMethod || '').trim().toUpperCase(),
      preconditions: normalizeStringList(parsed.preconditions),
      executionSteps: normalizeStringList(parsed.executionSteps),
      inputData: normalizeInputData(parsed.inputData),
      expectedOutput: String(parsed.expectedOutput || text).trim(),
      priority: normalizePriority(parsed.priority),
      source: 'AI Assisted',
      inputMethod: 'natural_language',
      originalNaturalLanguage: text,
      aiConversionApproved: false,
      executionMode: 'scenario',
    };

    const validation = this.validateAgainstRepository(draft, repoCtx);

    return {
      draft,
      validation,
      repositoryId: repoCtx.repositoryId,
      repositoryName: repoCtx.repositoryName,
      requiresApproval: true,
    };
  }

  /**
   * Imports custom test cases from CSV, JSON, or Excel (.xlsx base64/Buffer),
   * validates every case against the connected repository, and persists them.
   */
  static async importCustomTestCases({ fileName = '', fileFormat = '', content = '', isBase64 = false, agentId = '', repositoryId = '', userId = null } = {}) {
    const repoCtx = await this.resolveAgentContext({ agentId, repositoryId, userId });
    if (!repoCtx.repositoryId) {
      throw new Error('No connected repository selected. Connect a repository before importing custom test cases.');
    }

    const ext = String(fileFormat || path.extname(fileName || '') || '').replace(/^\./, '').toLowerCase();
    let parsedRecords = [];

    if (ext === 'json') {
      const rawStr = isBase64 ? Buffer.from(String(content), 'base64').toString('utf8') : String(content);
      parsedRecords = parseJsonRecords(rawStr);
    } else if (ext === 'csv') {
      const rawStr = isBase64 ? Buffer.from(String(content), 'base64').toString('utf8') : String(content);
      parsedRecords = parseCsvRecords(rawStr);
    } else if (ext === 'xlsx') {
      const buf = Buffer.isBuffer(content)
        ? content
        : Buffer.from(String(content), isBase64 ? 'base64' : 'utf8');
      parsedRecords = parseXlsxRecords(buf);
    } else {
      throw new Error(`UNSUPPORTED_IMPORT_FORMAT: Unsupported file format "${ext || 'unknown'}". Allowed formats: CSV, JSON, XLSX.`);
    }

    if (!Array.isArray(parsedRecords) || parsedRecords.length === 0) {
      throw new Error('No test case records found inside uploaded file.');
    }
    if (parsedRecords.length > 250) {
      throw new Error('Import limit exceeded: maximum 250 test cases per upload.');
    }

    const created = [];
    const rejected = [];
    const now = new Date();

    for (let i = 0; i < parsedRecords.length; i++) {
      const rec = normalizeImportedRecord(parsedRecords[i]);
      if (!rec.name || !rec.expectedOutput) {
        rejected.push({
          row: i + 1,
          name: rec.name || `Row ${i + 1}`,
          reason: !rec.name ? 'Missing test case name' : 'Missing expected output',
        });
        continue;
      }

      if (rec.executionMode === 'script') {
        const safety = this.validateTestScriptSafety(rec.testScript);
        if (!safety.safe) {
          rejected.push({
            row: i + 1,
            name: rec.name,
            reason: `Script security violation: ${safety.violations.join('; ')}`,
          });
          continue;
        }
      }

      const validation = this.validateAgainstRepository(rec, repoCtx);
      const saved = await CustomTestCase.create({
        customTestId: `ctc_${crypto.randomUUID()}`,
        userId: userId || undefined,
        agentId: repoCtx.agentId,
        repositoryId: repoCtx.repositoryId,
        repositoryName: repoCtx.repositoryName,
        repoUrl: repoCtx.repoUrl,
        branch: repoCtx.branch,
        ...rec,
        source: 'User Imported',
        inputMethod: 'file_upload',
        aiConversionApproved: true,
        importMetadata: {
          fileName: fileName || `import.${ext}`,
          fileFormat: ext,
          rowNumber: i + 1,
          importedAt: now,
        },
        validation,
        status: validation.valid ? 'Ready' : 'Invalid',
      });
      created.push(saved.toObject());
    }

    return {
      importedCount: created.length,
      rejectedCount: rejected.length,
      validCount: created.filter(t => t.validation?.valid).length,
      invalidCount: created.filter(t => !t.validation?.valid).length,
      testCases: created,
      rejected,
    };
  }

  /**
   * Exports custom test cases for a repository in JSON, CSV, or XLSX format.
   */
  static async exportCustomTestCases({ format = 'json', agentId = '', repositoryId = '', customTestIds = [], userId = null } = {}) {
    const repoCtx = await this.resolveAgentContext({ agentId, repositoryId, userId });
    const targetRepoId = repositoryId || repoCtx.repositoryId;
    const query = {
      ...(targetRepoId ? { repositoryId: targetRepoId } : {}),
      ...(userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}),
      ...(Array.isArray(customTestIds) && customTestIds.length > 0 ? { customTestId: { $in: customTestIds } } : {}),
    };

    const records = await CustomTestCase.find(query).sort({ updatedAt: -1 }).lean();
    const fmt = String(format || 'json').toLowerCase();
    const safeSlug = String(repoCtx.repositoryName || 'repository').replace(/[^a-zA-Z0-9_-]+/g, '_');

    if (fmt === 'csv') {
      return {
        contentType: 'text/csv; charset=utf-8',
        fileName: `${safeSlug}-custom-tests.csv`,
        body: serializeCsv(records),
      };
    }

    if (fmt === 'xlsx') {
      return {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: `${safeSlug}-custom-tests.xlsx`,
        body: serializeXlsxBuffer(records),
      };
    }

    return {
      contentType: 'application/json; charset=utf-8',
      fileName: `${safeSlug}-custom-tests.json`,
      body: JSON.stringify({
        exportedAt: new Date().toISOString(),
        repositoryId: targetRepoId,
        repositoryName: repoCtx.repositoryName,
        total: records.length,
        testCases: records.map(({ _id, __v, userId: _uid, ...rest }) => rest),
      }, null, 2),
    };
  }

  /**
   * Converts a persisted CustomTestCase into a canonical executable scenario object for ScenarioRunner.
   */
  static toExecutableScenario(customTest = {}, repoContext = {}) {
    const method = String(customTest.httpMethod || '').trim().toUpperCase();
    const endpoint = String(customTest.endpoint || '').trim();
    const inputObj = customTest.inputData;

    let inputSerialized = '';
    if (inputObj !== undefined && inputObj !== null) {
      if (typeof inputObj === 'string') {
        inputSerialized = inputObj.trim();
      } else if (typeof inputObj === 'object' && Object.keys(inputObj).length > 0) {
        inputSerialized = JSON.stringify(inputObj);
      }
    }

    let userInput = '';
    if (customTest.executionMode === 'script') {
      userInput = `[SCRIPT:${customTest.testFramework || 'node:test'}] ${customTest.name}`;
    } else if (endpoint && (customTest.targetType === 'api' || endpoint.startsWith('/'))) {
      const m = method || 'GET';
      userInput = ['POST', 'PUT', 'PATCH'].includes(m) && inputSerialized
        ? `${m} ${endpoint} ${inputSerialized}`
        : `${m} ${endpoint}`;
    } else if (inputSerialized) {
      userInput = `${customTest.targetFeature ? `[${customTest.targetFeature}] ` : ''}${inputSerialized}`;
    } else {
      userInput = customTest.description || customTest.name;
    }

    const expectedArr = [];
    if (customTest.expectedOutput) expectedArr.push(customTest.expectedOutput);
    if (Array.isArray(customTest.executionSteps)) {
      for (const st of customTest.executionSteps) {
        if (st && !expectedArr.includes(st)) expectedArr.push(st);
      }
    }

    return {
      id: customTest.customTestId,
      scenarioId: customTest.customTestId,
      displayId: customTest.displayId || customTest.customTestId,
      sequenceNumber: customTest.sequenceNumber || 0,
      customTestId: customTest.customTestId,
      title: customTest.name,
      objective: customTest.targetFeature || customTest.description || customTest.name,
      description: [
        customTest.description || customTest.name,
        Array.isArray(customTest.preconditions) && customTest.preconditions.length > 0
          ? `Preconditions: ${customTest.preconditions.join('; ')}`
          : '',
      ].filter(Boolean).join('\n'),
      repositoryDomain: repoContext?.crux?.domain || '',
      targetFeature: customTest.targetFeature || '',
      endpoint,
      httpMethod: method,
      preconditions: Array.isArray(customTest.preconditions) ? customTest.preconditions : [],
      executionSteps: Array.isArray(customTest.executionSteps) ? customTest.executionSteps : [],
      inputData: customTest.inputData ?? {},
      userInput,
      user_input: userInput,
      category: customTest.category || 'normal',
      riskLevel: String(customTest.priority || 'Medium').toLowerCase(),
      risk_level: String(customTest.priority || 'Medium').toLowerCase(),
      priority: customTest.priority || 'Medium',
      expectedOutput: customTest.expectedOutput,
      expectedBehavior: customTest.expectedOutput,
      expected_behavior: expectedArr.length > 0 ? expectedArr : [customTest.expectedOutput],
      expectedStatuses: (() => {
        if (Array.isArray(customTest.expectedStatuses) && customTest.expectedStatuses.length > 0) {
          return customTest.expectedStatuses.map(Number).filter(n => !Number.isNaN(n));
        }
        const mStatus = String(customTest.expectedOutput || '').match(/\b([1-5]\d{2})\b/);
        return mStatus ? [Number(mStatus[1])] : [];
      })(),
      expectedDbOutcome: customTest.expectedDbOutcome || (method === 'GET' ? 'NOT_APPLICABLE' : ''),
      assertions: Array.isArray(customTest.assertions) ? customTest.assertions : [],
      prerequisitePlan: Array.isArray(customTest.prerequisitePlan) ? customTest.prerequisitePlan : [],
      requiredRole: customTest.requiredRole || '',
      authenticationIntent: customTest.authenticationIntent || '',
      executionMode: customTest.executionMode || 'scenario',
      testFramework: customTest.testFramework || '',
      testScript: customTest.testScript || '',
      source: customTest.source || 'User Created',
      sourceReference: endpoint
        ? { type: customTest.targetType || 'api', target: `${method ? `${method} ` : ''}${endpoint}` }
        : null,
      failureConditions: [],
      availableTools: [],
    };
  }

  /**
   * Records execution results back onto a CustomTestCase document (append-only history + Fixed/Regression tracking).
   */
  static async recordCustomTestOutcome({
    customTestId = '',
    userId = null,
    agent = {},
    result = {},
    testRunId = '',
    commitId = '',
    branch = '',
  }) {
    if (!customTestId || !result || ['CANCELLED', 'STOPPED'].includes(result.status)) {
      return null;
    }

    const doc = await CustomTestCase.findOne({
      customTestId,
      ...(userId ? { $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] } : {}),
    });
    if (!doc) return null;

    const prevStatus = doc.status;
    const isPassed = result.status === 'PASSED';
    const isIncompatible = result.status === 'UNSUPPORTED' &&
      ['IRRELEVANT_SCENARIO', 'AGENT_INTERFACE_NOT_FOUND', 'MISSING_CAPABILITIES'].includes(result.errorCode);

    let nextStatus = prevStatus;
    if (isIncompatible) {
      nextStatus = 'Requires Review';
    } else if (isPassed) {
      if (['Failed', 'Still Failing', 'Regression Detected', 'Requires Review'].includes(prevStatus)) {
        nextStatus = 'Fixed';
      } else if (prevStatus === 'Fixed') {
        nextStatus = 'Fixed';
      } else {
        nextStatus = 'Passed';
      }
    } else {
      if (prevStatus === 'Passed' || prevStatus === 'Fixed') {
        nextStatus = 'Regression Detected';
      } else if (['Failed', 'Still Failing', 'Regression Detected', 'Requires Review'].includes(prevStatus)) {
        nextStatus = 'Still Failing';
      } else {
        nextStatus = 'Failed';
      }
    }

    const nextAttempt = (doc.totalAttempts || 0) + 1;
    const now = new Date();
    const actualOutput = sanitizeOutputText(
      result.actualOutput || result.actualResponse || result.actualBehavior || result.stdout || '',
      agent
    ).slice(0, 4000);
    const failureReason = sanitizeOutputText(result.failureReason || '', agent).slice(0, 1200);
    const errorLogs = Array.isArray(result.logs)
      ? result.logs
          .filter(l => l?.level === 'ERROR' || l?.level === 'WARN' || /fail|error|exception/i.test(l?.message || ''))
          .slice(-15)
          .map(l => sanitizeOutputText(`[${l.level || 'LOG'}] ${l.message || ''}`, agent))
      : [];

    doc.totalAttempts = nextAttempt;
    doc.status = nextStatus;
    doc.lastExecutedAt = now;
    doc.lastTestRunId = String(testRunId || '');
    doc.lastActualOutput = actualOutput;
    doc.lastFailureReason = isPassed ? '' : failureReason;
    doc.executionHistory.push({
      attemptNumber: nextAttempt,
      testRunId: String(testRunId || ''),
      commitId: String(commitId || agent.commitHash || ''),
      branch: String(branch || agent.branch || doc.branch || 'main'),
      statusAfterAttempt: nextStatus,
      rawRunnerStatus: String(result.status || 'FAILED'),
      actualOutput,
      failureReason: isPassed ? '' : failureReason,
      errorLogs,
      executionTimeMs: Number(result.executionTimeMs || 0),
      executedAt: now,
    });

    await doc.save();
    return doc.toObject();
  }
}

export default CustomTestCaseService;
