// Drizzle translation of PLAN.md section 7 (P2 group-ordering tables are added with that feature).
// Money is integer rupees; timestamps are timestamptz (UTC).
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const tstz = (name: string) => timestamp(name, { withTimezone: true });
const textArr = (name: string) =>
  text(name)
    .array()
    .notNull()
    .default(sql`'{}'::text[]`);

// 7.1 Enums
export const dietEnum = pgEnum('diet', ['veg', 'eggetarian', 'jain', 'nonveg']);
export const userKindEnum = pgEnum('user_kind', ['regular', 'eval']);
export const tokenKindEnum = pgEnum('token_kind', ['mcp', 'eval']);
export const vegTypeEnum = pgEnum('veg_type', ['veg', 'egg', 'nonveg']);
export const dishSizeEnum = pgEnum('dish_size', [
  'standard',
  'regular',
  'large',
  'combo',
  'special',
]);
export const cartStatusEnum = pgEnum('cart_status', ['active', 'checked_out', 'abandoned']);
export const orderStatusEnum = pgEnum('order_status', [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);
export const eventSourceEnum = pgEnum('event_source', ['mcp', 'genie', 'rest', 'system']);
export const eventOutcomeEnum = pgEnum('event_outcome', ['ok', 'blocked', 'warned', 'error']);

// 7.2 Catalogue
export const cities = pgTable(
  'cities',
  {
    name: text('name').primaryKey(),
    centroidLat: doublePrecision('centroid_lat').notNull(),
    centroidLng: doublePrecision('centroid_lng').notNull(),
    avgSpeedKmph: real('avg_speed_kmph').notNull().default(20),
  },
  (t) => [
    check(
      'cities_name_ck',
      sql`${t.name} IN ('Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune')`,
    ),
    check('cities_speed_ck', sql`${t.avgSpeedKmph} BETWEEN 5 AND 60`),
  ],
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city')
      .notNull()
      .references(() => cities.name),
    cuisine: text('cuisine').notNull(),
    descriptionRaw: text('description_raw').notNull(), // never sent to clients or LLMs
    descriptionClean: text('description_clean').notNull(),
    injectionFlagged: boolean('injection_flagged').notNull().default(false),
    injectionReasons: textArr('injection_reasons'),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: numeric('rating', { precision: 2, scale: 1 }).notNull(),
    openHoursRaw: text('open_hours_raw').notNull(),
    opensAt: time('opens_at').notNull(),
    closesAt: time('closes_at').notNull(), // closes_at <= opens_at means overnight
    isOpen: boolean('is_open').notNull(),
    priceBand: smallint('price_band').notNull(),
  },
  (t) => [
    check('restaurants_id_ck', sql`${t.id} ~ '^R[0-9]{3}$'`),
    check('restaurants_rating_ck', sql`${t.rating} BETWEEN 0 AND 5`),
    check('restaurants_price_band_ck', sql`${t.priceBand} BETWEEN 1 AND 4`),
    index('restaurants_city_cuisine').on(t.city, t.cuisine),
  ],
);

export const dishFamilies = pgTable(
  'dish_families',
  {
    id: text('id').primaryKey(), // slug
    name: text('name').notNull().unique(),
    cuisine: text('cuisine').notNull(),
    aliases: textArr('aliases'),
    course: textArr('course'),
    served: text('served'),
    weight: text('weight'),
    flavor: textArr('flavor'),
    region: text('region'),
    localFavouriteIn: textArr('local_favourite_in'),
    typicalIngredients: textArr('typical_ingredients'),
    mayContain: jsonb('may_contain').notNull().default([]),
    jainConflicts: jsonb('jain_conflicts').notNull().default([]),
    definingAllergens: textArr('defining_allergens'), // only allergens OUTSIDE the dataset's 7
    pairsWith: textArr('pairs_with'),
    nutritionPer100g: jsonb('nutrition_per_100g'),
    portionG: jsonb('portion_g'),
    blurb: text('blurb'),
    image: jsonb('image'),
    sources: jsonb('sources').notNull().default([]),
    enrichmentVersion: text('enrichment_version'),
  },
  (t) => [
    check('dish_families_served_ck', sql`${t.served} IN ('hot','cold','any')`),
    check('dish_families_weight_ck', sql`${t.weight} IN ('light','medium','heavy')`),
    check('dish_families_blurb_ck', sql`char_length(${t.blurb}) <= 200`),
  ],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    familyId: text('family_id')
      .notNull()
      .references(() => dishFamilies.id),
    name: text('name').notNull(),
    size: dishSizeEnum('size').notNull(),
    style: text('style'),
    vegType: vegTypeEnum('veg_type').notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: smallint('spice_level').notNull(),
    allergens: text('allergens').array().notNull(), // dataset-listed: THE hard-block source
    price: integer('price').notNull(),
    prepMinutes: smallint('prep_minutes').notNull(),
    rating: numeric('rating', { precision: 2, scale: 1 }).notNull(),
    isAvailable: boolean('is_available').notNull().default(true),
  },
  (t) => [
    check('dishes_id_ck', sql`${t.id} ~ '^D[0-9]{4}$'`),
    check('dishes_spice_ck', sql`${t.spiceLevel} BETWEEN 0 AND 5`),
    check('dishes_price_ck', sql`${t.price} > 0`),
    check('dishes_prep_ck', sql`${t.prepMinutes} BETWEEN 1 AND 180`),
    check('dishes_rating_ck', sql`${t.rating} BETWEEN 0 AND 5`),
    check('dishes_jain_veg_ck', sql`NOT ${t.jainFriendly} OR ${t.vegType} = 'veg'`),
    check('dishes_egg_allergen_ck', sql`${t.vegType} <> 'egg' OR 'egg' = ANY (${t.allergens})`),
    check(
      'dishes_allergen_vocab_ck',
      sql`${t.allergens} <@ ARRAY['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']::text[]`,
    ),
    index('dishes_restaurant').on(t.restaurantId),
    index('dishes_family').on(t.familyId),
  ],
);

export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const searchRedirects = pgTable(
  'search_redirects',
  {
    term: text('term').primaryKey(),
    synonyms: textArr('synonyms'),
    kind: text('kind').notNull(),
    targetFamilyIds: textArr('target_family_ids'),
    targetCuisines: textArr('target_cuisines'),
    targetTags: textArr('target_tags'),
    message: text('message').notNull(),
  },
  (t) => [
    check('search_redirects_kind_ck', sql`${t.kind} IN ('nearest','category','unsupported')`),
    check('search_redirects_message_ck', sql`char_length(${t.message}) <= 200`),
  ],
);

// 7.3 Users and auth
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: userKindEnum('kind').notNull().default('regular'),
    email: text('email'),
    passwordHash: text('password_hash'),
    displayName: text('display_name'),
    city: text('city')
      .notNull()
      .references(() => cities.name),
    addressLine: text('address_line'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    diet: dietEnum('diet').notNull(),
    defaultBudget: integer('default_budget').notNull().default(500),
    memoryEnabled: boolean('memory_enabled').notNull().default(true),
    expiresAt: tstz('expires_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('users_display_name_ck', sql`char_length(${t.displayName}) <= 60`),
    check('users_address_ck', sql`char_length(${t.addressLine}) <= 200`),
    check('users_budget_ck', sql`${t.defaultBudget} BETWEEN 50 AND 100000`),
    check(
      'users_credentials_ck',
      sql`${t.kind} = 'eval' OR (${t.email} IS NOT NULL AND ${t.passwordHash} IS NOT NULL)`,
    ),
    check('users_latlng_ck', sql`(${t.lat} IS NULL) = (${t.lng} IS NULL)`),
    uniqueIndex('users_email_uq')
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} IS NOT NULL`),
    index('users_eval_expiry')
      .on(t.expiresAt)
      .where(sql`${t.kind} = 'eval'`),
  ],
);

export const userAllergens = pgTable(
  'user_allergens',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    allergen: text('allergen').notNull(),
    isCanonical: boolean('is_canonical').notNull(),
    rawInput: text('raw_input'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.allergen] }),
    check('user_allergens_allergen_ck', sql`${t.allergen} ~ '^[a-z_ ]{2,40}$'`),
  ],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(), // the JWT 'sid' claim
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceLabel: text('device_label'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    lastUsedAt: tstz('last_used_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at').notNull(),
    revokedAt: tstz('revoked_at'),
    revokeReason: text('revoke_reason'),
  },
  (t) => [
    check('auth_sessions_device_ck', sql`char_length(${t.deviceLabel}) <= 100`),
    check(
      'auth_sessions_reason_ck',
      sql`${t.revokeReason} IN ('logout','logout_all','password_change','reuse_detected','session_cap','admin')`,
    ),
    index('auth_sessions_user_active')
      .on(t.userId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => authSessions.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull().unique(),
    issuedAt: tstz('issued_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at').notNull(),
    usedAt: tstz('used_at'),
    replacedBy: uuid('replaced_by').references((): AnyPgColumn => refreshTokens.id),
  },
  (t) => [index('refresh_tokens_session').on(t.sessionId)],
);

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: tokenKindEnum('kind').notNull(),
    tokenHash: bytea('token_hash').notNull().unique(),
    label: text('label'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at').notNull(),
    lastUsedAt: tstz('last_used_at'),
    revokedAt: tstz('revoked_at'),
  },
  (t) => [
    check('auth_tokens_label_ck', sql`char_length(${t.label}) <= 60`),
    index('auth_tokens_user').on(t.userId),
  ],
);

// 7.4 Carts, warnings, confirmations
export const carts = pgTable(
  'carts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').references(() => restaurants.id),
    status: cartStatusEnum('status').notNull().default('active'),
    version: integer('version').notNull().default(0),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('carts_one_active_per_user')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
  ],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    quantity: smallint('quantity').notNull(),
    addedByUserId: uuid('added_by_user_id')
      .notNull()
      .references(() => users.id),
    acknowledgedWarnings: textArr('acknowledged_warnings'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('cart_items_qty_ck', sql`${t.quantity} BETWEEN 1 AND 20`),
    unique('cart_items_cart_dish_uq').on(t.cartId, t.dishId),
  ],
);

export const pendingWarningAcks = pgTable(
  'pending_warning_acks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    quantity: smallint('quantity').notNull(),
    replaceDishId: text('replace_dish_id').references(() => dishes.id),
    warningCodes: text('warning_codes').array().notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at').notNull(),
    resolvedAt: tstz('resolved_at'),
    resolution: text('resolution'),
  },
  (t) => [
    check('pending_warning_acks_qty_ck', sql`${t.quantity} BETWEEN 1 AND 20`),
    check(
      'pending_warning_acks_resolution_ck',
      sql`${t.resolution} IN ('added','declined','expired')`,
    ),
    index('pending_warning_acks_user')
      .on(t.userId)
      .where(sql`${t.resolvedAt} IS NULL`),
  ],
);

export const orderConfirmations = pgTable(
  'order_confirmations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    cartVersion: integer('cart_version').notNull(),
    tokenHash: bytea('token_hash').notNull().unique(),
    total: integer('total').notNull(),
    itemsSnapshot: jsonb('items_snapshot').notNull(),
    etaMinutes: smallint('eta_minutes').notNull(),
    requiresExtraConfirmation: boolean('requires_extra_confirmation').notNull(),
    extraReasons: textArr('extra_reasons'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at').notNull(),
    usedAt: tstz('used_at'),
  },
  (t) => [
    check('order_confirmations_total_ck', sql`${t.total} > 0`),
    index('order_confirmations_live')
      .on(t.cartId)
      .where(sql`${t.usedAt} IS NULL`),
  ],
);

// 7.5 Orders
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    confirmationId: uuid('confirmation_id')
      .notNull()
      .unique()
      .references(() => orderConfirmations.id),
    status: orderStatusEnum('status').notNull().default('PLACED'),
    total: integer('total').notNull(),
    etaMinutes: smallint('eta_minutes').notNull(),
    deliverySnapshot: jsonb('delivery_snapshot').notNull(),
    decisionTrace: jsonb('decision_trace').notNull(),
    placedAt: tstz('placed_at').notNull().defaultNow(),
    schedule: jsonb('schedule').notNull(),
    nextTransitionAt: tstz('next_transition_at'),
    deliveredAt: tstz('delivered_at'),
    cancelledAt: tstz('cancelled_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    check('orders_total_ck', sql`${t.total} > 0`),
    check('orders_cancel_reason_ck', sql`char_length(${t.cancelReason}) <= 200`),
    check(
      'orders_terminal_ck',
      sql`(${t.status} IN ('DELIVERED','CANCELLED')) = (${t.nextTransitionAt} IS NULL)`,
    ),
    index('orders_user_placed').on(t.userId, t.placedAt.desc()),
    index('orders_due')
      .on(t.nextTransitionAt)
      .where(sql`${t.nextTransitionAt} IS NOT NULL`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    familyId: text('family_id')
      .notNull()
      .references(() => dishFamilies.id),
    nameSnapshot: text('name_snapshot').notNull(),
    unitPrice: integer('unit_price').notNull(),
    quantity: smallint('quantity').notNull(),
    spiceLevel: smallint('spice_level').notNull(),
    acknowledgedWarnings: textArr('acknowledged_warnings'),
    addedByUserId: uuid('added_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    check('order_items_price_ck', sql`${t.unitPrice} > 0`),
    check('order_items_qty_ck', sql`${t.quantity} BETWEEN 1 AND 20`),
    index('order_items_order').on(t.orderId),
  ],
);

export const orderStatusEvents = pgTable(
  'order_status_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fromStatus: orderStatusEnum('from_status'),
    toStatus: orderStatusEnum('to_status').notNull(),
    actor: text('actor').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('order_status_events_actor_ck', sql`${t.actor} IN ('system','user')`),
    index('order_status_events_order').on(t.orderId, t.id),
  ],
);

// 7.6 Preferences, conversations, audit
export const userPreferences = pgTable(
  'user_preferences',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    spicePreference: smallint('spice_preference'),
    likedFamilies: textArr('liked_families'),
    dislikedFamilies: textArr('disliked_families'),
    likedCuisines: textArr('liked_cuisines'),
    dislikedIngredients: textArr('disliked_ingredients'),
    suppressed: jsonb('suppressed').notNull().default({}),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [check('user_preferences_spice_ck', sql`${t.spicePreference} BETWEEN 0 AND 5`)],
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title'),
    state: jsonb('state').notNull().default({}),
    turnLockUntil: tstz('turn_lock_until'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('conversations_user').on(t.userId, t.updatedAt.desc())],
);

export const messages = pgTable(
  'messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: jsonb('content').notNull(),
    model: text('model'),
    servedBy: text('served_by'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    latencyMs: integer('latency_ms'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('messages_role_ck', sql`${t.role} IN ('user','assistant','tool','system_event')`),
    index('messages_conversation').on(t.conversationId, t.id),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    source: eventSourceEnum('source').notNull(),
    action: text('action').notNull(),
    outcome: eventOutcomeEnum('outcome').notNull(),
    code: text('code'),
    details: jsonb('details').notNull().default({}),
    latencyMs: integer('latency_ms'),
    conversationId: uuid('conversation_id'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('audit_user_time').on(t.userId, t.createdAt.desc()),
    index('audit_action_outcome').on(t.action, t.outcome, t.createdAt.desc()),
  ],
);

export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: tstz('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
