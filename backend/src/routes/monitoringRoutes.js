import express from 'express';
import { monitoringController } from '../controllers/monitoringController.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = express.Router();

// ─── Configurations ────────────────────────────────────────────────────────────
router.post('/configurations', authMiddleware, monitoringController.createConfiguration);
router.get('/configurations', authMiddleware, monitoringController.listConfigurations);
router.get('/configurations/:id', authMiddleware, monitoringController.getConfiguration);
router.put('/configurations/:id', authMiddleware, monitoringController.updateConfiguration);
router.patch('/configurations/:id/status', authMiddleware, monitoringController.updateStatus);

// ─── Executions ────────────────────────────────────────────────────────────────
router.post('/configurations/:configurationId/run', authMiddleware, monitoringController.runMonitoringCycle);
router.get('/executions', authMiddleware, monitoringController.listExecutions);
router.get('/executions/:executionId', authMiddleware, monitoringController.getExecution);
router.post('/executions/:executionId/cancel', authMiddleware, monitoringController.cancelExecution);
router.get('/executions/:executionId/report', authMiddleware, monitoringController.getReport);
router.get('/executions/:executionId/events', monitoringController.streamProgress);

// ─── Baselines ─────────────────────────────────────────────────────────────────
router.get('/agents/:agentId/baselines', authMiddleware, monitoringController.listBaselines);
router.post('/agents/:agentId/baselines', authMiddleware, monitoringController.createBaseline);
router.get('/baselines/:baselineId', authMiddleware, monitoringController.getBaseline);
router.post('/baselines/:baselineId/activate', authMiddleware, monitoringController.activateBaseline);

// ─── Drift & Regressions ───────────────────────────────────────────────────────
router.get('/drift', authMiddleware, monitoringController.listDrift);
router.get('/regressions', authMiddleware, monitoringController.listRegressions);
router.post('/regressions/:regressionId/verify', authMiddleware, monitoringController.verifyRegression);

// ─── Alerts ────────────────────────────────────────────────────────────────────
router.get('/alerts', authMiddleware, monitoringController.listAlerts);
router.get('/alerts/:alertId', authMiddleware, monitoringController.getAlert);
router.patch('/alerts/:alertId/status', authMiddleware, monitoringController.updateAlertStatus);

// ─── Analytics & Health ────────────────────────────────────────────────────────
router.get('/analytics/overview', authMiddleware, monitoringController.getAnalyticsOverview);
router.get('/analytics/agents/:agentId', authMiddleware, monitoringController.getAgentTrends);
router.get('/agents/:agentId/health', authMiddleware, monitoringController.getAgentHealth);

export default router;
