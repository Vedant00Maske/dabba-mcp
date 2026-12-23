import type { LanguageModel } from 'ai';
import type { Db } from '@twiggy/db';
import type { Config } from './config.js';
import type { Catalogue } from './modules/catalogue/catalogue.js';
import type { ContextService } from './modules/context/context.js';
import type { SearchDeps } from './modules/search/search.js';

/** Genie models; tests inject scripted ones, otherwise built from LLM_PRIMARY / LLM_FALLBACK. */
export type LlmModels = {
  primary: { model: LanguageModel; name: string };
  fallback: { model: LanguageModel; name: string };
};

/** Everything a service needs; `now` is injectable so expiry logic is testable. */
export type AppDeps = {
  config: Config;
  db: Db;
  catalogue: Catalogue;
  now: () => Date;
  llm?: LlmModels;
  /** Time of day and weather; without it there is no weather (tests, evals). */
  context?: ContextService;
};

export function searchDeps(deps: AppDeps): SearchDeps {
  const now = deps.now();
  const context = deps.context;
  return {
    catalogue: deps.catalogue,
    roadFactor: deps.config.ROAD_FACTOR,
    maxDeliveryKm: deps.config.MAX_DELIVERY_KM,
    enforceOpenHours: deps.config.ENFORCE_OPEN_HOURS,
    now,
    contextFor: context ? (city) => context.peek(city, now) : undefined,
  };
}
