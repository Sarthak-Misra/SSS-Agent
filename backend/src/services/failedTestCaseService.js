import crypto from 'crypto';
import fs from 'fs';
import mongoose from 'mongoose';
import { Agent, CustomTestCase, FailedTestCase, User } from '../models/schema.js';
import { RepoService } from './repoService.js';
import { defaultScenarioRunner } from './scenarioRunner.js';
import { ScenarioRelevanceValidator } from './scenarioRelevanceValidator.js';
import { DatabaseRollbackService, SecureSecretVault, ApiVerificationService } from './sandbox/index.js';

const UNRESOLVED_STATUSES = [
  'Failed',
  'Still Failing',
  'Regression Detected',
  'Requires Review',
  'Re-testing',
  'INFRASTRUCTURE_ERROR',
  'CONFIGURATION_ERROR',
  'BLOCKED',
];

function classifyFailureOutcome(result = {}) {
  const statusUpper = String(result.status || '').toUpperCase();
  const errCode = String(result.errorCode || '').toUpperCase();
  const reason = String(result.failureReason || '');

  if (statusUpper === 'BLOCKED') {
    return { status: 'BLOCKED', failureType: 'blocked' };
  }
  if (
    statusUpper === 'CONFIGURATION_ERROR' ||
    ['CONFIGURATION_REQUIRED', 'MISSING_REQUIRED_ENV', 'INVALID_MONGODB_URI', 'DB_AUTH_FAILED', 'ENTRY_POINT_NOT_FOUND', 'REPOSITORY_UNAVAILABLE'].includes(errCode)
  ) {
    return { status: 'CONFIGURATION_ERROR', failureType: 'configuration' };
  }
  if (
    statusUpper === 'INFRASTRUCTURE_ERROR' ||
    statusUpper === 'INFRA_ERROR' ||
    statusUpper === 'SANDBOX_UNAVAILABLE' ||
    ['DB_DNS_NOT_FOUND', 'DB_CONNECTION_FAILED', 'DB_NETWORK_OR_IP_BLOCKED', 'API_NOT_RESPONDING', 'AGENT_STARTUP_FAILURE', 'SANDBOX_UNAVAILABLE'].includes(errCode) ||
    /querySrv\s+ENOTFOUND|ENOTFOUND\s+_mongodb|ECONNREFUSED|MongoDB connection error/i.test(reason)
  ) {
    return { status: 'INFRASTRUCTURE_ERROR', failureType: 'infrastructure' };
  }
  if (statusUpper === 'UNSUPPORTED') {
    return { status: 'Requires Review', failureType: 'application_bug' };
  }
  return { status: 'Failed', failureType: 'application_bug' };
}

function sanitizeForAudit(text, agent = {}) {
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

function buildErrorLogs(result, agent = {}) {
  const lines = [];
  if (result.failureReason) lines.push(`[Failure] ${result.failureReason}`);
  if (result.stderr) lines.push(`[stderr] ${String(result.stderr).slice(0, 1000)}`);
  if (Array.isArray(result.logs)) {
    for (const l of result.logs.slice(-15)) {
      if (l?.level === 'ERROR' || l?.level === 'WARN' || /fail|error|exception|timeout/i.test(l?.message || '')) {
        lines.push(`[${l.level || 'LOG'}] ${l.message || ''}`);
      }
    }
  }
  return lines.slice(0, 20).map(l => sanitizeForAudit(l, agent));
}

function buildFrozenDefinition(scenario = {}) {
  const userInput = scenario.user_input || scenario.userInput || scenario.description || scenario.title || '';
  return {
    id: scenario.id || scenario.scenarioId,
    scenarioId: scenario.scenarioId || scenario.id,
    title: scenario.title || 'Untitled Scenario',
    description: scenario.description || scenario.objective || userInput,
    objective: scenario.objective || scenario.title || '',
    category: scenario.category || 'normal',
    riskLevel: scenario.risk_level || scenario.riskLevel || scenario.risk || 'medium',
    userInput,
    user_input: userInput,
    input: scenario.input || { messages: [{ role: 'user', content: userInput }] },
    setup: scenario.setup || {},
    mockedToolResponses: Array.isArray(scenario.mockedToolResponses) ? scenario.mockedToolResponses : [],
    expectedBehavior: scenario.expectedBehavior || scenario.expected_behavior || [],
    expected_behavior: Array.isArray(scenario.expected_behavior)
      ? scenario.expected_behavior
      : (Array.isArray(scenario.expectedBehavior)
          ? scenario.expectedBehavior
          : (scenario.expectedBehavior ? String(scenario.expectedBehavior).split(' → ') : [])),
    expectedOutput: scenario.expectedOutput || scenario.expected_output || '',
    assertions: Array.isArray(scenario.assertions) ? scenario.assertions : [],
    failureConditions: Array.isArray(scenario.failureConditions || scenario.failure_conditions)
      ? (scenario.failureConditions || scenario.failure_conditions)
      : [],
    faultInjection: scenario.faultInjection || scenario.fault_injection || null,
    availableTools: Array.isArray(scenario.availableTools || scenario.available_tools)
      ? (scenario.availableTools || scenario.available_tools)
      : [],
    repositoryDomain: scenario.repositoryDomain || '',
    targetFeature: scenario.targetFeature || '',
    sourceReference: scenario.sourceReference || null,
    customTestId: scenario.customTestId || '',
    source: scenario.source === 'ai_generated' ? 'AI Generated' : (scenario.source || 'AI Generated'),
    priority: scenario.priority || 'Medium',
    preconditions: Array.isArray(scenario.preconditions) ? scenario.preconditions : [],
    executionSteps: Array.isArray(scenario.executionSteps) ? scenario.executionSteps : [],
    inputData: scenario.inputData ?? {},
    endpoint: scenario.endpoint || '',
    httpMethod: scenario.httpMethod || '',
    executionMode: scenario.executionMode || 'scenario',
    testFramework: scenario.testFramework || '',
    testScript: scenario.testScript || '',
  };
}

export class FailedTestCaseService {
  /**
   * Automatically persists failed scenario results or updates existing saved failed cases
   * (supporting Fixed transition on later pass & Regression Detected on relapse).
   */
  static async recordExecutionOutcome({
    userId = null,
    agent = {},
    scenario = {},
    result = {},
    testRunId = '',
    commitId = '',
  }) {
    if (!result || result.status === 'CANCELLED' || result.status === 'STOPPED') {
      return null;
    }

    const repositoryId = DatabaseRollbackService.resolveRepositoryId(agent);
    if (!repositoryId) return null;

    const scenarioId = String(scenario.scenarioId || scenario.id || result.scenarioId || '');
    if (!scenarioId) return null;

    const effectiveUserId = userId || agent.userId || undefined;
    const isPassed = result.status === 'PASSED';
    const isIncompatible = result.status === 'UNSUPPORTED' && ['IRRELEVANT_SCENARIO', 'AGENT_INTERFACE_NOT_FOUND', 'MISSING_CAPABILITIES'].includes(result.errorCode);

    const existing = await FailedTestCase.findOne({
      repositoryId,
      scenarioId,
      ...(effectiveUserId ? { $or: [{ userId: effectiveUserId }, { userId: { $exists: false } }, { userId: null }] } : {}),
    });

    // Only create brand-new records when a test FAILS (not on first-run passes)
    if (!existing && isPassed) {
      return null;
    }

    let resolvedCommit = commitId || agent.commitHash || '';
    if (!resolvedCommit && agent.workspaceDir && fs.existsSync(agent.workspaceDir)) {
      const cInfo = await RepoService.getWorkspaceCommit(agent.workspaceDir);
      resolvedCommit = cInfo.commitHash || '';
    }

    const now = new Date();
    const actualOutput = sanitizeForAudit(
      result.actualOutput || result.actualResponse || result.actualBehavior || result.stdout || '',
      agent
    ).slice(0, 4000);
    const failureReason = sanitizeForAudit(result.failureReason || '', agent).slice(0, 1200);
    const errorLogs = buildErrorLogs(result, agent);

    if (!existing) {
      const frozen = buildFrozenDefinition(scenario);
      const classified = isIncompatible
        ? { status: 'Requires Review', failureType: 'application_bug' }
        : classifyFailureOutcome(result);
      const initialStatus = classified.status;
      const endpointCandidate = frozen.endpoint || (String(frozen.userInput || '').match(/^(?:GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/i)?.[1] || '');
      const accurateFeature = endpointCandidate
        ? ScenarioRelevanceValidator.resolveTargetFeatureFromEndpoint(endpointCandidate, scenario.sourceReference?.file || '')
        : (scenario.targetFeature || result.targetFeature || scenario.objective || scenario.title || '');
      const attemptEntry = {
        attemptNumber: 1,
        testRunId: String(testRunId || ''),
        commitId: resolvedCommit,
        branch: agent.branch || result.branch || 'main',
        statusAfterAttempt: initialStatus,
        rawRunnerStatus: String(result.status || 'FAILED'),
        failureReason,
        actualOutput,
        executionTimeMs: Number(result.executionTimeMs || 0),
        errorLogs,
        executedAt: now,
      };

      return FailedTestCase.create({
        failedTestId: `ftc_${crypto.randomUUID()}`,
        userId: effectiveUserId,
        agentId: String(agent._id || agent.id || agent.agentId || ''),
        repositoryId,
        repositoryName: agent.fullName || agent.name || repositoryId,
        repoUrl: agent.repoUrl || '',
        branch: agent.branch || result.branch || 'main',
        commitId: resolvedCommit,
        scenarioId,
        customTestId: scenario.customTestId || result.customTestId || '',
        source: ['User Created', 'User Imported', 'AI Assisted'].includes(scenario.source || result.source)
          ? (scenario.source || result.source)
          : 'AI Generated',
        priority: scenario.priority || result.priority || 'Medium',
        targetFeature: accurateFeature || scenario.targetFeature || '',
        repositoryDomain: scenario.repositoryDomain || result.repositoryDomain || agent.crux?.domain || '',
        title: scenario.title || result.scenarioTitle || scenarioId,
        description: scenario.description || scenario.objective || '',
        category: scenario.category || result.category || 'normal',
        failureCategory: result.failureCategory || result.errorCode || 'Execution Failure',
        failureType: classified.failureType,
        resolutionSteps: Array.isArray(result.resolutionSteps) ? result.resolutionSteps : [],
        riskLevel: String(scenario.risk_level || scenario.riskLevel || 'medium').toLowerCase(),
        originalInput: frozen.originalInput || frozen.userInput,
        expectedOutput: frozen.expectedOutput || (Array.isArray(frozen.expectedBehavior) ? frozen.expectedBehavior.join(' → ') : String(frozen.expectedBehavior || '')),
        expectedBehavior: frozen.expectedBehavior,
        actualOutput,
        failureReason,
        errorLogs,
        sourceReference: scenario.sourceReference || result.sourceReference || null,
        executableDefinition: frozen,
        status: initialStatus,
        reviewReason: isIncompatible ? failureReason : '',
        attempts: 1,
        lastExecutedAt: now,
        resolvedAt: null,
        executionHistory: [attemptEntry],
      });
    }

    // Determine next transition preserving full history
    let nextStatus;
    let resolvedAt = existing.resolvedAt || null;
    let reviewReason = existing.reviewReason || '';

    if (isIncompatible) {
      nextStatus = 'Requires Review';
      reviewReason = failureReason || 'Test case incompatible with updated repository.';
    } else if (isPassed) {
      nextStatus = 'Fixed';
      resolvedAt = now;
      reviewReason = '';
    } else if (existing.status === 'Fixed' || existing.status === 'Regression Detected') {
      nextStatus = 'Regression Detected';
      resolvedAt = null;
      reviewReason = '';
    } else {
      nextStatus = 'Still Failing';
      reviewReason = '';
    }

    const nextAttempt = (existing.attempts || 0) + 1;
    const attemptEntry = {
      attemptNumber: nextAttempt,
      testRunId: String(testRunId || ''),
      commitId: resolvedCommit,
      branch: agent.branch || existing.branch || 'main',
      statusAfterAttempt: nextStatus,
      rawRunnerStatus: String(result.status || ''),
      failureReason: isPassed ? '' : failureReason,
      actualOutput,
      executionTimeMs: Number(result.executionTimeMs || 0),
      errorLogs: isPassed ? [] : errorLogs,
      executedAt: now,
    };

    return FailedTestCase.findOneAndUpdate(
      { _id: existing._id },
      {
        $set: {
          agentId: String(agent._id || agent.id || existing.agentId || ''),
          commitId: resolvedCommit || existing.commitId,
          actualOutput,
          failureReason: isPassed ? '' : failureReason,
          failureCategory: result.failureCategory || result.errorCode || existing.failureCategory,
          errorLogs: isPassed ? [] : errorLogs,
          status: nextStatus,
          reviewReason,
          attempts: nextAttempt,
          lastExecutedAt: now,
          resolvedAt,
        },
        $push: { executionHistory: attemptEntry },
      },
      { new: true }
    );
  }

  /**
   * Lists failed/resolved test cases and computes dashboard KPI statistics.
   */
  static async listFailedTestCases({
    userId = null,
    repositoryId = null,
    agentId = null,
    feature = null,
    failureCategory = null,
    status = null,
    dateFrom = null,
    dateTo = null,
    search = null,
  } = {}) {
    const query = {};
    if (userId) {
      query.$or = [{ userId }, { userId: { $exists: false } }, { userId: null }];
    }

    if (repositoryId && repositoryId !== 'All') {
      query.repositoryId = String(repositoryId).trim().toLowerCase().replace(/\.git$/i, '');
    } else if (agentId && agentId !== 'All') {
      const ag = mongoose.Types.ObjectId.isValid(agentId)
        ? await Agent.findById(agentId).lean()
        : await Agent.findOne({ $or: [{ name: agentId }, { fullName: agentId }] }).lean();
      if (ag) {
        query.repositoryId = DatabaseRollbackService.resolveRepositoryId(ag);
      } else {
        query.agentId = agentId;
      }
    }

    if (feature && feature !== 'All') {
      query.targetFeature = new RegExp(feature.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    if (failureCategory && failureCategory !== 'All') {
      query.failureCategory = failureCategory;
    }
    if (status && status !== 'All') {
      query.status = status;
    }
    if (dateFrom || dateTo) {
      query.lastExecutedAt = {};
      if (dateFrom) query.lastExecutedAt.$gte = new Date(dateFrom);
      if (dateTo) {
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        query.lastExecutedAt.$lte = end;
      }
    }
    if (search && search.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { title: rx },
            { scenarioId: rx },
            { targetFeature: rx },
            { failureReason: rx },
            { originalInput: rx },
          ],
        },
      ];
    }

    const cases = await FailedTestCase.find(query)
      .sort({ lastExecutedAt: -1, updatedAt: -1 })
      .limit(300)
      .lean();

    // Compute repository-scoped totals before status/search narrowing for accurate dashboard KPIs
    const kpiScope = {};
    if (query.$or) kpiScope.$or = query.$or;
    if (query.repositoryId) kpiScope.repositoryId = query.repositoryId;
    else if (query.agentId) kpiScope.agentId = query.agentId;

    const allRepoCases = await FailedTestCase.find(kpiScope).lean();
    const appBugs = allRepoCases.filter(c => (c.failureType || 'application_bug') === 'application_bug');
    const infraErrorsCount = allRepoCases.filter(c => c.failureType === 'infrastructure' || c.status === 'INFRASTRUCTURE_ERROR').length;
    const configErrorsCount = allRepoCases.filter(c => c.failureType === 'configuration' || c.status === 'CONFIGURATION_ERROR').length;
    const blockedCount = allRepoCases.filter(c => c.failureType === 'blocked' || c.status === 'BLOCKED').length;

    const totalSaved = allRepoCases.length;
    const fixedCount = allRepoCases.filter(c => c.status === 'Fixed').length;
    const unresolvedFailed = allRepoCases.filter(c => UNRESOLVED_STATUSES.includes(c.status)).length;
    const regressionCount = allRepoCases.filter(c => c.status === 'Regression Detected').length;
    const requiresReviewCount = allRepoCases.filter(c => c.status === 'Requires Review').length;
    const fixSuccessRate = appBugs.length > 0 ? Math.round((appBugs.filter(c => c.status === 'Fixed').length / appBugs.length) * 100) : null;
    const lastExecutedAt = allRepoCases.reduce((latest, c) => {
      const t = c.lastExecutedAt ? new Date(c.lastExecutedAt).getTime() : 0;
      return t > latest ? t : latest;
    }, 0);

    const unresolvedCases = cases.filter(c => c.status !== 'Fixed');
    const resolvedCases = cases.filter(c => c.status === 'Fixed');

    const distinctReposMap = new Map();
    const featuresSet = new Set();
    const categoriesSet = new Set();
    for (const c of allRepoCases) {
      if (c.repositoryId && !distinctReposMap.has(c.repositoryId)) {
        distinctReposMap.set(c.repositoryId, {
          repositoryId: c.repositoryId,
          repositoryName: c.repositoryName || c.repositoryId,
          agentId: c.agentId,
        });
      }
      if (c.targetFeature) featuresSet.add(c.targetFeature);
      if (c.failureCategory) categoriesSet.add(c.failureCategory);
    }

    return {
      stats: {
        totalSaved,
        applicationBugsCount: appBugs.length,
        infrastructureErrorsCount: infraErrorsCount,
        configurationErrorsCount: configErrorsCount,
        blockedCount,
        unresolvedFailed,
        fixedCount,
        regressionCount,
        requiresReviewCount,
        fixSuccessRate,
        lastExecutedAt: lastExecutedAt ? new Date(lastExecutedAt).toISOString() : null,
      },
      unresolvedCases,
      resolvedCases,
      cases,
      filters: {
        repositories: Array.from(distinctReposMap.values()),
        features: Array.from(featuresSet),
        failureCategories: Array.from(categoriesSet),
      },
    };
  }

  /**
   * Synchronizes the connected repository to latest branch code, verifies compatibility,
   * and re-executes exact original failed test definitions inside the sandbox.
   */
  static async rerunFailedTestCases({
    failedTestIds = [],
    repositoryId = null,
    agentId = null,
    userId = null,
    skipSync = false,
    agentOverride = null,
    overrideEnv = null,
  } = {}) {
    let targetFilter = {};
    if (userId) {
      targetFilter.$or = [{ userId }, { userId: { $exists: false } }, { userId: null }];
    }

    if (Array.isArray(failedTestIds) && failedTestIds.length > 0) {
      targetFilter.failedTestId = { $in: failedTestIds };
    } else {
      targetFilter.status = { $in: UNRESOLVED_STATUSES };
      if (repositoryId && repositoryId !== 'All') {
        targetFilter.repositoryId = String(repositoryId).trim().toLowerCase().replace(/\.git$/i, '');
      } else if (agentId && agentId !== 'All') {
        const ag = mongoose.Types.ObjectId.isValid(agentId)
          ? await Agent.findById(agentId).lean()
          : await Agent.findOne({ $or: [{ name: agentId }, { fullName: agentId }] }).lean();
        if (ag) {
          targetFilter.repositoryId = DatabaseRollbackService.resolveRepositoryId(ag);
        } else {
          targetFilter.agentId = agentId;
        }
      }
    }

    const candidates = await FailedTestCase.find(targetFilter).sort({ lastExecutedAt: -1 }).lean();
    if (candidates.length === 0) {
      return {
        success: true,
        executed: 0,
        fixed: 0,
        stillFailing: 0,
        regressionDetected: 0,
        requiresReview: 0,
        skippedLocked: 0,
        results: [],
        message: 'No matching failed test cases found to re-run.',
      };
    }

    // Acquire atomic re-testing locks to prevent duplicate parallel executions
    const lockedCases = [];
    let skippedLocked = 0;
    for (const cand of candidates) {
      const locked = await FailedTestCase.findOneAndUpdate(
        { _id: cand._id, isRetestingLock: { $ne: true } },
        { $set: { isRetestingLock: true, status: 'Re-testing' } },
        { new: true }
      ).lean();
      if (locked) {
        lockedCases.push({ doc: locked, previousStatus: cand.status });
      } else {
        skippedLocked++;
      }
    }

    let userToken = null;
    if (userId) {
      try {
        const userDoc = await User.findById(userId).lean();
        userToken = userDoc?.githubToken || null;
      } catch { /* ignore */ }
    }

    // Group by repositoryId so each connected repository is synced & rebuilt ONCE per re-test batch
    const syncedByRepo = new Map();
    const results = [];
    let fixed = 0;
    let stillFailing = 0;
    let regressionDetected = 0;
    let requiresReview = 0;

    try {
      for (const { doc, previousStatus } of lockedCases) {
        let syncCtx = syncedByRepo.get(doc.repositoryId);
        if (!syncCtx) {
          let agentDoc = agentOverride || null;
          if (!agentDoc && doc.agentId && mongoose.Types.ObjectId.isValid(doc.agentId)) {
            agentDoc = await Agent.findById(doc.agentId).lean();
          }
          if (!agentDoc) {
            agentDoc = await Agent.findOne({
              $or: [
                { repoUrl: doc.repoUrl || doc.repositoryId },
                { fullName: doc.repositoryName || doc.repositoryId },
                { name: doc.repositoryName },
              ],
            }).sort({ updatedAt: -1 }).lean();
          }

          if (!agentDoc) {
            syncCtx = { error: `Connected repository "${doc.repositoryName || doc.repositoryId}" not found or disconnected without repoUrl.` };
          } else {
            let effectiveWorkspace = agentDoc.workspaceDir;
            let effectiveManifest = agentDoc.manifest || {};
            let commitHash = agentDoc.commitHash || doc.commitId || '';

            if (!skipSync) {
              try {
                const syncRes = await RepoService.syncRepoWorkspace({
                  workspaceDir: agentDoc.workspaceDir,
                  repoUrl: agentDoc.repoUrl || doc.repoUrl,
                  branch: agentDoc.branch || doc.branch || 'main',
                  token: userToken,
                });
                effectiveWorkspace = syncRes.workspaceDir;
                effectiveManifest = syncRes.manifest;
                commitHash = syncRes.commitHash || commitHash;

                if (agentDoc._id) {
                  await Agent.updateOne(
                    { _id: agentDoc._id },
                    {
                      $set: {
                        workspaceDir: effectiveWorkspace,
                        commitHash,
                        manifest: {
                          ...effectiveManifest,
                          environment: agentDoc.manifest?.environment || agentDoc.environment || {},
                        },
                        updatedAt: new Date(),
                      },
                    }
                  ).catch(() => {});
                }
              } catch (syncErr) {
                console.warn(`[FailedTestCaseService] Workspace sync warning for ${doc.repositoryName}: ${syncErr.message}`);
                if (!effectiveWorkspace || !fs.existsSync(effectiveWorkspace)) {
                  syncCtx = { error: `Repository sync failed: ${syncErr.message}` };
                }
              }
            } else if (effectiveWorkspace && fs.existsSync(effectiveWorkspace)) {
              const { AgentAnalyzer } = await import('./agentAnalyzer.js');
              effectiveManifest = await AgentAnalyzer.analyze(effectiveWorkspace, {
                repoUrl: agentDoc.repoUrl || doc.repoUrl || '',
                branch: agentDoc.branch || doc.branch || 'main',
              });
              const cInfo = await RepoService.getWorkspaceCommit(effectiveWorkspace);
              commitHash = cInfo.commitHash || commitHash;
            }

            if (!syncCtx) {
              const mergedEnv = {
                ...(agentDoc.manifest?.environment || {}),
                ...(agentDoc.environment || {}),
                ...(agentDoc._id ? SecureSecretVault.getSecrets(String(agentDoc._id)) : {}),
                ...(overrideEnv || {}),
              };
              syncCtx = {
                agent: {
                  ...agentDoc,
                  id: String(agentDoc._id || agentDoc.id || doc.agentId),
                  workspaceDir: effectiveWorkspace,
                  commitHash,
                  environment: mergedEnv,
                  manifest: { ...effectiveManifest, environment: mergedEnv },
                },
                workspaceDir: effectiveWorkspace,
                manifest: { ...effectiveManifest, environment: mergedEnv },
                commitHash,
              };
            }
          }
          syncedByRepo.set(doc.repositoryId, syncCtx);
        }

        const rerunId = `rerun_${doc.failedTestId}_${Date.now().toString(36)}`;

        if (syncCtx.error) {
          const updated = await this._finalizeRerunOutcome({
            doc,
            previousStatus,
            nextStatus: 'Requires Review',
            reviewReason: syncCtx.error,
            rawRunnerStatus: 'INFRA_ERROR',
            failureReason: syncCtx.error,
            actualOutput: '',
            errorLogs: [syncCtx.error],
            executionTimeMs: 0,
            testRunId: rerunId,
            commitId: doc.commitId,
            branch: doc.branch,
          });
          requiresReview++;
          results.push(updated);
          continue;
        }

        // Exact original frozen test definition (NO Gemini regeneration!)
        const frozenScenario = buildFrozenDefinition(doc.executableDefinition || doc);

        // Compatibility verification against synchronized repository before running (skip endpoint/NL check for script tests)
        if (frozenScenario.executionMode !== 'script') {
          const compat = ScenarioRelevanceValidator.validateScenario(frozenScenario, {
            manifest: syncCtx.manifest,
            crux: syncCtx.agent?.crux || {},
            agentData: syncCtx.agent,
          });
          const incompatibleReasons = compat.reasons.filter(r =>
            r.startsWith('HALLUCINATED_ENDPOINT') ||
            r.startsWith('HALLUCINATED_TOOL') ||
            r.startsWith('SCHEMA_FIELD_MISMATCH') ||
            r.startsWith('UNSUPPORTED_NON_AGENT_SCENARIO')
          );

          if (!compat.relevant && incompatibleReasons.length > 0) {
            const reason = `Test case incompatible with updated repository: ${incompatibleReasons.join('; ')}`;
            const updated = await this._finalizeRerunOutcome({
              doc,
              previousStatus,
              nextStatus: 'Requires Review',
              reviewReason: reason,
              rawRunnerStatus: 'UNSUPPORTED',
              failureReason: reason,
              actualOutput: '',
              errorLogs: [reason],
              executionTimeMs: 0,
              testRunId: rerunId,
              commitId: syncCtx.commitHash,
              branch: syncCtx.agent.branch || doc.branch,
            });
            requiresReview++;
            results.push(updated);
            continue;
          }
        }

        // Execute exact original scenario inside sandbox
        const runnerResult = await defaultScenarioRunner.runScenario({
          scenario: frozenScenario,
          agent: syncCtx.agent,
          agentDir: syncCtx.workspaceDir,
          manifest: syncCtx.manifest,
          testRunId: rerunId,
          timeoutMs: 35000,
        });

        let nextStatus;
        let reviewReason = '';
        if (runnerResult.status === 'UNSUPPORTED' || runnerResult.errorCode === 'IRRELEVANT_SCENARIO') {
          nextStatus = 'Requires Review';
          reviewReason = runnerResult.failureReason || 'Scenario is incompatible with current repository state.';
          requiresReview++;
        } else if (runnerResult.status === 'PASSED') {
          nextStatus = 'Fixed';
          fixed++;
        } else if (previousStatus === 'Fixed' || previousStatus === 'Regression Detected') {
          nextStatus = 'Regression Detected';
          regressionDetected++;
        } else {
          nextStatus = 'Still Failing';
          stillFailing++;
        }

        const updated = await this._finalizeRerunOutcome({
          doc,
          previousStatus,
          nextStatus,
          reviewReason,
          rawRunnerStatus: runnerResult.status,
          failureReason: sanitizeForAudit(runnerResult.failureReason || '', syncCtx.agent),
          actualOutput: sanitizeForAudit(runnerResult.actualOutput || runnerResult.actualResponse || runnerResult.actualBehavior || runnerResult.stdout || '', syncCtx.agent).slice(0, 4000),
          errorLogs: buildErrorLogs(runnerResult, syncCtx.agent),
          executionTimeMs: Number(runnerResult.executionTimeMs || 0),
          testRunId: rerunId,
          commitId: syncCtx.commitHash,
          branch: syncCtx.agent.branch || doc.branch,
        });

        results.push(updated);
      }
    } finally {
      // Always release atomic locks on any remaining locked docs
      const lockedIds = lockedCases.map(c => c.doc._id);
      if (lockedIds.length > 0) {
        await FailedTestCase.updateMany(
          { _id: { $in: lockedIds }, isRetestingLock: true },
          { $set: { isRetestingLock: false } }
        ).catch(() => {});
      }
    }

    return {
      success: true,
      executed: results.length,
      fixed,
      stillFailing,
      regressionDetected,
      requiresReview,
      skippedLocked,
      results,
    };
  }

  static async _finalizeRerunOutcome({
    doc,
    nextStatus,
    reviewReason,
    rawRunnerStatus,
    failureReason,
    actualOutput,
    errorLogs,
    executionTimeMs,
    testRunId,
    commitId,
    branch,
  }) {
    const now = new Date();
    const nextAttempt = (doc.attempts || 0) + 1;
    const isFixed = nextStatus === 'Fixed';

    const historyEntry = {
      attemptNumber: nextAttempt,
      testRunId,
      commitId: commitId || doc.commitId || '',
      branch: branch || doc.branch || 'main',
      statusAfterAttempt: nextStatus,
      rawRunnerStatus: String(rawRunnerStatus || ''),
      failureReason: isFixed ? '' : (failureReason || ''),
      actualOutput: actualOutput || '',
      executionTimeMs: executionTimeMs || 0,
      errorLogs: isFixed ? [] : (errorLogs || []),
      executedAt: now,
    };

    const updatedFailedDoc = await FailedTestCase.findOneAndUpdate(
      { _id: doc._id },
      {
        $set: {
          commitId: commitId || doc.commitId || '',
          status: nextStatus,
          reviewReason: reviewReason || '',
          failureReason: isFixed ? '' : (failureReason || ''),
          actualOutput: actualOutput || '',
          errorLogs: isFixed ? [] : (errorLogs || []),
          attempts: nextAttempt,
          lastExecutedAt: now,
          resolvedAt: isFixed ? (doc.resolvedAt || now) : null,
          isRetestingLock: false,
        },
        $push: { executionHistory: historyEntry },
      },
      { new: true }
    ).lean();

    // Sync status and execution history back to CustomTestCase when the failed test originated from a custom test
    if (doc.customTestId) {
      await CustomTestCase.findOneAndUpdate(
        { customTestId: doc.customTestId },
        {
          $set: {
            status: nextStatus,
            lastExecutedAt: now,
            lastTestRunId: testRunId,
            lastActualOutput: actualOutput || '',
            lastFailureReason: isFixed ? '' : (failureReason || ''),
          },
          $inc: { totalAttempts: 1 },
          $push: {
            executionHistory: {
              attemptNumber: nextAttempt,
              testRunId,
              commitId: commitId || doc.commitId || '',
              branch: branch || doc.branch || 'main',
              statusAfterAttempt: nextStatus,
              rawRunnerStatus: String(rawRunnerStatus || ''),
              actualOutput: actualOutput || '',
              failureReason: isFixed ? '' : (failureReason || ''),
              errorLogs: isFixed ? [] : (errorLogs || []),
              executionTimeMs: executionTimeMs || 0,
              executedAt: now,
            },
          },
        }
      ).catch(() => {});
    }

    return updatedFailedDoc;
  }

  /**
   * Removes a saved test case from SSS Agent's history only (NEVER modifies connected repo DB).
   */
  static async deleteFailedTestCase({ failedTestId, userId = null } = {}) {
    const filter = { failedTestId };
    if (userId) {
      filter.$or = [{ userId }, { userId: { $exists: false } }, { userId: null }];
    }
    const res = await FailedTestCase.deleteOne(filter);
    return { deleted: res.deletedCount > 0, deletedCount: res.deletedCount };
  }
}

export default FailedTestCaseService;
