import type { z } from "zod";
import { badRequest } from "./errors.js";

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(
      "Some fields are invalid",
      result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

/**
 * For PATCH endpoints: validates a partial update and keeps only the fields the
 * caller actually sent. Zod applies `.default()` values even inside `.partial()`,
 * which would silently reset fields (for example turning AI access back on).
 */
export function parsePatch<T extends z.ZodObject>(schema: T, data: unknown): Partial<z.infer<T>> {
  const parsed = parse(schema.partial(), data) as Record<string, unknown>;
  const sent = data && typeof data === "object" ? data : {};
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => Object.prototype.hasOwnProperty.call(sent, k))) as Partial<z.infer<T>>;
}
