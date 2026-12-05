import { z } from "zod";

export const inventoryOperations = ["tower", "floor", "unit", "observation"] as const;
export type InventoryOperation = typeof inventoryOperations[number];
export const availabilityOptions = ["available", "reserved", "sold", "rented", "blocked", "under_negotiation", "unconfirmed"] as const;
const label = z.string().trim().min(1).max(100);
const amount = (max: number) => z.coerce.number().min(0.01).max(max);
const optionalAmount = (max=1_000_000) => z.union([z.literal(""),z.string().trim().pipe(z.coerce.number<string>().finite().min(0.01).max(max))]).transform(value=>value===""?null:value);
const sourceAreaUnit = z.enum(["sqft","sqm","sqyd","acre","hectare"]);
const details = {
  tower: z.object({ name: label }),
  floor: z.object({ towerId: z.uuid(), floorNumber: z.string().trim().regex(/^-?\d+$/).pipe(z.coerce.number<string>().int().min(-20).max(300)) }),
  unit: z.object({
    floorId: z.union([z.uuid(), z.literal("")]), unitNumber: label.max(80), configuration: label, carpetSqft: amount(1_000_000),
    builtUpSqft:optionalAmount(),superBuiltUpSqft:optionalAmount(),saleableSqft:optionalAmount(),plotSqft:optionalAmount(),
    balconySqft:optionalAmount(),terraceSqft:optionalAmount(),originalAreaValue:optionalAmount(1_000_000_000),
    originalAreaUnit:sourceAreaUnit,
  }),
  observation: z.object({
    unitId: z.uuid(), observedOn: z.iso.date(), availability: z.enum(availabilityOptions),
    askingPrice: amount(100_000_000_000), source: z.string().trim().min(2).max(240),
  }),
};

export const inventorySchema = z.object({
  towers: z.array(z.object({ id: z.uuid(), name: z.string() })).max(400),
  floors: z.array(z.object({ id: z.uuid(), tower_name: z.string(), floor_number: z.number().int() })).max(1000),
  units: z.array(z.object({
    id: z.uuid(), unit_number: z.string(), configuration: z.string(), carpet_sqft: z.number(),
    built_up_sqft:z.number().nullable(),super_built_up_sqft:z.number().nullable(),saleable_sqft:z.number().nullable(),
    plot_sqft:z.number().nullable(),balcony_sqft:z.number().nullable(),terrace_sqft:z.number().nullable(),
    original_area_value:z.number().nullable(),original_area_unit:sourceAreaUnit.nullable(),normalized_area_unit:z.literal("sqft"),
    floor_number: z.number().int().nullable(), tower_name: z.string().nullable(), stale: z.boolean(),
    availability: z.enum(availabilityOptions),
    history: z.array(z.object({
      id: z.number().int().positive(), observed_on: z.iso.date(), availability: z.enum(availabilityOptions),
      asking_price: z.number().positive(), source: z.string(),
    })).max(10),
  })).max(26),
});
export type Inventory = z.infer<typeof inventorySchema>;

export function parseInventoryForm(form: FormData) {
  const project = z.uuid().parse(form.get("project"));
  const operation = z.enum(inventoryOperations).parse(form.get("operation"));
  return { project, operation, fields: details[operation].parse(Object.fromEntries(form)) };
}
