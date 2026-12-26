export interface ModelProvider {
  id: string;
  name: string;
  authLabel: string;
  description: string;
  fields: ('endpoint' | 'region')[];
}

export const MODEL_PROVIDERS: ModelProvider[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    authLabel: 'API key',
    description: 'Use your OpenAI API billing and models.',
    fields: [],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    authLabel: 'API key',
    description: 'Connect Claude with your Anthropic API key.',
    fields: [],
  },
  {
    id: 'google',
    name: 'Google Gemini',
    authLabel: 'API key',
    description: 'Use models through the Gemini API.',
    fields: [],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    authLabel: 'API key',
    description: 'One key for models from many providers.',
    fields: [],
  },
  {
    id: 'azure',
    name: 'Azure OpenAI',
    authLabel: 'API key',
    description: 'Connect an Azure OpenAI deployment.',
    fields: ['endpoint'],
  },
  {
    id: 'amazon-bedrock',
    name: 'Amazon Bedrock',
    authLabel: 'Bedrock bearer token',
    description: 'Use a Bedrock API key in your AWS region.',
    fields: ['region'],
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    authLabel: 'Copilot token',
    description: 'Use a GitHub Copilot access token from your subscription.',
    fields: [],
  },
];

export function getModelProvider(provider: string): ModelProvider | undefined {
  return MODEL_PROVIDERS.find((item) => item.id === provider);
}
