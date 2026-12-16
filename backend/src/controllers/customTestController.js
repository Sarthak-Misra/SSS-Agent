import { isDatabaseConnected } from '../config/db.js';
import { CustomTestCase } from '../models/schema.js';
import { CustomTestCaseService } from '../services/customTestCaseService.js';
import { TestRunController } from './testRunController.js';

function resolveUserId(req) {
  return req.user?.userId || null;
}

export const CustomTestController = {
  /**
   * GET /api/custom-tests
   */
  async list(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const data = await CustomTestCaseService.listCustomTestCases({
        userId: resolveUserId(req),
        agentId: req.query.agentId || '',
        repositoryId: req.query.repositoryId || '',
        source: req.query.source || '',
        priority: req.query.priority || '',
        status: req.query.status || '',
        category: req.query.category || '',
        search: req.query.search || '',
      });
      return res.json(data);
    } catch (err) {
      console.error('[customTestController] list error:', err);
      return res.status(500).json({ error: 'LIST_CUSTOM_TESTS_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/custom-tests
   */
  async create(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const testCase = await CustomTestCaseService.createCustomTestCase(req.body || {}, {
        userId: resolveUserId(req),
      });
      return res.status(201).json({ testCase });
    } catch (err) {
      const code = err.code === 'SCRIPT_SECURITY_VIOLATION' ? 400 : 400;
      return res.status(code).json({
        error: err.code || 'CREATE_CUSTOM_TEST_FAILED',
        message: err.message,
        validation: err.validation || null,
      });
    }
  },

  /**
   * PUT /api/custom-tests/:customTestId
   */
  async update(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const updated = await CustomTestCaseService.updateCustomTestCase(req.params.customTestId, req.body || {}, {
        userId: resolveUserId(req),
      });
      if (!updated) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Custom test case not found.' });
      }
      return res.json({ testCase: updated });
    } catch (err) {
      return res.status(400).json({
        error: err.code || 'UPDATE_CUSTOM_TEST_FAILED',
        message: err.message,
      });
    }
  },

  /**
   * POST /api/custom-tests/:customTestId/duplicate
   */
  async duplicate(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const copy = await CustomTestCaseService.duplicateCustomTestCase(req.params.customTestId, {
        userId: resolveUserId(req),
      });
      if (!copy) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Custom test case not found.' });
      }
      return res.status(201).json({ testCase: copy });
    } catch (err) {
      return res.status(500).json({ error: 'DUPLICATE_CUSTOM_TEST_FAILED', message: err.message });
    }
  },

  /**
   * DELETE /api/custom-tests/:customTestId
   */
  async remove(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const result = await CustomTestCaseService.deleteCustomTestCase(req.params.customTestId, {
        userId: resolveUserId(req),
      });
      if (!result.deleted) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Custom test case not found.' });
      }
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: 'DELETE_CUSTOM_TEST_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/custom-tests/validate
   */
  async validate(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const data = await CustomTestCaseService.validateCustomTestPayload(req.body || {}, {
        userId: resolveUserId(req),
      });
      return res.json(data);
    } catch (err) {
      return res.status(400).json({ error: 'VALIDATION_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/custom-tests/convert-nl
   * Converts plain English description into structured draft via Gemini for user approval.
   */
  async convertNaturalLanguage(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const data = await CustomTestCaseService.convertNaturalLanguageToCustomTest({
        naturalLanguage: req.body?.naturalLanguage || req.body?.description || '',
        agentId: req.body?.agentId || '',
        repositoryId: req.body?.repositoryId || '',
        userId: resolveUserId(req),
      });
      return res.json(data);
    } catch (err) {
      console.error('[customTestController] convertNaturalLanguage error:', err);
      const status = err.message?.includes('GEMINI_NOT_CONFIGURED') ? 503 : 400;
      return res.status(status).json({ error: 'NL_CONVERSION_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/custom-tests/import
   */
  async importTests(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const data = await CustomTestCaseService.importCustomTestCases({
        fileName: req.body?.fileName || '',
        fileFormat: req.body?.fileFormat || '',
        content: req.body?.content || '',
        isBase64: Boolean(req.body?.isBase64),
        agentId: req.body?.agentId || '',
        repositoryId: req.body?.repositoryId || '',
        userId: resolveUserId(req),
      });
      return res.status(201).json(data);
    } catch (err) {
      return res.status(400).json({ error: 'IMPORT_CUSTOM_TESTS_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/custom-tests/export
   */
  async exportTests(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const ids = req.query.customTestIds
        ? String(req.query.customTestIds).split(',').map(s => s.trim()).filter(Boolean)
        : [];
      const exported = await CustomTestCaseService.exportCustomTestCases({
        format: req.query.format || 'json',
        agentId: req.query.agentId || '',
        repositoryId: req.query.repositoryId || '',
        customTestIds: ids,
        userId: resolveUserId(req),
      });
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
      return res.send(exported.body);
    } catch (err) {
      return res.status(400).json({ error: 'EXPORT_CUSTOM_TESTS_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/custom-tests/run
   * Executes a single custom test, selected custom tests, all custom tests, or combined mode via TestRunController.
   */
  async runTests(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const customTestIds = Array.isArray(req.body?.customTestIds)
        ? req.body.customTestIds
        : (req.params?.customTestId ? [req.params.customTestId] : []);

      let agentId = req.body?.agentId || '';
      if (!agentId && customTestIds.length > 0) {
        const firstDoc = await CustomTestCase.findOne({ customTestId: customTestIds[0] }).lean();
        if (firstDoc) {
          agentId = firstDoc.agentId || firstDoc.repositoryId;
        }
      }

      req.body = {
        ...(req.body || {}),
        agentId,
        testingMode: req.body?.testingMode || 'custom',
        customTestIds,
      };
      return TestRunController.createTestRun(req, res);
    } catch (err) {
      return res.status(400).json({ error: 'RUN_CUSTOM_TESTS_FAILED', message: err.message });
    }
  },
};

export default CustomTestController;
