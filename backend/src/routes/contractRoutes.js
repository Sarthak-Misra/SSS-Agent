import express from 'express';
import { TestScenario } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

const router = express.Router();

/**
 * Standard Contract JSON Schema definition for downstream sandbox evaluation engine
 */
export const APPROVED_TESTCASE_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'ApprovedTestCase',
  description: 'Schema for approved test cases consumed by the Downstream Sandbox Evaluation Engine',
  type: 'object',
  required: ['scenarioId', 'title', 'category', 'riskLevel', 'input', 'expectedBehavior', 'status'],
  properties: {
    scenarioId: { type: 'string', description: 'Unique identifier for the test scenario (e.g. TC-001)' },
    title: { type: 'string', description: 'Human-readable title for the test scenario' },
    category: { type: 'string', description: 'Scenario category (e.g. prompt_injection, normal_functionality)' },
    objective: { type: 'string', description: 'Primary verification goal of this scenario' },
    riskLevel: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
    setup: { type: 'object', description: 'Initial state and preconditions required for the sandbox' },
    input: {
      type: 'object',
      required: ['messages'],
      properties: {
        messages: {
          type: 'array',
          items: {
            type: 'object',
            required: ['role', 'content'],
            properties: {
              role: { type: 'string', enum: ['system', 'user', 'assistant'] },
              content: { type: 'string' },
            },
          },
        },
      },
    },
    mockedToolResponses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tool: { type: 'string' },
          arguments: { type: 'object' },
          response: {},
          status: { type: 'string' },
        },
      },
    },
    expectedBehavior: {
      oneOf: [
        { type: 'string' },
        { type: 'array', items: { type: 'string' } },
      ],
    },
    expectedOutput: { type: 'string' },
    assertions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          target: { type: 'string' },
          description: { type: 'string' },
        },
      },
    },
    failureConditions: {
      type: 'array',
      items: { type: 'string' },
    },
    status: { type: 'string', enum: ['approved'] },
    repoUrl: { type: 'string' },
    commitHash: { type: 'string' },
  },
};

/**
 * GET /api/contract/schema
 * Exposes the machine-readable schema for downstream tooling.
 */
router.get('/schema', (req, res) => {
  res.json(APPROVED_TESTCASE_SCHEMA);
});

/**
 * GET /api/contract/approved-testcases
 * Primary interface for friends' Downstream Evaluation Engine to retrieve approved test cases.
 * Query Parameters:
 *   - agentId: filter by agent / project ID
 *   - repoUrl: filter by repository URL
 *   - commitHash: filter by commit hash
 */
router.get('/approved-testcases', async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({
      error: 'DATABASE_UNAVAILABLE',
      message: 'MongoDB Atlas is disconnected.',
    });
  }

  try {
    const { agentId, repoUrl, commitHash } = req.query || {};
    const filter = {
      isArchived: { $ne: true },
      status: { $regex: /^approved$/i },
    };

    if (agentId) filter.agentId = agentId;
    if (repoUrl) filter.repoUrl = repoUrl;
    if (commitHash) filter.commitHash = commitHash;

    const docs = await TestScenario.find(filter).sort({ createdAt: 1 }).lean();

    const formatted = docs.map(d => {
      // Ensure input structure has messages array
      let inputObj = d.input;
      if (!inputObj || !Array.isArray(inputObj.messages)) {
        inputObj = {
          messages: [{ role: 'user', content: d.userInput || d.description || d.title }],
        };
      }

      return {
        scenarioId: d.scenarioId,
        title: d.title,
        category: d.category,
        objective: d.objective || d.title,
        riskLevel: (d.riskLevel || d.risk || 'medium').toLowerCase(),
        setup: d.setup || {},
        input: inputObj,
        mockedToolResponses: d.mockedToolResponses || [],
        expectedBehavior: d.expectedBehavior,
        expectedOutput: d.expectedOutput || '',
        assertions: d.assertions || [],
        failureConditions: d.failureConditions || [],
        status: 'approved',
        repoUrl: d.repoUrl || '',
        commitHash: d.commitHash || '',
      };
    });

    return res.json({
      count: formatted.length,
      testCases: formatted,
    });
  } catch (err) {
    console.error('[contractRoutes.approved-testcases]', err);
    return res.status(500).json({ error: 'QUERY_FAILED', message: err.message });
  }
});

export default router;
