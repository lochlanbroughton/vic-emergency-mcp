import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.ts";
import { FeedStore, type FeedApi } from "./store.ts";
import type { BurntAreaParams } from "./burnt.ts";
import type { ConditionsParams } from "./conditions.ts";
import type { SearchParams } from "./query.ts";

/** The single shared FeedStore. It lives in memory only: nothing about users or their searches is stored. */
export class FeedCache extends DurableObject<Env> implements FeedApi {
  private readonly store: FeedStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new FeedStore(env.FEED_BASE_URL);
  }

  search(params: SearchParams) {
    return this.store.search(params);
  }

  detail(id: string) {
    return this.store.detail(id);
  }

  conditions(params: ConditionsParams) {
    return this.store.conditions(params);
  }

  burntAreas(params: BurntAreaParams) {
    return this.store.burntAreas(params);
  }
}

export const feedFor = (env: Env): FeedApi =>
  // The hint only matters when the object is first created: keep it near VicEmergency.
  env.FEED_CACHE.get(env.FEED_CACHE.idFromName("vic"), { locationHint: "oc" }) as unknown as FeedApi;
