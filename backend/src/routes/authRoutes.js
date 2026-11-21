import express from 'express';
import { AuthController } from '../controllers/authController.js';
import { GitHubController } from '../controllers/githubController.js';

const router = express.Router();

router.post('/register', AuthController.register);
router.post('/login', AuthController.login);
router.post('/google', AuthController.googleLogin);
router.get('/github-url', GitHubController.getOAuthUrl);
router.post('/github', AuthController.githubLogin);

export default router;
