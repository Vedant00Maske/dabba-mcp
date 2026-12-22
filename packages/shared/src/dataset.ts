// Raw dataset row schemas (twiggy_genie_v1). Strict: an unexpected field fails verification.
import { z } from 'zod';

export const CANONICAL_ALLERGENS = [
  'dairy',
  'gluten',
  'soy',
  'peanut',
  'tree_nut',
  'egg',
  'shellfish',
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

export const CITY_NAMES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;

export const RawRestaurantSchema = z
  .object({
    id: z.string().regex(/^R\d{3}$/),
    name: z.string().min(1),
    city: z.enum(CITY_NAMES),
    cuisine: z.string().min(1),
    description: z.string(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    rating: z.number().min(0).max(5),
    open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
    is_open: z.boolean(),
    price_band: z.number().int().min(1).max(4),
  })
  .strict();

export const RawDishSchema = z
  .object({
    id: z.string().regex(/^D\d{4}$/),
    restaurant_id: z.string().regex(/^R\d{3}$/),
    name: z.string().min(1),
    veg_type: z.enum(['veg', 'egg', 'nonveg']),
    jain_friendly: z.boolean(),
    spice_level: z.number().int().min(0).max(5),
    allergens: z.array(z.enum(CANONICAL_ALLERGENS)),
    price: z.number().int().positive(),
    prep_minutes: z.number().int().min(1).max(180),
    rating: z.number().min(0).max(5),
  })
  .strict();

export const RawIntentSchema = z
  .object({
    id: z.number().int(),
    profile: z
      .object({
        diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
        allergens: z.array(z.string()),
        city: z.enum(CITY_NAMES),
        budget: z.number().optional(),
      })
      .strict(),
    text: z.string().min(1),
    expect: z.record(z.string(), z.unknown()),
  })
  .strict();

export type RawRestaurant = z.infer<typeof RawRestaurantSchema>;
export type RawDish = z.infer<typeof RawDishSchema>;
export type RawIntent = z.infer<typeof RawIntentSchema>;
