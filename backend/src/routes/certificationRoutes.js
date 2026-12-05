import express from 'express';
import { certificationController } from '../controllers/certificationController.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = express.Router();

// ─── Certification Programs ──────────────────────────────────────────────────
router.get('/programs', authMiddleware, certificationController.listPrograms);
router.post('/programs', authMiddleware, certificationController.createProgram);
router.get('/programs/:programId', authMiddleware, certificationController.getProgram);

// ─── Eligibility & Evaluation ────────────────────────────────────────────────
router.get('/eligibility/:agentId', authMiddleware, certificationController.checkEligibility);
router.post('/evaluate/:agentId', authMiddleware, certificationController.evaluateAgent);

// ─── Registry & Lifecycle ────────────────────────────────────────────────────
router.get('/registry', authMiddleware, certificationController.listCertifications);
router.get('/registry/:certificationId', authMiddleware, certificationController.getCertification);
router.post('/lifecycle/:certificationId/renew', authMiddleware, certificationController.renewCertification);
router.post('/lifecycle/:certificationId/suspend', authMiddleware, certificationController.suspendCertification);
router.post('/lifecycle/:certificationId/reactivate', authMiddleware, certificationController.reactivateCertification);
router.post('/lifecycle/:certificationId/revoke', authMiddleware, certificationController.revokeCertification);

// ─── Public Verification (Publicly accessible, auth optional) ────────────────
router.get('/verify/:verificationId', certificationController.verifyCertificate);

export default router;
