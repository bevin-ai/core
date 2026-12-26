import { timingSafeEqual } from 'node:crypto';
import { Router, Request, Response } from 'express';
import { prisma } from '../../config/db';
import { decrypt } from '../../utils/crypto';
import { getRepository, installationToken, listInstalledRepoIds } from '../../utils/github';
import { getConnectionCredentials } from '../modelConnections.routes';

const router = Router();

function hasAgentAuthorization(req: Request, res: Response): boolean {
  const expected = process.env.BEVIN_API_KEY;
  if (!expected) {
    res.status(503).json({ error: 'Agent authorization is not configured' });
    return false;
  }

  const authorization = req.header('authorization');
  if (!authorization?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  const supplied = Buffer.from(authorization.slice('Bearer '.length));
  const configured = Buffer.from(expected);
  if (supplied.length !== configured.length || !timingSafeEqual(supplied, configured)) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

router.post('/github/clone-token', async (req: Request, res: Response): Promise<void> => {
  if (!hasAgentAuthorization(req, res)) return;

  const userId = req.body?.user_id;
  const repoFullName = req.body?.repo_full_name;
  if (
    typeof userId !== 'string' ||
    typeof repoFullName !== 'string' ||
    !/^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(repoFullName)
  ) {
    res.status(400).json({ error: 'A valid user_id and repo_full_name are required' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const userToken = user.githubAccessToken ? decrypt(user.githubAccessToken) : undefined;
    const repo = await getRepository(repoFullName, userToken);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found or inaccessible' });
      return;
    }

    if (!repo.private) {
      res.status(200).json({ token: null, public: true });
      return;
    }

    if (!userToken) {
      res.status(403).json({ error: 'GitHub authorization is required for private repositories' });
      return;
    }

    const installedRepoIds = await listInstalledRepoIds();
    if (!installedRepoIds.has(repo.id)) {
      res.status(403).json({ error: 'GitHub App is not installed for this repository' });
      return;
    }

    const token = await installationToken(repo.full_name);
    res.status(200).json({ token, public: false });
  } catch (error) {
    console.error('Failed to authorize repository clone:', error);
    res.status(502).json({ error: 'Could not authorize repository clone' });
  }
});

router.post('/model-credentials', async (req: Request, res: Response): Promise<void> => {
  if (!hasAgentAuthorization(req, res)) return;
  const userId = req.body?.user_id;
  const connectionId = req.body?.connection_id;
  if (typeof userId !== 'string' || typeof connectionId !== 'string') {
    res.status(400).json({ error: 'user_id and connection_id are required' });
    return;
  }
  try {
    const connection = await getConnectionCredentials(connectionId, userId);
    if (!connection) {
      res.status(404).json({ error: 'Model connection not found.' });
      return;
    }
    if (
      (connection.monthlyBudgetUsd > 0 && connection.monthUsageUsd >= connection.monthlyBudgetUsd) ||
      (connection.monthlyTokenLimit > 0 && connection.monthUsageTokens >= connection.monthlyTokenLimit)
    ) {
      res.status(429).json({ error: 'Monthly provider usage limit reached.' });
      return;
    }
    res.json({
      provider: connection.provider,
      default_model: connection.defaultModel,
      config: connection.config,
    });
  } catch (error) {
    console.error('Failed to retrieve model credentials:', error);
    res.status(500).json({ error: 'Could not load model credentials.' });
  }
});

export default router;
