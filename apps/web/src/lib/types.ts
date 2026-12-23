// Shapes returned by the Twiggy API (apps/server). Only the fields the UI reads.
export type Profile = {
  id: string;
  email: string;
  display_name: string | null;
  city: string;
  address_line: string | null;
  location: { lat: number; lng: number } | null;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: Array<{ name: string; kind: 'canonical' | 'custom' }>;
  default_budget: number;
  memory_enabled: boolean;
};

export type CartItem = {
  dish_id: string;
  name: string;
  size: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  spice: number;
  acknowledged_warnings: string[];
};
export type Cart = {
  version: number;
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: CartItem[];
  item_count: number;
  total: number;
  eta_minutes: number | null;
};

export type Preview = {
  confirmation_id?: string;
  restaurant: { id: string; name: string };
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    line_total: number;
    acknowledged_warnings: string[];
  }>;
  total: number;
  eta_minutes: number;
  deliver_to: string;
  checks: Record<string, string | string[]>;
  requires_extra_confirmation: boolean;
  extra_reasons: string[];
};

export type OrderStatus =
  'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
export type Order = {
  order_id: string;
  status: OrderStatus;
  restaurant: { id: string; name: string };
  items?: Array<{ dish_id: string; name: string; quantity: number; line_total: number }>;
  total: number;
  placed_at: string;
  eta_minutes?: number;
  eta_at?: string;
  deliver_to?: string;
  cancellable: boolean;
  timeline?: Array<{ status: OrderStatus; at: string; by: string }>;
};

export type Ref =
  | { kind: 'restaurant'; id: string; name: string; cuisine: string; rating: number }
  | {
      kind: 'dish';
      id: string;
      name: string;
      size: string;
      price: number;
      restaurant: { id: string; name: string };
      about?: string;
      image?: { url: string; credit: string; license: string; sourceUrl: string };
      nutrition?: Nutrition;
    };

/** Estimate from public food databases (PLAN.md 6.4.3); per 100 g when no portion is sourced. */
export type Nutrition = { confidence: 'high' | 'low'; sources: number } & (
  | { kcal: number; kcal_range: [number, number]; protein_g: number | null }
  | { kcal_per_100g: number; protein_g_per_100g: number | null }
);

export type Warning = {
  ack_id: string;
  dish_id: string;
  warnings: Array<{ code: string; reason: string }>;
};

export type ToolRow = {
  id: string;
  name: string;
  args_summary: string;
  outcome?: 'ok' | 'error' | 'needs_acknowledgement';
  code?: string;
  summary?: string;
  latency_ms?: number;
};
