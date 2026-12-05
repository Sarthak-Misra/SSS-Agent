import express from 'express';
import { ContinuousEvaluationController } from '../controllers/continuousEvaluationController.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = express.Router();

// All continuous evaluation endpoints require authentication
router.use(authMiddleware);

// ─── Schedule Management ─────────────────────────────────────────────────────
router.post('/schedules', ContinuousEvaluationController.createSchedule);
router.get('/schedules', ContinuousEvaluationController.listSchedules);
router.get('/schedules/:id', ContinuousEvaluationController.getSchedule);
router.put('/schedules/:id', ContinuousEvaluationController.updateSchedule);
router.patch('/schedules/:id/status', ContinuousEvaluationController.updateScheduleStatus);
router.delete('/schedules/:id', ContinuousEvaluationController.deleteSchedule);
router.post('/schedules/:id/trigger', ContinuousEvaluationController.triggerSchedule);

// ─── Queue Management ─────────────────────────────────────────────────────────
router.get('/queue', ContinuousEvaluationController.listQueue);
router.get('/queue/:id', ContinuousEvaluationController.getQueueJob);
router.post('/queue/:id/cancel', ContinuousEvaluationController.cancelQueueJob);

// ─── Triggers ────────────────────────────────────────────────────────────────
router.post('/triggers/manual', ContinuousEvaluationController.triggerManual);
router.post('/triggers/repo-change', ContinuousEvaluationController.triggerRepoChange);

// ─── Multi-Repository Batch ──────────────────────────────────────────────────
router.post('/batches', ContinuousEvaluationController.createBatch);
router.get('/batches', ContinuousEvaluationController.listBatches);
router.get('/batches/:id', ContinuousEvaluationController.getBatch);
router.post('/batches/:id/cancel', ContinuousEvaluationController.cancelBatch);

// ─── Regressions ─────────────────────────────────────────────────────────────
router.get('/regressions', ContinuousEvaluationController.listRegressions);
router.get('/regressions/:id', ContinuousEvaluationController.getRegression);

// ─── History & Comparisons ───────────────────────────────────────────────────
router.get('/history', ContinuousEvaluationController.listHistory);
router.get('/history/compare', ContinuousEvaluationController.compareEvaluations);
router.get('/benchmark-comparison', ContinuousEvaluationController.compareRepositories);

// ─── Analytics ───────────────────────────────────────────────────────────────
router.get('/analytics/overview', ContinuousEvaluationController.getOverviewMetrics);
router.get('/analytics/trends', ContinuousEvaluationController.getTrends);

export default router;
