import express from 'express';
import { AdaptiveController } from '../controllers/adaptiveController.js';

const router = express.Router();

// Lifecycle endpoints
router.post('/', AdaptiveController.startEvaluation);
router.get('/', AdaptiveController.listEvaluations);
router.get('/:id', AdaptiveController.getEvaluation);
router.get('/:id/progress', AdaptiveController.streamProgress);
router.post('/:id/cancel', AdaptiveController.cancelEvaluation);

// Intelligence endpoints
router.get('/:id/intelligence', AdaptiveController.getIntelligence);

// Scenarios endpoints
router.get('/:id/scenarios', AdaptiveController.getScenarios);

// Coverage endpoints
router.get('/:id/coverage', AdaptiveController.getCoverage);

// Regression endpoints
router.get('/:id/regressions', AdaptiveController.getEvaluationRegressions);

// Report endpoints
router.get('/:id/report', AdaptiveController.getReport);

export default router;
