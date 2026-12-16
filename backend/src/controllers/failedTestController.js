import { FailedTestCaseService } from '../services/failedTestCaseService.js';

export const FailedTestController = {
  /**
   * GET /api/failed-tests
   * Lists failed/resolved test cases with filtering & dashboard KPI statistics.
   */
  async list(req, res) {
    try {
      const userId = req.user?._id || req.user?.id || req.user?.userId || null;
      const {
        repositoryId,
        agentId,
        feature,
        failureCategory,
        status,
        dateFrom,
        dateTo,
        search,
      } = req.query || {};

      const data = await FailedTestCaseService.listFailedTestCases({
        userId,
        repositoryId,
        agentId,
        feature,
        failureCategory,
        status,
        dateFrom,
        dateTo,
        search,
      });

      return res.json({ success: true, ...data });
    } catch (err) {
      console.error('[FailedTestController.list] Error:', err);
      return res.status(500).json({ error: 'FAILED_TESTS_LIST_ERROR', message: err.message });
    }
  },

  /**
   * POST /api/failed-tests/:failedTestId/rerun
   * Syncs repo branch, rebuilds sandbox, and re-executes a single exact saved failed test case.
   */
  async rerunSingle(req, res) {
    try {
      const userId = req.user?._id || req.user?.id || req.user?.userId || null;
      const { failedTestId } = req.params;
      const { skipSync } = req.body || {};

      const outcome = await FailedTestCaseService.rerunFailedTestCases({
        failedTestIds: [failedTestId],
        userId,
        skipSync: Boolean(skipSync),
      });

      return res.json(outcome);
    } catch (err) {
      console.error('[FailedTestController.rerunSingle] Error:', err);
      return res.status(500).json({ success: false, error: 'RERUN_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/failed-tests/rerun-selected
   * Syncs repo and re-executes selected failed/resolved test cases.
   */
  async rerunSelected(req, res) {
    try {
      const userId = req.user?._id || req.user?.id || req.user?.userId || null;
      const { failedTestIds, skipSync } = req.body || {};
      if (!Array.isArray(failedTestIds) || failedTestIds.length === 0) {
        return res.status(400).json({ success: false, error: 'INVALID_REQUEST', message: 'failedTestIds array is required.' });
      }

      const outcome = await FailedTestCaseService.rerunFailedTestCases({
        failedTestIds,
        userId,
        skipSync: Boolean(skipSync),
      });

      return res.json(outcome);
    } catch (err) {
      console.error('[FailedTestController.rerunSelected] Error:', err);
      return res.status(500).json({ success: false, error: 'RERUN_SELECTED_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/failed-tests/rerun-all
   * Syncs repo and re-executes all unresolved failed test cases for the selected repository.
   */
  async rerunAll(req, res) {
    try {
      const userId = req.user?._id || req.user?.id || req.user?.userId || null;
      const { repositoryId, agentId, skipSync } = req.body || {};

      const outcome = await FailedTestCaseService.rerunFailedTestCases({
        repositoryId,
        agentId,
        userId,
        skipSync: Boolean(skipSync),
      });

      return res.json(outcome);
    } catch (err) {
      console.error('[FailedTestController.rerunAll] Error:', err);
      return res.status(500).json({ success: false, error: 'RERUN_ALL_FAILED', message: err.message });
    }
  },

  /**
   * DELETE /api/failed-tests/:failedTestId
   * Deletes saved failed test case history entry ONLY (never touches connected repo DB).
   */
  async remove(req, res) {
    try {
      const userId = req.user?._id || req.user?.id || req.user?.userId || null;
      const { failedTestId } = req.params;

      const out = await FailedTestCaseService.deleteFailedTestCase({ failedTestId, userId });
      if (!out.deleted) {
        return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'Failed test case not found.' });
      }
      return res.json({ success: true, ...out });
    } catch (err) {
      console.error('[FailedTestController.remove] Error:', err);
      return res.status(500).json({ success: false, error: 'DELETE_FAILED', message: err.message });
    }
  },
};

export default FailedTestController;
