let disabledForProcess = false;

function parseBoolean(value, name, defaultValue = false) {
  if (value === undefined || value === '') return defaultValue;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be "true" or "false".`);
}

function parseMaxCandidates(value) {
  if (value === undefined || value === '') return 5;
  const maximum = Number(value);
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > 100) {
    throw new Error('AI_MATCHING_MAX_CANDIDATES must be an integer from 1 to 100.');
  }
  return maximum;
}

function parseTimeout(value) {
  if (value === undefined || value === '') return 12000;
  const timeout = Number(value);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 120000) {
    throw new Error('AI_MATCHING_TIMEOUT_MS must be an integer from 1000 to 120000.');
  }
  return timeout;
}

export function getAIMatchingConfig() {
  return {
    enabled: !disabledForProcess &&
      parseBoolean(process.env.AI_MATCHING_ENABLED, 'AI_MATCHING_ENABLED'),
    provider: process.env.AI_PROVIDER || 'openai',
    model: process.env.AI_MATCHING_MODEL || 'gpt-4o-mini',
    apiKey: process.env.OPENAI_API_KEY || '',
    timeoutMs: parseTimeout(process.env.AI_MATCHING_TIMEOUT_MS),
    maxCandidates: parseMaxCandidates(process.env.AI_MATCHING_MAX_CANDIDATES),
  };
}

export function validateAIMatchingConfiguration({ logger = console } = {}) {
  const config = getAIMatchingConfig();
  if (!config.enabled) return config;

  if (!config.apiKey.trim()) {
    disabledForProcess = true;
    logger.warn('AI_MATCHING_ENABLED is true but OPENAI_API_KEY is missing; AI analysis is disabled for this process.');
    return { ...config, enabled: false };
  }
  if (config.provider !== 'openai') {
    throw new Error('AI_PROVIDER must be "openai" when AI matching is enabled.');
  }
  if (!config.model.trim()) {
    throw new Error('AI_MATCHING_MODEL must not be empty.');
  }
  return config;
}
