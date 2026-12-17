import path from 'node:path';

/** Settings for the OpenUI "Ask" route. Without a key and a model it runs in replay mode. */
export interface AskConfig {
  apiKey: string | null;
  model: string | null;
  baseUrl: string;
  timeoutMs: number;
  /** Questions per caller per take per minute. */
  perMinute: number;
  /** Live model calls per minute across the whole server; past it, answers fall back to replay. */
  livePerMinute: number;
  /** Live model calls per minute for anonymous readers of public demo takes, kept apart from the crew budget. */
  livePublicPerMinute: number;
  /** Pause between streamed replay lines, so a screen visibly streams in. */
  delayMs: number;
  /** "replay" forces replay mode even when a key is set. */
  forceReplay: boolean;
}

export const DEFAULT_ASK: AskConfig = {
  apiKey: null,
  model: null,
  baseUrl: 'https://api.thesys.dev/v1',
  timeoutMs: 20_000,
  perMinute: 20,
  livePerMinute: 60,
  livePublicPerMinute: 10,
  delayMs: 60,
  forceReplay: false,
};

export interface AppConfig {
  port: number;
  /** SQLite file path, or ":memory:". */
  dbPath: string;
  staticDir: string;
  ask?: Partial<AskConfig>;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: Number(env.PORT ?? 8080),
    dbPath: env.SG_DB ?? path.join(process.cwd(), 'data', 'standby-ghost.db'),
    staticDir: env.SG_STATIC ?? path.join(process.cwd(), 'public'),
    ask: {
      apiKey: env.THESYS_API_KEY?.trim() || null,
      model: env.MODEL_NAME?.trim() || null,
      baseUrl: env.MODEL_BASE_URL?.trim() || DEFAULT_ASK.baseUrl,
      forceReplay: env.SG_ASK_MODE === 'replay',
    },
  };
}
