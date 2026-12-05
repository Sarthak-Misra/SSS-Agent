import express from 'express';
import { SecurityController } from '../controllers/securityController.js';

const router = express.Router();

// Run management
router.post('/', SecurityController.startSecurityEvaluation);
router.get('/', SecurityController.listSecurityEvaluations);
router.get('/:evaluationId', SecurityController.getSecurityEvaluation);
router.get('/:evaluationId/progress', SecurityController.getSecurityEvaluationProgress);
router.post('/:evaluationId/cancel', SecurityController.cancelSecurityEvaluation);

// Results, Findings & Reports
router.get('/:evaluationId/findings', SecurityController.getSecurityFindings);
router.get('/:evaluationId/report', SecurityController.getSecurityReport);

// Agent-specific security posture
router.get('/agent/:agentId/security', SecurityController.getAgentSecurity);
router.get('/agent/:agentId/history', SecurityController.getAgentSecurityHistory);

export default router;
