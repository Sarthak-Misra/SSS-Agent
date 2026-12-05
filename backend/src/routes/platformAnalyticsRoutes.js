import express from 'express';
import { certificationController } from '../controllers/certificationController.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/overview', authMiddleware, certificationController.getPlatformOverview);
router.get('/ecosystem', authMiddleware, certificationController.getEcosystemAnalytics);
router.get('/agents/:agentId', authMiddleware, certificationController.getAgentProfile);

export default router;
