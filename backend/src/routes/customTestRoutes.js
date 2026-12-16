import express from 'express';
import { CustomTestController } from '../controllers/customTestController.js';

const router = express.Router();

router.get('/', CustomTestController.list);
router.post('/', CustomTestController.create);
router.post('/validate', CustomTestController.validate);
router.post('/convert-nl', CustomTestController.convertNaturalLanguage);
router.post('/import', CustomTestController.importTests);
router.get('/export', CustomTestController.exportTests);
router.post('/run', CustomTestController.runTests);
router.post('/:customTestId/run', CustomTestController.runTests);
router.post('/:customTestId/duplicate', CustomTestController.duplicate);
router.put('/:customTestId', CustomTestController.update);
router.delete('/:customTestId', CustomTestController.remove);

export default router;
