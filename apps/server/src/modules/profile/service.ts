// Users and profiles. Identity always comes from the auth context (never from a body or tool argument).
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, sql } from 'drizzle-orm';
import { userAllergens, users, type Db } from '@twiggy/db';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../lib/errors.js';
import { CITY_NAMES } from '@twiggy/shared';
import { normaliseAllergens, type City, type Diet, type NormalisedAllergen } from './normalise.js';
import type { UserProfile } from './types.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const PROFILE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; profile: UserProfile }>();

export function unsupportedCity(raw: string): AppError {
  return new AppError('UNSUPPORTED_CITY', `Twiggy doesn't deliver to "${raw}" yet.`, 400, {
    supported_cities: [...CITY_NAMES],
  });
}

async function writeAllergens(tx: Tx | Db, userId: string, list: NormalisedAllergen[]) {
  await tx.delete(userAllergens).where(eq(userAllergens.userId, userId));
  if (list.length) {
    await tx.insert(userAllergens).values(
      list.map((a) => ({
        userId,
        allergen: a.allergen,
        isCanonical: a.isCanonical,
        rawInput: a.rawInput.slice(0, 60),
      })),
    );
  }
}

export type NewUser = {
  kind: 'regular' | 'eval';
  email?: string;
  passwordHash?: string;
  displayName?: string | null;
  city: City;
  diet: Diet;
  allergens: string[];
  defaultBudget?: number;
  lat?: number | null;
  lng?: number | null;
  addressLine?: string | null;
  expiresAt?: Date | null;
};

export async function createUser(
  tx: Tx | Db,
  u: NewUser,
): Promise<{ userId: string; droppedAllergens: string[] }> {
  const { allergens, dropped } = normaliseAllergens(u.allergens);
  const [row] = await tx
    .insert(users)
    .values({
      kind: u.kind,
      email: u.email ?? null,
      passwordHash: u.passwordHash ?? null,
      displayName: u.displayName ?? null,
      city: u.city,
      diet: u.diet,
      defaultBudget: u.defaultBudget ?? 500,
      lat: u.lat ?? null,
      lng: u.lng ?? null,
      addressLine: u.addressLine ?? null,
      expiresAt: u.expiresAt ?? null,
    })
    .returning({ id: users.id });
  await writeAllergens(tx, row!.id, allergens);
  return { userId: row!.id, droppedAllergens: dropped };
}

/**
 * Limits the user stated in a Genie chat (PLAN.md 12.10 layer 7) are extra hard rules for that
 * conversation. The Genie executor runs tools inside `chatRules.run(...)`; every profile load in that
 * call chain (search, cart, preview, place) then sees the stricter diet and the extra allergens.
 */
export const chatRules = new AsyncLocalStorage<{ diet?: Diet; allergens?: string[] }>();
const DIET_RANK: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

function withChatRules(p: UserProfile): UserProfile {
  const rules = chatRules.getStore();
  if (!rules) return p;
  const diet = rules.diet && DIET_RANK[rules.diet] > DIET_RANK[p.diet] ? rules.diet : p.diet;
  const have = new Set(p.allergens.map((a) => a.allergen));
  const extra = normaliseAllergens(rules.allergens ?? [])
    .allergens.filter((a) => !have.has(a.allergen))
    .map((a) => ({ allergen: a.allergen, isCanonical: a.isCanonical }));
  return { ...p, diet, allergens: [...p.allergens, ...extra] };
}

/** Fresh from Postgres. Cart and checkout always use this. */
export async function loadProfile(db: Db | Tx, userId: string): Promise<UserProfile> {
  return withChatRules(await loadStoredProfile(db, userId));
}

async function loadStoredProfile(db: Db | Tx, userId: string): Promise<UserProfile> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw new AppError('UNAUTHENTICATED', 'Please log in again.', 401);
  const allergens = await db
    .select({ allergen: userAllergens.allergen, isCanonical: userAllergens.isCanonical })
    .from(userAllergens)
    .where(eq(userAllergens.userId, userId))
    .orderBy(userAllergens.allergen);
  return {
    userId: u.id,
    kind: u.kind,
    email: u.email,
    displayName: u.displayName,
    city: u.city as City,
    addressLine: u.addressLine,
    lat: u.lat,
    lng: u.lng,
    diet: u.diet,
    allergens,
    defaultBudget: u.defaultBudget,
    memoryEnabled: u.memoryEnabled,
  };
}

/** Per-instance 30 s cache for read paths (search, menu). Safety-critical writes use loadProfile. */
export async function cachedProfile(deps: AppDeps, userId: string): Promise<UserProfile> {
  const hit = cache.get(userId);
  const now = Date.now();
  if (hit && now - hit.at < PROFILE_TTL_MS) return withChatRules(hit.profile);
  const profile = await loadStoredProfile(deps.db, userId);
  cache.set(userId, { at: now, profile });
  if (cache.size > 5000) cache.delete(cache.keys().next().value!);
  return withChatRules(profile);
}

export function forgetProfile(userId: string) {
  cache.delete(userId);
}

export type ProfilePatch = {
  displayName?: string | null;
  city?: City;
  addressLine?: string | null;
  lat?: number | null;
  lng?: number | null;
  diet?: Diet;
  allergens?: string[];
  defaultBudget?: number;
  memoryEnabled?: boolean;
};

export async function updateProfile(deps: AppDeps, userId: string, patch: ProfilePatch) {
  let dropped: string[] = [];
  await deps.db.transaction(async (tx) => {
    const { allergens, ...cols } = patch;
    const set = Object.fromEntries(Object.entries(cols).filter(([, v]) => v !== undefined));
    if (Object.keys(set).length)
      await tx
        .update(users)
        .set({ ...set, updatedAt: deps.now() })
        .where(eq(users.id, userId));
    if (allergens) {
      const n = normaliseAllergens(allergens);
      dropped = n.dropped;
      await writeAllergens(tx, userId, n.allergens);
    }
  });
  forgetProfile(userId);
  return { profile: await loadProfile(deps.db, userId), droppedAllergens: dropped };
}

export function profileView(p: UserProfile) {
  return {
    id: p.userId,
    email: p.email,
    display_name: p.displayName,
    city: p.city,
    address_line: p.addressLine,
    location: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null,
    diet: p.diet,
    allergens: p.allergens.map((a) => ({
      name: a.allergen,
      kind: a.isCanonical ? 'canonical' : 'custom',
    })),
    default_budget: p.defaultBudget,
    memory_enabled: p.memoryEnabled,
  };
}

/** Opportunistic retention: delete a few expired eval users (cascades to everything they own). */
export async function cleanupExpiredEvalUsers(db: Db, now: Date, limit = 20): Promise<number> {
  const res = await db.execute(sql`
    DELETE FROM users WHERE id IN (
      SELECT id FROM users WHERE kind = 'eval' AND expires_at < ${now.toISOString()} LIMIT ${limit})`);
  return res.rowCount ?? 0;
}

export async function findUserByEmail(db: Db, email: string) {
  const [u] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(and(sql`lower(${users.email}) = lower(${email})`, eq(users.kind, 'regular')));
  return u ?? null;
}
