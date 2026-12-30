import type Anthropic from '@anthropic-ai/sdk';

export interface TokenPrices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Rates are dollars per million tokens; local inference has no API charge. */
export function cost(usage: Anthropic.Usage, prices: TokenPrices = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }) {
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  if ([input, output, cacheRead, cacheWrite].some(value => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error('Invalid model token usage');
  }
  if (Object.values(prices).some(value => !Number.isFinite(value) || value < 0)) throw new Error('Invalid token prices');
  const prompt = input + cacheRead + cacheWrite;
  const dollars = (input * prices.input + output * prices.output + cacheRead * prices.cacheRead + cacheWrite * prices.cacheWrite) / 1e6;
  return { prompt, output, cached: cacheRead, tokens: prompt + output, dollars };
}
