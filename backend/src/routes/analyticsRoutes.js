import express from 'express';
import { AnalyticsController } from '../controllers/analyticsController.js';

const router = express.Router();

router.get('/failures', AnalyticsController.getFailures);
router.get('/reliability', AnalyticsController.getReliability);
router.get('/dashboard', AnalyticsController.getDashboard);

export default router;
