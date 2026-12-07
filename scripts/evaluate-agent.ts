import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  runTrial,
  runnableScenarios,
  type ScenarioId,
  type TrialResult,
} from '../evals/harness.js';
import {
  createLlmDriver,
  type LlmPricing,
  type LlmProvider,
  type LlmUsageSummary,
} from '../evals/llm-driver.js';

const API_KEY_ENV: Record<LlmProvider, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

const ALL_SCENARIOS = Object.keys(runnableScenarios) as ScenarioId[];

function usageText(): string {
  return [
    'Usage: node --import tsx scripts/evaluate-agent.ts --provider <openai|anthropic|gemini> --model <model-id> [options]',
    '',
    'Required:',
    '  --provider <name>        LLM provider: openai, anthropic, or gemini',
    '  --model <model-id>       Provider model identifier',
    '',
    'Options:',
    '  --scenarios <list|all>   Comma-separated scenario IDs or "all" (default: all)',
    `                           Available: ${ALL_SCENARIOS.join(', ')}`,
    '  --attempts <N>           Attempts per scenario (default: 1)',
    '  --timeout-ms <ms>        Per-trial deadline in ms (default: 60000)',
    '  --max-tool-calls <N>     Per-trial MCP tool call limit (default: 40)',
    '  --max-tokens <N>         Optional per-trial total token ceiling',
    '  --max-turns <N>          Per-trial LLM turn ceiling (default: 25)',
    '  --base-url <url>         Optional provider API base URL override',
    '  --input-cost <usd>       Optional input token price (USD per million tokens)',
    '  --output-cost <usd>      Optional output token price (USD per million tokens)',
    '  --out <path>             Report path (default: dist/evals/agent-<provider>-<model>.json)',
    '  -h, --help               Show this help message',
    '',
    'Environment variables (read strictly from env, never persisted):',
    '  OPENAI_API_KEY | ANTHROPIC_API_KEY | GEMINI_API_KEY',
  ].join('\n');
}

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function parsePositiveInt(flagName: string, raw: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    fail(`${flagName} must be a positive integer`);
  }
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    fail(`${flagName} must be a positive integer`);
  }
  return parsed;
}

function parseNonNegativeNumber(flagName: string, raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    fail(`${flagName} must be a non-negative number`);
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    fail(`${flagName} must be a non-negative number`);
  }
  return parsed;
}

function parseBaseUrl(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    fail('--base-url must be a valid HTTP(S) URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    fail('--base-url must be a valid HTTP(S) URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('--base-url must use http: or https: protocol');
  }
  return trimmed;
}

function parseProvider(raw: string | undefined): LlmProvider {
  if (raw === 'openai' || raw === 'anthropic' || raw === 'gemini') {
    return raw;
  }
  fail('--provider is required and must be one of: openai, anthropic, gemini');
}

function parseScenarios(raw: string): ScenarioId[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    fail('--scenarios must specify "all" or at least one scenario ID');
  }
  if (trimmed === 'all') {
    return [...ALL_SCENARIOS];
  }
  const valid = new Set<string>(ALL_SCENARIOS);
  const requested = trimmed
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (requested.length === 0) {
    fail('--scenarios must specify "all" or at least one scenario ID');
  }
  const unknown = requested.filter(s => !valid.has(s));
  if (unknown.length > 0) {
    fail(
      `Unknown scenario(s): ${unknown.join(', ')}. Valid scenarios: ${ALL_SCENARIOS.join(', ')}`,
    );
  }
  return [...new Set(requested)] as ScenarioId[];
}

function sanitizeFileSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
}

interface AgentTrialRecord extends TrialResult {
  attempt: number;
  usage: LlmUsageSummary;
  last_error: string | null;
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        provider: { type: 'string' },
        model: { type: 'string' },
        scenarios: { type: 'string', default: 'all' },
        attempts: { type: 'string', default: '1' },
        'timeout-ms': { type: 'string', default: '60000' },
        'max-tool-calls': { type: 'string', default: '40' },
        'max-tokens': { type: 'string' },
        'max-turns': { type: 'string', default: '25' },
        'base-url': { type: 'string' },
        'input-cost': { type: 'string' },
        'output-cost': { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
      allowPositionals: false,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Invalid CLI arguments');
  }

  const values = parsed.values;
  if (values.help) {
    console.log(usageText());
    return;
  }

  const provider = parseProvider(values.provider);
  const model = values.model?.trim();
  if (!model) {
    fail('--model is required');
  }

  const scenarios = parseScenarios(values.scenarios ?? 'all');
  const attempts = parsePositiveInt('--attempts', values.attempts ?? '1');
  const timeoutMs = parsePositiveInt('--timeout-ms', values['timeout-ms'] ?? '60000');
  const maxToolCalls = parsePositiveInt('--max-tool-calls', values['max-tool-calls'] ?? '40');
  const maxTurns = parsePositiveInt('--max-turns', values['max-turns'] ?? '25');
  const maxTotalTokens =
    values['max-tokens'] !== undefined
      ? parsePositiveInt('--max-tokens', values['max-tokens'])
      : undefined;
  const baseUrl = parseBaseUrl(values['base-url']);
  let pricing: LlmPricing | undefined;
  if (values['input-cost'] !== undefined || values['output-cost'] !== undefined) {
    if (values['input-cost'] === undefined || values['output-cost'] === undefined) {
      fail('Both --input-cost and --output-cost must be provided together');
    }
    pricing = {
      input_per_million_usd: parseNonNegativeNumber('--input-cost', values['input-cost']),
      output_per_million_usd: parseNonNegativeNumber('--output-cost', values['output-cost']),
    };
  }

  const envVar = API_KEY_ENV[provider];
  const apiKey = process.env[envVar]?.trim();
  if (!apiKey) {
    fail(`Missing required environment variable ${envVar} for provider "${provider}".`);
  }

  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const defaultOutPath = path.join(
    repoRoot,
    'dist',
    'evals',
    `agent-${provider}-${sanitizeFileSegment(model)}.json`,
  );
  const outPath = values.out ? path.resolve(values.out) : defaultOutPath;

  const harnessSha256 = createHash('sha256')
    .update(await readFile(new URL('../evals/harness.ts', import.meta.url)))
    .digest('hex');
  const driverSha256 = createHash('sha256')
    .update(await readFile(new URL('../evals/llm-driver.ts', import.meta.url)))
    .digest('hex');

  const trials: AgentTrialRecord[] = [];
  const identity = { kind: 'agent' as const, name: `${provider}:${model}` };

  for (const scenarioId of scenarios) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const { driver, getUsage } = createLlmDriver({
        provider,
        model,
        apiKey,
        baseUrl,
        maxTurns,
        maxTotalTokens,
        pricing,
      });

      const result = await runTrial(scenarioId, driver, identity, {
        timeout_ms: timeoutMs,
        max_tool_calls: maxToolCalls,
      });
      const usage = getUsage();
      trials.push({ ...result, attempt, usage, last_error: usage.last_error });

      const passedChecks = result.checks.filter(c => c.passed).length;
      const stopTag =
        result.termination === 'driver_error' && usage.stop_reason
          ? `${result.termination}:${usage.stop_reason}`
          : result.termination;
      const errorTag = usage.last_error ? ` | error=${usage.last_error}` : '';
      console.log(
        `${result.passed ? 'PASS' : 'FAIL'} ${scenarioId} [${attempt}/${attempts}]: ` +
          `${passedChecks}/${result.checks.length} checks | ${stopTag} | ` +
          `turns=${usage.turns} tokens=${usage.total_tokens} (in=${usage.input_tokens} out=${usage.output_tokens}) | ` +
          `${Math.round(result.duration_ms)}ms${errorTag}`,
      );
    }
  }

  const byScenario: Record<
    string,
    { attempts: number; passed: number; failed: number; pass_rate: number }
  > = {};
  const byTermination: Record<string, number> = {};
  const byFailedCheck: Record<string, number> = {};
  let totalTurns = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let passedTrials = 0;

  for (const scenarioId of scenarios) {
    byScenario[scenarioId] = { attempts: 0, passed: 0, failed: 0, pass_rate: 0 };
  }

  for (const trial of trials) {
    const bucket = byScenario[trial.scenario];
    bucket.attempts += 1;
    if (trial.passed) {
      bucket.passed += 1;
      passedTrials += 1;
    } else {
      bucket.failed += 1;
      const category =
        trial.termination === 'driver_error' && trial.usage.stop_reason
          ? `${trial.termination}:${trial.usage.stop_reason}`
          : trial.termination;
      byTermination[category] = (byTermination[category] ?? 0) + 1;
      for (const check of trial.checks) {
        if (!check.passed) {
          byFailedCheck[check.name] = (byFailedCheck[check.name] ?? 0) + 1;
        }
      }
    }
    totalTurns += trial.usage.turns;
    totalInputTokens += trial.usage.input_tokens;
    totalOutputTokens += trial.usage.output_tokens;
    totalTokens += trial.usage.total_tokens;
    if (pricing && trial.usage.cost_usd !== null) {
      totalCostUsd += trial.usage.cost_usd;
    }
  }

  const summaryCostUsd = pricing ? Number(totalCostUsd.toFixed(8)) : null;

  for (const bucket of Object.values(byScenario)) {
    bucket.pass_rate =
      bucket.attempts > 0 ? Number((bucket.passed / bucket.attempts).toFixed(4)) : 0;
  }

  const report = {
    generated_at: new Date().toISOString(),
    kind: 'real-agent evaluation',
    harness_sha256: harnessSha256,
    driver_sha256: driverSha256,
    runtime: process.version,
    profile: 'editorial',
    provider,
    model,
    scenarios,
    attempts_per_scenario: attempts,
    limits: {
      timeout_ms: timeoutMs,
      max_tool_calls: maxToolCalls,
      max_turns: maxTurns,
      max_total_tokens: maxTotalTokens ?? null,
    },
    summary: {
      total_trials: trials.length,
      passed_trials: passedTrials,
      failed_trials: trials.length - passedTrials,
      pass_rate: trials.length > 0 ? Number((passedTrials / trials.length).toFixed(4)) : 0,
      by_scenario: byScenario,
      failure_categories: {
        by_termination: byTermination,
        by_failed_check: byFailedCheck,
      },
      token_usage: {
        total_turns: totalTurns,
        input_tokens: totalInputTokens,
        output_tokens: totalOutputTokens,
        total_tokens: totalTokens,
        cost_usd: summaryCostUsd,
      },
    },
    trials,
  };

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(report, null, 2) + '\n');

  console.log(
    `Saved ${path.relative(process.cwd(), outPath) || outPath} ` +
      `(${passedTrials}/${trials.length} passed, total_tokens=${totalTokens}, cost_usd=${summaryCostUsd ?? 'null'}).`,
  );

  if (passedTrials < trials.length) {
    process.exitCode = 1;
  }
}

await main();
