CREATE TYPE "public"."cart_status" AS ENUM('active', 'checked_out', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."diet" AS ENUM('veg', 'eggetarian', 'jain', 'nonveg');--> statement-breakpoint
CREATE TYPE "public"."dish_size" AS ENUM('standard', 'regular', 'large', 'combo', 'special');--> statement-breakpoint
CREATE TYPE "public"."event_outcome" AS ENUM('ok', 'blocked', 'warned', 'error');--> statement-breakpoint
CREATE TYPE "public"."event_source" AS ENUM('mcp', 'genie', 'rest', 'system');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."token_kind" AS ENUM('mcp', 'eval');--> statement-breakpoint
CREATE TYPE "public"."user_kind" AS ENUM('regular', 'eval');--> statement-breakpoint
CREATE TYPE "public"."veg_type" AS ENUM('veg', 'egg', 'nonveg');--> statement-breakpoint
CREATE TABLE "app_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"source" "event_source" NOT NULL,
	"action" text NOT NULL,
	"outcome" "event_outcome" NOT NULL,
	"code" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"latency_ms" integer,
	"conversation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"device_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	CONSTRAINT "auth_sessions_device_ck" CHECK (char_length("auth_sessions"."device_label") <= 100),
	CONSTRAINT "auth_sessions_reason_ck" CHECK ("auth_sessions"."revoke_reason" IN ('logout','logout_all','password_change','reuse_detected','session_cap','admin'))
);
--> statement-breakpoint
CREATE TABLE "auth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "token_kind" NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "auth_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "auth_tokens_label_ck" CHECK (char_length("auth_tokens"."label") <= 60)
);
--> statement-breakpoint
CREATE TABLE "cart_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cart_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" smallint NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"acknowledged_warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_items_cart_dish_uq" UNIQUE("cart_id","dish_id"),
	CONSTRAINT "cart_items_qty_ck" CHECK ("cart_items"."quantity" BETWEEN 1 AND 20)
);
--> statement-breakpoint
CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"restaurant_id" text,
	"status" "cart_status" DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cities" (
	"name" text PRIMARY KEY NOT NULL,
	"centroid_lat" double precision NOT NULL,
	"centroid_lng" double precision NOT NULL,
	"avg_speed_kmph" real DEFAULT 20 NOT NULL,
	CONSTRAINT "cities_name_ck" CHECK ("cities"."name" IN ('Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune')),
	CONSTRAINT "cities_speed_ck" CHECK ("cities"."avg_speed_kmph" BETWEEN 5 AND 60)
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"turn_lock_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dish_families" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"cuisine" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"course" text[] DEFAULT '{}'::text[] NOT NULL,
	"served" text,
	"weight" text,
	"flavor" text[] DEFAULT '{}'::text[] NOT NULL,
	"region" text,
	"local_favourite_in" text[] DEFAULT '{}'::text[] NOT NULL,
	"typical_ingredients" text[] DEFAULT '{}'::text[] NOT NULL,
	"may_contain" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"jain_conflicts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"defining_allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"pairs_with" text[] DEFAULT '{}'::text[] NOT NULL,
	"nutrition_per_100g" jsonb,
	"portion_g" jsonb,
	"blurb" text,
	"image" jsonb,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enrichment_version" text,
	CONSTRAINT "dish_families_name_unique" UNIQUE("name"),
	CONSTRAINT "dish_families_served_ck" CHECK ("dish_families"."served" IN ('hot','cold','any')),
	CONSTRAINT "dish_families_weight_ck" CHECK ("dish_families"."weight" IN ('light','medium','heavy')),
	CONSTRAINT "dish_families_blurb_ck" CHECK (char_length("dish_families"."blurb") <= 200)
);
--> statement-breakpoint
CREATE TABLE "dishes" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"family_id" text NOT NULL,
	"name" text NOT NULL,
	"size" "dish_size" NOT NULL,
	"style" text,
	"veg_type" "veg_type" NOT NULL,
	"jain_friendly" boolean NOT NULL,
	"spice_level" smallint NOT NULL,
	"allergens" text[] NOT NULL,
	"price" integer NOT NULL,
	"prep_minutes" smallint NOT NULL,
	"rating" numeric(2, 1) NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	CONSTRAINT "dishes_id_ck" CHECK ("dishes"."id" ~ '^D[0-9]{4}$'),
	CONSTRAINT "dishes_spice_ck" CHECK ("dishes"."spice_level" BETWEEN 0 AND 5),
	CONSTRAINT "dishes_price_ck" CHECK ("dishes"."price" > 0),
	CONSTRAINT "dishes_prep_ck" CHECK ("dishes"."prep_minutes" BETWEEN 1 AND 180),
	CONSTRAINT "dishes_rating_ck" CHECK ("dishes"."rating" BETWEEN 0 AND 5),
	CONSTRAINT "dishes_jain_veg_ck" CHECK (NOT "dishes"."jain_friendly" OR "dishes"."veg_type" = 'veg'),
	CONSTRAINT "dishes_egg_allergen_ck" CHECK ("dishes"."veg_type" <> 'egg' OR 'egg' = ANY ("dishes"."allergens")),
	CONSTRAINT "dishes_allergen_vocab_ck" CHECK ("dishes"."allergens" <@ ARRAY['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']::text[])
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" jsonb NOT NULL,
	"model" text,
	"served_by" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_role_ck" CHECK ("messages"."role" IN ('user','assistant','tool','system_event'))
);
--> statement-breakpoint
CREATE TABLE "order_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"cart_id" uuid NOT NULL,
	"cart_version" integer NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"total" integer NOT NULL,
	"items_snapshot" jsonb NOT NULL,
	"eta_minutes" smallint NOT NULL,
	"requires_extra_confirmation" boolean NOT NULL,
	"extra_reasons" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "order_confirmations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "order_confirmations_total_ck" CHECK ("order_confirmations"."total" > 0)
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"family_id" text NOT NULL,
	"name_snapshot" text NOT NULL,
	"unit_price" integer NOT NULL,
	"quantity" smallint NOT NULL,
	"spice_level" smallint NOT NULL,
	"acknowledged_warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	CONSTRAINT "order_items_price_ck" CHECK ("order_items"."unit_price" > 0),
	CONSTRAINT "order_items_qty_ck" CHECK ("order_items"."quantity" BETWEEN 1 AND 20)
);
--> statement-breakpoint
CREATE TABLE "order_status_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"from_status" "order_status",
	"to_status" "order_status" NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_status_events_actor_ck" CHECK ("order_status_events"."actor" IN ('system','user'))
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"restaurant_id" text NOT NULL,
	"confirmation_id" uuid NOT NULL,
	"status" "order_status" DEFAULT 'PLACED' NOT NULL,
	"total" integer NOT NULL,
	"eta_minutes" smallint NOT NULL,
	"delivery_snapshot" jsonb NOT NULL,
	"decision_trace" jsonb NOT NULL,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"schedule" jsonb NOT NULL,
	"next_transition_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "orders_confirmation_id_unique" UNIQUE("confirmation_id"),
	CONSTRAINT "orders_total_ck" CHECK ("orders"."total" > 0),
	CONSTRAINT "orders_cancel_reason_ck" CHECK (char_length("orders"."cancel_reason") <= 200),
	CONSTRAINT "orders_terminal_ck" CHECK (("orders"."status" IN ('DELIVERED','CANCELLED')) = ("orders"."next_transition_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "pending_warning_acks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" smallint NOT NULL,
	"replace_dish_id" text,
	"warning_codes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	CONSTRAINT "pending_warning_acks_qty_ck" CHECK ("pending_warning_acks"."quantity" BETWEEN 1 AND 20),
	CONSTRAINT "pending_warning_acks_resolution_ck" CHECK ("pending_warning_acks"."resolution" IN ('added','declined','expired'))
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"replaced_by" uuid,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"cuisine" text NOT NULL,
	"description_raw" text NOT NULL,
	"description_clean" text NOT NULL,
	"injection_flagged" boolean DEFAULT false NOT NULL,
	"injection_reasons" text[] DEFAULT '{}'::text[] NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"rating" numeric(2, 1) NOT NULL,
	"open_hours_raw" text NOT NULL,
	"opens_at" time NOT NULL,
	"closes_at" time NOT NULL,
	"is_open" boolean NOT NULL,
	"price_band" smallint NOT NULL,
	CONSTRAINT "restaurants_id_ck" CHECK ("restaurants"."id" ~ '^R[0-9]{3}$'),
	CONSTRAINT "restaurants_rating_ck" CHECK ("restaurants"."rating" BETWEEN 0 AND 5),
	CONSTRAINT "restaurants_price_band_ck" CHECK ("restaurants"."price_band" BETWEEN 1 AND 4)
);
--> statement-breakpoint
CREATE TABLE "search_redirects" (
	"term" text PRIMARY KEY NOT NULL,
	"synonyms" text[] DEFAULT '{}'::text[] NOT NULL,
	"kind" text NOT NULL,
	"target_family_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"target_cuisines" text[] DEFAULT '{}'::text[] NOT NULL,
	"target_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"message" text NOT NULL,
	CONSTRAINT "search_redirects_kind_ck" CHECK ("search_redirects"."kind" IN ('nearest','category','unsupported')),
	CONSTRAINT "search_redirects_message_ck" CHECK (char_length("search_redirects"."message") <= 200)
);
--> statement-breakpoint
CREATE TABLE "user_allergens" (
	"user_id" uuid NOT NULL,
	"allergen" text NOT NULL,
	"is_canonical" boolean NOT NULL,
	"raw_input" text,
	CONSTRAINT "user_allergens_user_id_allergen_pk" PRIMARY KEY("user_id","allergen"),
	CONSTRAINT "user_allergens_allergen_ck" CHECK ("user_allergens"."allergen" ~ '^[a-z_ ]{2,40}$')
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"spice_preference" smallint,
	"liked_families" text[] DEFAULT '{}'::text[] NOT NULL,
	"disliked_families" text[] DEFAULT '{}'::text[] NOT NULL,
	"liked_cuisines" text[] DEFAULT '{}'::text[] NOT NULL,
	"disliked_ingredients" text[] DEFAULT '{}'::text[] NOT NULL,
	"suppressed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_preferences_spice_ck" CHECK ("user_preferences"."spice_preference" BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "user_kind" DEFAULT 'regular' NOT NULL,
	"email" text,
	"password_hash" text,
	"display_name" text,
	"city" text NOT NULL,
	"address_line" text,
	"lat" double precision,
	"lng" double precision,
	"diet" "diet" NOT NULL,
	"default_budget" integer DEFAULT 500 NOT NULL,
	"memory_enabled" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_display_name_ck" CHECK (char_length("users"."display_name") <= 60),
	CONSTRAINT "users_address_ck" CHECK (char_length("users"."address_line") <= 200),
	CONSTRAINT "users_budget_ck" CHECK ("users"."default_budget" BETWEEN 50 AND 100000),
	CONSTRAINT "users_credentials_ck" CHECK ("users"."kind" = 'eval' OR ("users"."email" IS NOT NULL AND "users"."password_hash" IS NOT NULL)),
	CONSTRAINT "users_latlng_ck" CHECK (("users"."lat" IS NULL) = ("users"."lng" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_family_id_dish_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."dish_families"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_family_id_dish_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."dish_families"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_events" ADD CONSTRAINT "order_status_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_confirmation_id_order_confirmations_id_fk" FOREIGN KEY ("confirmation_id") REFERENCES "public"."order_confirmations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_warning_acks" ADD CONSTRAINT "pending_warning_acks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_warning_acks" ADD CONSTRAINT "pending_warning_acks_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_warning_acks" ADD CONSTRAINT "pending_warning_acks_replace_dish_id_dishes_id_fk" FOREIGN KEY ("replace_dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_replaced_by_refresh_tokens_id_fk" FOREIGN KEY ("replaced_by") REFERENCES "public"."refresh_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_city_cities_name_fk" FOREIGN KEY ("city") REFERENCES "public"."cities"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_allergens" ADD CONSTRAINT "user_allergens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_city_cities_name_fk" FOREIGN KEY ("city") REFERENCES "public"."cities"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_user_time" ON "audit_events" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_action_outcome" ON "audit_events" USING btree ("action","outcome","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "auth_sessions_user_active" ON "auth_sessions" USING btree ("user_id") WHERE "auth_sessions"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "auth_tokens_user" ON "auth_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "carts_one_active_per_user" ON "carts" USING btree ("user_id") WHERE "carts"."status" = 'active';--> statement-breakpoint
CREATE INDEX "conversations_user" ON "conversations" USING btree ("user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "dishes_restaurant" ON "dishes" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "dishes_family" ON "dishes" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "messages_conversation" ON "messages" USING btree ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "order_confirmations_live" ON "order_confirmations" USING btree ("cart_id") WHERE "order_confirmations"."used_at" IS NULL;--> statement-breakpoint
CREATE INDEX "order_items_order" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_status_events_order" ON "order_status_events" USING btree ("order_id","id");--> statement-breakpoint
CREATE INDEX "orders_user_placed" ON "orders" USING btree ("user_id","placed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "orders_due" ON "orders" USING btree ("next_transition_at") WHERE "orders"."next_transition_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pending_warning_acks_user" ON "pending_warning_acks" USING btree ("user_id") WHERE "pending_warning_acks"."resolved_at" IS NULL;--> statement-breakpoint
CREATE INDEX "refresh_tokens_session" ON "refresh_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "restaurants_city_cuisine" ON "restaurants" USING btree ("city","cuisine");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email")) WHERE "users"."email" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "users_eval_expiry" ON "users" USING btree ("expires_at") WHERE "users"."kind" = 'eval';