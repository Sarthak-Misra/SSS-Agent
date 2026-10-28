import express from 'express';
import { GitHubController } from '../controllers/githubController.js';

const router = express.Router();

router.post('/connect', GitHubController.connect);
router.get('/status', GitHubController.getStatus);
router.get('/oauth-url', GitHubController.getOAuthUrl);
router.post('/oauth-callback', GitHubController.handleOAuthCallback);
router.post('/disconnect', GitHubController.disconnect);
router.get('/repos', GitHubController.listRepos);
router.get('/repos/:owner/:repo/branches', GitHubController.listBranches);
router.get('/repos/:owner/:repo/commits', GitHubController.listCommits);
router.post('/import', GitHubController.importRepo);

export default router;
