import express from 'express';
import { TestRunController } from '../controllers/testRunController.js';

const router = express.Router();

router.get('/health', TestRunController.getSandboxHealth);
router.post('/', TestRunController.createTestRun);
router.get('/', TestRunController.listTestRuns);
router.get('/regression/compare', TestRunController.compareTestRuns);
router.post('/evaluate-trace', TestRunController.evaluateTrace);
router.get('/:id/events', TestRunController.streamTestRunEvents);
router.get('/:id', TestRunController.getTestRun);
router.post('/:id/stop', TestRunController.stopTestRun);

export default router;
