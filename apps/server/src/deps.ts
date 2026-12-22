import type { Db } from '@twiggy/db';
import type { Config } from './config.js';
import type { Catalogue } from './modules/catalogue/catalogue.js';
import type { SearchDeps } from './modules/search/search.js';

/** Everything a service needs; `now` is injectable so expiry logic is testable. */
export type AppDeps = { config: Config; db: Db; catalogue: Catalogue; now: () => Date };

export function searchDeps(deps: AppDeps): SearchDeps {
  return {
    catalogue: deps.catalogue,
    roadFactor: deps.config.ROAD_FACTOR,
    maxDeliveryKm: deps.config.MAX_DELIVERY_KM,
    enforceOpenHours: deps.config.ENFORCE_OPEN_HOURS,
    now: deps.now(),
  };
}
