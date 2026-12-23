import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
const csv = z.string().transform((s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
);

// Env is parsed once at startup; a bad value fails fast instead of surfacing mid-request.
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().positive().default(3000),
  PUBLIC_BASE_URL: z.url().default('http://localhost:3000'),

  DATABASE_URL: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),

  ALLOWED_ORIGINS: csv.default(['http://localhost:3000', 'http://localhost:5173']),
  ALLOWED_HOSTS: csv.default(['localhost:3000', '127.0.0.1:3000', 'localhost:5173']),

  // kid:secret pairs; first signs, all verify. Each secret ≥ 32 chars.
  AUTH_JWT_SECRETS: z
    .string()
    .optional()
    .transform((s, ctx) => {
      if (!s) return [];
      const pairs = s.split(',').map((p) => {
        const i = p.indexOf(':');
        return { kid: p.slice(0, i).trim(), secret: p.slice(i + 1).trim() };
      });
      if (pairs.some((p) => !p.kid || p.secret.length < 32)) {
        ctx.addIssue({
          code: 'custom',
          message: 'each entry must be kid:secret with secret ≥ 32 chars',
        });
      }
      return pairs;
    }),
  ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_IDLE_DAYS: z.coerce.number().int().min(1).default(14),
  SESSION_MAX_DAYS: z.coerce.number().int().min(1).default(30),
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).default(10),
  MAX_SESSIONS_PER_USER: z.coerce.number().int().min(1).default(10),
  MCP_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(90),
  EVAL_TOKEN_ENABLED: bool.default(true),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().min(1).default(24),
  WARNING_ACK_TTL_SECONDS: z.coerce.number().int().min(30).default(300),
  ORDER_HARD_MAX_INR: z.coerce.number().int().positive().default(10000),
  ENFORCE_OPEN_HOURS: bool.default(false),
  ROAD_FACTOR: z.coerce.number().positive().default(1.3),
  MAX_DELIVERY_KM: z.coerce.number().positive().default(15),
  // Rate limits are on by default; tests may switch them off where they'd interfere.
  RATE_LIMITS_ENABLED: bool.default(true),

  // Checkout (PLAN.md 9.8)
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().min(5).default(600),
  HIGH_VALUE_THRESHOLD_INR: z.coerce.number().int().positive().default(2000),
  // Order simulator (9.9)
  SIM_SPEED: z.coerce.number().positive().default(10),
  SIM_ACCEPT_SECONDS: z.coerce.number().min(0).default(15),
  SIM_PREPARING_DELAY_SECONDS: z.coerce.number().min(0).default(30),
  SWEEP_ENABLED: bool.default(true),
  SWEEP_MIN_INTERVAL_SECONDS: z.coerce.number().min(1).default(10),
  EVENTS_STREAM_SECONDS: z.coerce.number().int().min(1).max(280).default(240),
  CRON_SECRET: z.string().min(16).optional(),

  // Genie (PLAN.md 12, 20.4). 32-byte key, base64; encrypts pending confirmation tokens.
  APP_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((s) => !s || Buffer.from(s, 'base64').length === 32, 'must be 32 bytes, base64'),
  LLM_PRIMARY: z
    .string()
    .regex(/^(google|groq):.+$/)
    .default('google:gemini-3.5-flash-lite'),
  LLM_FALLBACK: z
    .string()
    .regex(/^(google|groq):.+$/)
    .default('groq:openai/gpt-oss-120b'),
  LLM_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(8),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20000),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.2),
  CHAT_DAILY_QUOTA: z.coerce.number().int().min(1).default(150),
  // Context (PLAN.md 9.11): fixes the weather for demos and evals instead of calling Open-Meteo.
  CONTEXT_PIN: z.enum(['none', 'clear', 'rain', 'hot', 'cold']).optional(),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
