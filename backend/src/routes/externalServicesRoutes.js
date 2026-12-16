import express from 'express';
import { ExternalServicesController } from '../controllers/externalServicesController.js';

const router = express.Router();

router.get('/', ExternalServicesController.list);
router.post('/verify', ExternalServicesController.verifyOne);
router.post('/verify-all', ExternalServicesController.verifyAll);

export default router;
