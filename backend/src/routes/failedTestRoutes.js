import express from 'express';
import { FailedTestController } from '../controllers/failedTestController.js';

const router = express.Router();

router.get('/', FailedTestController.list);
router.post('/rerun-selected', FailedTestController.rerunSelected);
router.post('/rerun-all', FailedTestController.rerunAll);
router.post('/:failedTestId/rerun', FailedTestController.rerunSingle);
router.delete('/:failedTestId', FailedTestController.remove);

export default router;
