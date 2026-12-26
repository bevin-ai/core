import { Router, Response } from 'express';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { addConnectionUsage, getConnectionCredentials } from '../modelConnections.routes';
import { getModelProvider } from '../../config/modelProviders';

const router = Router();

router.use(authenticate);

const PI_AGENT_URL = process.env.PI_AGENT_URL || 'http://3.25.62.150:8000';
const API_TOKEN = process.env.BEVIN_API_KEY;

const buildQuestion = (
  message: string,
  history: { role: string; text: string }[],
): string => {
  if (!history.length) return message;
  const convo = history
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
    .join('\n');
  return `Conversation so far:\n${convo}\n\nUser: ${message}`;
};

/**
 * POST /api/chat
 * Proxy to the pi-agent `POST /ask` SSE endpoint. The pi-agent is
 * stateless, so prior turns are folded into the question. The client
 * contract stays the same: plain-text chunks, or a JSON { reply } body
 * for the first message of a session.
 */
router.post('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!API_TOKEN) {
    res.status(503).json({ error: 'Chat service is not configured' });
    return;
  }

  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) {
    res.status(400).json({ error: 'message is required' });
    return;
  }
  const first = req.body?.first === true;
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  const connectionId = typeof req.body?.modelConnectionId === 'string' ? req.body.modelConnectionId : '';
  const model = typeof req.body?.model === 'string' ? req.body.model : '';
  const repoFullName = typeof req.body?.repoFullName === 'string' ? req.body.repoFullName.trim() : '';
  if (repoFullName && !/^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(repoFullName)) {
    res.status(400).json({ error: 'Select a valid connected GitHub repository.' });
    return;
  }
  if (!connectionId || !model) {
    res.status(400).json({ error: 'Select a connected model before sending a message.' });
    return;
  }

  try {
    const connection = await getConnectionCredentials(connectionId, req.user!.userId);
    if (!connection) {
      res.status(404).json({ error: 'Model connection not found. Connect a provider in Settings.' });
      return;
    }
    const provider = getModelProvider(connection.provider);
    if (!provider || (provider.id === 'azure' && !/^[a-zA-Z0-9._-]+$/.test(model))) {
      res.status(400).json({ error: 'That model is not available for this provider.' });
      return;
    }
    if (
      (connection.monthlyBudgetUsd > 0 && connection.monthUsageUsd >= connection.monthlyBudgetUsd) ||
      (connection.monthlyTokenLimit > 0 && connection.monthUsageTokens >= connection.monthlyTokenLimit)
    ) {
      res.status(429).json({ error: 'Monthly provider usage limit reached. Update your limits in Settings.' });
      return;
    }

    const upstream = await fetch(`${PI_AGENT_URL}/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_TOKEN}`,
      },
      signal: AbortSignal.timeout(300_000),
      body: JSON.stringify({
        user_id: req.user?.userId ?? 'anonymous',
        question: buildQuestion(message, history),
        model_connection_id: connectionId,
        model,
        ...(repoFullName ? { repo_full_name: repoFullName } : {}),
      }),
    });

    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => '');
      console.error('❌ pi-agent error:', upstream.status, detail);
      res.status(502).json({ error: detail || 'Chat service unavailable' });
      return;
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let full = '';
    let written = 0;
    let streamError: string | null = null;
    let usageUsd = 0;
    let usageTokens = 0;

    const startStream = () => {
      res.status(200);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    };

    const handleEvent = (data: string): boolean => {
      let ev: { type?: string; delta?: string; text?: string; message?: string; usage?: { usd?: number; tokens?: number } };
      try {
        ev = JSON.parse(data);
      } catch {
        return false;
      }
      if (ev.type === 'text') {
        const delta = ev.delta ?? '';
        full += delta;
        if (!first && delta) {
          if (written === 0) startStream();
          res.write(delta);
          written += delta.length;
        }
      } else if (ev.type === 'done' && typeof ev.text === 'string') {
        full = ev.text;
        usageUsd = typeof ev.usage?.usd === 'number' ? ev.usage.usd : 0;
        usageTokens = typeof ev.usage?.tokens === 'number' ? ev.usage.tokens : 0;
        if (!first && full.length > written) {
          if (written === 0) startStream();
          res.write(full.slice(written));
          written = full.length;
        }
      } else if (ev.type === 'error') {
        streamError = ev.message || 'Chat service error';
        return true;
      }
      return false;
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        if (handleEvent(line.slice(6))) break;
      }
      if (streamError) break;
    }

    if (streamError) {
      console.error('❌ pi-agent stream error:', streamError);
      if (!res.headersSent) {
        res.status(502).json({ error: streamError });
        return;
      }
      res.write(`\nAgent error: ${streamError}`);
      res.end();
      return;
    }

    await addConnectionUsage(connectionId, req.user!.userId, usageUsd, usageTokens);

    if (first) {
      res.json({ reply: full });
      return;
    }
    if (written === 0) startStream();
    res.end();
  } catch (error) {
    console.error('❌ Chat proxy error:', error);
    if (res.headersSent) {
      res.end();
    } else {
      res.status(502).json({ error: 'Chat service unavailable' });
    }
  }
});

export default router;
