import express from 'express';
import { CruxController } from '../controllers/cruxController.js';

const router = express.Router();

router.post('/analyze', CruxController.analyzeRepo);
router.get('/:agentId', CruxController.getCrux);
router.post('/:agentId/regenerate', CruxController.regenerateCrux);

export default router;
