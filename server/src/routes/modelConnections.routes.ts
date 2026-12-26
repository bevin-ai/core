import { Router, Response } from 'express';
import { authenticate, AuthenticatedRequest } from '../middleware/auth.middleware';
import { prisma } from '../config/db';
import { getModelProvider, MODEL_PROVIDERS } from '../config/modelProviders';
import { decrypt, encrypt } from '../utils/crypto';

const router = Router();
router.use(authenticate);
const PI_AGENT_URL = process.env.PI_AGENT_URL || 'http://3.25.62.150:8000';
const API_TOKEN = process.env.BEVIN_API_KEY;

interface ProviderConfig {
  apiKey: string;
  endpoint?: string;
  region?: string;
}

function safeConnection(connection: {
  id: string;
  provider: string;
  defaultModel: string;
  monthlyBudgetUsd: number;
  monthUsageUsd: number;
  monthlyTokenLimit: number;
  monthUsageTokens: number;
  usageMonth: string | null;
  updatedAt: Date;
}) {
  return {
    id: connection.id,
    provider: connection.provider,
    defaultModel: connection.defaultModel,
    monthlyBudgetUsd: connection.monthlyBudgetUsd,
    monthUsageUsd: connection.usageMonth === currentMonth() ? connection.monthUsageUsd : 0,
    monthlyTokenLimit: connection.monthlyTokenLimit,
    monthUsageTokens: connection.usageMonth === currentMonth() ? connection.monthUsageTokens : 0,
    updatedAt: connection.updatedAt,
  };
}

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

async function checkCredential(
  provider: string,
  config: ProviderConfig,
): Promise<{ ok: boolean; message: string }> {
  const headers: Record<string, string> = {};
  let url: string;
  switch (provider) {
    case 'openai':
      url = 'https://api.openai.com/v1/models';
      headers.Authorization = `Bearer ${config.apiKey}`;
      break;
    case 'anthropic':
      url = 'https://api.anthropic.com/v1/models?limit=1';
      headers['x-api-key'] = config.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      break;
    case 'google':
      url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
      headers['x-goog-api-key'] = config.apiKey;
      break;
    case 'openrouter':
      url = 'https://openrouter.ai/api/v1/models';
      headers.Authorization = `Bearer ${config.apiKey}`;
      break;
    case 'azure': {
      if (!config.endpoint) return { ok: false, message: 'Enter the Azure endpoint.' };
      const endpoint = new URL(config.endpoint);
      if (endpoint.protocol !== 'https:') return { ok: false, message: 'Azure endpoint must use HTTPS.' };
      url = `${endpoint.origin}/openai/models?api-version=2024-10-21`;
      headers['api-key'] = config.apiKey;
      break;
    }
    case 'amazon-bedrock':
    case 'github-copilot':
      return { ok: true, message: 'Credential saved. Provider validation is performed on the first request.' };
    default:
      return { ok: false, message: 'Unsupported provider.' };
  }

  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return { ok: false, message: `Provider rejected the credential (HTTP ${response.status}).` };
    return { ok: true, message: 'Connection verified.' };
  } catch {
    return { ok: false, message: 'Could not reach the provider. Check the endpoint and try again.' };
  }
}

function parseConfig(provider: string, body: Record<string, unknown>): ProviderConfig | null {
  const apiKey = body.apiKey;
  if (typeof apiKey !== 'string' || apiKey.trim().length < 8 || apiKey.length > 4096) return null;
  const config: ProviderConfig = { apiKey: apiKey.trim() };
  if (provider === 'azure') {
    if (typeof body.endpoint !== 'string') return null;
    try {
      const endpoint = new URL(body.endpoint);
      if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.openai.azure.com') && !endpoint.hostname.endsWith('.services.ai.azure.com') && !endpoint.hostname.endsWith('.cognitiveservices.azure.com')) return null;
      config.endpoint = endpoint.origin;
    } catch {
      return null;
    }
  }
  if (provider === 'amazon-bedrock') {
    const region = typeof body.region === 'string' ? body.region.trim() : '';
    if (!/^[a-z]{2}-[a-z]+-\d$/.test(region)) return null;
    config.region = region;
  }
  return config;
}

router.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const connections = await prisma.modelProviderConnection.findMany({
      where: { userId: req.user!.userId },
      orderBy: { updatedAt: 'desc' },
    });
    res.json({
      providers: MODEL_PROVIDERS,
      connections: connections.map(safeConnection),
    });
  } catch (error) {
    console.error('Failed to load model connections:', error);
    res.status(500).json({ error: 'Could not load model connections.' });
  }
});

router.get('/catalog', async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const headers: Record<string, string> = {};
    if (API_TOKEN) headers.Authorization = `Bearer ${API_TOKEN}`;
    const response = await fetch(`${PI_AGENT_URL}/models`, {
      headers,
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      res.status(502).json({ error: 'Pi could not provide its model catalog.' });
      return;
    }
    const catalog = await response.json() as {
      providers?: {
        id: string;
        name: string;
        models: { id: string; name: string; api: string }[];
      }[];
    };
    if (!Array.isArray(catalog.providers)) {
      res.status(502).json({ error: 'Pi returned an invalid model catalog.' });
      return;
    }
    res.json({
      providers: catalog.providers
        .filter((provider) => getModelProvider(provider.id) !== undefined)
        .map((provider) => ({
          id: provider.id,
          name: provider.name,
          models: provider.models,
        })),
    });
  } catch (error) {
    console.error('Failed to retrieve Pi model catalog:', error);
    res.status(502).json({ error: 'Could not reach Pi to load its model catalog.' });
  }
});

router.post('/test', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const providerId = req.body?.provider;
  const provider = typeof providerId === 'string' ? getModelProvider(providerId) : undefined;
  if (!provider) {
    res.status(400).json({ error: 'Select a supported provider.' });
    return;
  }
  const config = parseConfig(provider.id, req.body ?? {});
  if (!config) {
    res.status(400).json({ error: 'Check the credential and required provider settings.' });
    return;
  }
  const result = await checkCredential(provider.id, config);
  res.status(result.ok ? 200 : 422).json(result);
});

router.post('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const providerId = req.body?.provider;
  const provider = typeof providerId === 'string' ? getModelProvider(providerId) : undefined;
  if (!provider) {
    res.status(400).json({ error: 'Select a supported provider.' });
    return;
  }
  const config = parseConfig(provider.id, req.body ?? {});
  const model = req.body?.model;
  const budget = req.body?.monthlyBudgetUsd;
  const tokenLimit = req.body?.monthlyTokenLimit;
  if (
    !config ||
    typeof model !== 'string' ||
    model.length < 2 ||
    model.length > 160 ||
    /[\s\0-\x1f]/.test(model)
  ) {
    res.status(400).json({ error: 'Check the credential, model, and provider settings.' });
    return;
  }
  if (budget !== undefined && (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0)) {
    res.status(400).json({ error: 'Monthly spend limit must be a non-negative number.' });
    return;
  }
  if (tokenLimit !== undefined && (typeof tokenLimit !== 'number' || !Number.isSafeInteger(tokenLimit) || tokenLimit < 0)) {
    res.status(400).json({ error: 'Monthly token limit must be a non-negative whole number.' });
    return;
  }
  if (provider.id === 'azure' && !/^[a-zA-Z0-9._-]+$/.test(model)) {
    res.status(400).json({ error: 'Enter a valid Azure deployment name.' });
    return;
  }
  const monthlyBudgetUsd = Math.min(typeof budget === 'number' ? budget : 0, 100_000);
  const monthlyTokenLimit = Math.min(typeof tokenLimit === 'number' ? tokenLimit : 0, 2_000_000_000);

  try {
    const connection = await prisma.modelProviderConnection.upsert({
      where: { userId_provider: { userId: req.user!.userId, provider: provider.id } },
      create: {
        userId: req.user!.userId,
        provider: provider.id,
        encryptedConfig: encrypt(JSON.stringify(config)),
        defaultModel: model,
        monthlyBudgetUsd,
        monthlyTokenLimit,
      },
      update: {
        encryptedConfig: encrypt(JSON.stringify(config)),
        defaultModel: model,
        monthlyBudgetUsd,
        monthlyTokenLimit,
      },
    });
    res.status(201).json({ connection: safeConnection(connection) });
  } catch (error) {
    console.error('Failed to save model connection:', error);
    res.status(500).json({ error: 'Could not save model connection.' });
  }
});

router.delete('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await prisma.modelProviderConnection.deleteMany({
      where: { id: String(req.params.id), userId: req.user!.userId },
    });
    if (!result.count) {
      res.status(404).json({ error: 'Model connection not found.' });
      return;
    }
    res.status(204).end();
  } catch (error) {
    console.error('Failed to remove model connection:', error);
    res.status(500).json({ error: 'Could not remove model connection.' });
  }
});

export async function getConnectionCredentials(connectionId: string, userId: string) {
  const connection = await prisma.modelProviderConnection.findFirst({
    where: { id: connectionId, userId },
  });
  if (!connection) return null;
  return {
    provider: connection.provider,
    defaultModel: connection.defaultModel,
    monthlyBudgetUsd: connection.monthlyBudgetUsd,
    monthUsageUsd: connection.usageMonth === currentMonth() ? connection.monthUsageUsd : 0,
    monthlyTokenLimit: connection.monthlyTokenLimit,
    monthUsageTokens: connection.usageMonth === currentMonth() ? connection.monthUsageTokens : 0,
    usageMonth: connection.usageMonth,
    config: JSON.parse(decrypt(connection.encryptedConfig)) as ProviderConfig,
  };
}

export async function addConnectionUsage(connectionId: string, userId: string, usd: number, tokens: number) {
  const safeUsd = Number.isFinite(usd) && usd > 0 ? usd : 0;
  const safeTokens = Number.isSafeInteger(tokens) && tokens > 0 ? tokens : 0;
  if (!safeUsd && !safeTokens) return;
  const connection = await prisma.modelProviderConnection.findFirst({
    where: { id: connectionId, userId },
    select: { monthUsageUsd: true, monthUsageTokens: true, usageMonth: true },
  });
  if (!connection) return;
  const month = currentMonth();
  await prisma.modelProviderConnection.updateMany({
    where: { id: connectionId, userId },
    data: {
      monthUsageUsd: (connection.usageMonth === month ? connection.monthUsageUsd : 0) + safeUsd,
      monthUsageTokens: (connection.usageMonth === month ? connection.monthUsageTokens : 0) + safeTokens,
      usageMonth: month,
    },
  });
}

export default router;
