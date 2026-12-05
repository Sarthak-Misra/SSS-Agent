import express from 'express';
import { certificationController } from '../controllers/certificationController.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/suites', authMiddleware, certificationController.discoverBenchmarkSuites);
router.post('/contributions', authMiddleware, certificationController.submitContribution);
router.post('/contributions/:contributionId/review', authMiddleware, certificationController.reviewContribution);
router.post('/suites/:suiteId/analyze-quality', authMiddleware, certificationController.analyzeSuiteQuality);

export default router;
