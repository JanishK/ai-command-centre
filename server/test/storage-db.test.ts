import { afterAll, describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { deleteObject, getObject, putObject, rawObject } from "../src/lib/storage.js";

describe("database storage driver (hosts without a persistent disk)", () => {
  const before = env.STORAGE_DRIVER;
  afterAll(() => { env.STORAGE_DRIVER = before; });

  it("stores only ciphertext in Postgres and round-trips it", async () => {
    env.STORAGE_DRIVER = "database";
    const plain = Buffer.from("Supplier agreement: pay £1,200 by 31 January");
    const key = await putObject(plain);
    const row = await prisma.storedObject.findUniqueOrThrow({ where: { key } });
    expect(Buffer.from(row.data).includes(plain)).toBe(false);
    expect(Buffer.from(row.data).subarray(0, 4).toString()).toBe("CCD1");
    expect((await getObject(key)).equals(plain)).toBe(true);
    expect((await rawObject(key)).equals(Buffer.from(row.data))).toBe(true);

    // Tampering is detected (AES-GCM authentication)
    const tampered = Buffer.from(row.data); tampered[tampered.length - 1]! ^= 1;
    await prisma.storedObject.update({ where: { key }, data: { data: tampered } });
    await expect(getObject(key)).rejects.toThrow();

    await deleteObject(key);
    expect(await prisma.storedObject.count({ where: { key } })).toBe(0);
    await expect(getObject(key)).rejects.toThrow();
    await expect(getObject("../../etc/passwd")).rejects.toThrow("Invalid storage key");
  });
});
