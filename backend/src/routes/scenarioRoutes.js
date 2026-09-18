import express from 'express';
import { ScenarioController } from '../controllers/scenarioController.js';

const router = express.Router();

// POST /api/scenarios/generate
router.post('/generate', ScenarioController.generateScenarios);

// GET /api/scenarios
router.get('/', ScenarioController.getScenarios);

// POST /api/scenarios/archive-repo
router.post('/archive-repo', ScenarioController.archiveRepoScenarios);

// GET /api/scenarios/history
router.get('/history', ScenarioController.getScenarioHistory);

// POST /api/scenarios/restore
router.post('/restore', ScenarioController.restoreScenarioHistory);

export default router;
