import "server-only";

import { z } from "zod";
import { catalogSchema, reviewOperations, type CatalogKind, type parseCatalogForm } from "./catalog-schema";
import { inventorySchema, type parseInventoryForm } from "./inventory-schema";
import { can, staffSession, type Authorized } from "./server";

export async function readCatalog(session: Authorized, kind: CatalogKind, id: string | null, page: number) {
  if (!can(session, "catalog.read")) throw new Error("Staff permission required");
  const { data, error } = await session.database.rpc("admin_catalog_read", {
    kind, record_id: id, page_offset: page * 25,
  });
  if (error) throw new Error("Catalogue workspace unavailable");
  return catalogSchema.parse(data);
}

export async function writeCatalog(input: ReturnType<typeof parseCatalogForm>) {
  const session = await staffSession();
  const permission = reviewOperations.includes(input.operation) ? "catalog.review" : "catalog.write";
  if (session.state !== "staff" || !can(session, permission)) return { error: "42501" } as const;
  const { data, error } = await session.database.rpc("admin_catalog_write", {
    kind: input.kind, operation: input.operation, record_id: input.id,
    expected_revision: input.revision, fields: input.values,
  });
  if (error) return { error: error.code } as const;
  const id = z.uuid().safeParse(data);
  return id.success ? { id: id.data } as const : { error: "unavailable" } as const;
}

export async function readInventory(session: Authorized, project: string, page: number) {
  if (!can(session, "catalog.read")) throw new Error("Staff permission required");
  const { data, error } = await session.database.rpc("admin_inventory_read", { project, page_offset: page * 25 });
  if (error) throw new Error("Inventory workspace unavailable");
  return inventorySchema.parse(data);
}

export async function writeInventory(input: ReturnType<typeof parseInventoryForm>) {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "catalog.write")) return "42501";
  const { error } = await session.database.rpc("admin_inventory_write", input);
  return error?.code ?? null;
}
