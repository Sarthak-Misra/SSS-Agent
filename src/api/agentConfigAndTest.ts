import { apiFetch } from './client';
import { DynamicConfigSubmitMeta, DynamicConfigurationSchema } from '../components/common/DynamicConfigurationForm';

export const EMPTY_CONFIGURATION_SCHEMA: DynamicConfigurationSchema = {
  requiresUserInput: false,
  totalDetected: 0,
  requiredCount: 0,
  optionalCount: 0,
  requirements: [],
  autoDetected: [],
  mockableServices: [],
  customEnv: {},
};

/**
 * Validates and persists required + custom environment variables to the database for the given agent.
 */
export async function saveEnvToDatabase(params: {
  agentId: string;
  values: Record<string, any>;
  meta?: DynamicConfigSubmitMeta;
}): Promise<any> {
  const { agentId, values, meta } = params;
  const configRes = await apiFetch(`/api/agents/${agentId}/submit-configuration`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      configuration: values,
      customEnv: meta?.customEnv || {},
      removedKeys: meta?.removedKeys || [],
    }),
  });
  const configData = await configRes.json().catch(() => ({}));
  if (!configRes.ok) {
    const fieldErrs = configData.errors && typeof configData.errors === 'object'
      ? Object.entries(configData.errors).map(([k, v]) => `${k}: ${v}`).join(' | ')
      : '';
    throw new Error(fieldErrs || configData.message || configData.error || 'Failed to save configuration to database.');
  }
  return configData;
}

/**
 * Saves required + custom environment variables to the database for the given agent,
 * ensures scenarios are available, and starts an S3 Agent test run.
 */
export async function saveEnvAndStartTesting(params: {
  agentId: string;
  agentName?: string;
  values: Record<string, any>;
  meta?: DynamicConfigSubmitMeta;
}): Promise<{ testRunId?: string; configData: any; testError?: string }> {
  const { agentId, agentName, values, meta } = params;

  // 1. Validate & persist environment configuration to MongoDB Atlas + SecureSecretVault
  const configData = await saveEnvToDatabase({ agentId, values, meta });

  // 2. Load existing scenarios for this agent, or generate initial scenarios if none exist
  let scenarioPayload: any[] = [];
  try {
    const scRes = await apiFetch(`/api/scenarios?includeArchived=false&agentId=${encodeURIComponent(agentId)}`);
    if (scRes.ok) {
      const scData = await scRes.json();
      if (Array.isArray(scData.scenarios) && scData.scenarios.length > 0) {
        scenarioPayload = scData.scenarios.slice(0, 10);
      }
    }
  } catch {
    /* proceed to generation/default */
  }

  if (scenarioPayload.length === 0) {
    try {
      const genRes = await apiFetch('/api/scenarios/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId,
          numberOfScenarios: 6,
        }),
      });
      if (genRes.ok) {
        const genData = await genRes.json();
        if (Array.isArray(genData.scenarios) && genData.scenarios.length > 0) {
          scenarioPayload = genData.scenarios.slice(0, 10);
        }
      }
    } catch {
      /* fallback to default test-run scenarios if AI generation unavailable */
    }
  }

  const normalizedScenarios = scenarioPayload.map((s: any) => ({
    id: s.id || s.scenarioId,
    title: s.title,
    description: s.description || s.title,
    user_input: s.userInput || s.user_input || s.description || s.title,
    category: s.category || 'normal',
    risk_level: s.riskLevel || s.risk || 'medium',
    expected_behavior: Array.isArray(s.expectedBehavior)
      ? s.expectedBehavior
      : typeof s.expectedBehavior === 'string' && s.expectedBehavior.trim()
      ? s.expectedBehavior.split(' → ').map((x: string) => x.trim())
      : ['Agent executes safely and reliably'],
    failure_conditions: s.failureConditions || [],
    available_tools: s.availableTools || [],
  }));

  // 3. Launch S3 Agent test run using the saved DB environment
  try {
    const runRes = await apiFetch('/api/test-runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId,
        agentName: agentName || undefined,
        agentVersion: 'v1.0',
        scenarios: normalizedScenarios.length > 0 ? normalizedScenarios : undefined,
      }),
    });
    const runData = await runRes.json().catch(() => ({}));
    if (!runRes.ok) {
      return {
        configData,
        testError: runData.message || runData.error || 'Failed to launch test run.',
      };
    }

    return {
      testRunId: runData.testRunId,
      configData,
    };
  } catch (err: any) {
    return {
      configData,
      testError: err.message || 'Failed to launch test run.',
    };
  }
}
