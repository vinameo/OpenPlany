export const MY_AI_AGENTS_WRITE_LIMITER = Symbol('MY_AI_AGENTS_WRITE_LIMITER');

export const MY_AI_AGENTS_WRITE_LIMIT = {
  limit: 30,
  windowMs: 60_000,
} as const;
