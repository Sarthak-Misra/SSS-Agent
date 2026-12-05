import express from 'express';
import { EvaluationController } from '../controllers/evaluationController.js';

const router = express.Router();

// Run management
router.post('/', EvaluationController.startEvaluation);
router.get('/', EvaluationController.listEvaluations);
router.get('/:evaluationId', EvaluationController.getEvaluation);
router.get('/:evaluationId/progress', EvaluationController.getEvaluationProgress);
router.post('/:evaluationId/cancel', EvaluationController.cancelEvaluation);

// Results & Diagnostics
router.get('/:evaluationId/tasks', EvaluationController.getEvaluationTasks);
router.get('/:evaluationId/evidence', EvaluationController.getEvaluationEvidence);
router.get('/:evaluationId/report', EvaluationController.getEvaluationReport);

// Agent-specific evaluations
router.get('/agent/:agentId/reliability', EvaluationController.getAgentReliability);
router.get('/agent/:agentId/history', EvaluationController.getAgentEvaluationHistory);

export default router;
