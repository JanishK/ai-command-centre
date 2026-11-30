import { hash, verify } from "@node-rs/argon2";

// argon2id with OWASP-recommended parameters (m=19MiB, t=2, p=1).
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (pw: string) => hash(pw, OPTS);
export const verifyPassword = (digest: string, pw: string) => verify(digest, pw).catch(() => false);

// A dummy hash used to equalise timing when the email doesn't exist,
// so response time doesn't reveal which accounts are registered.
let dummy: string | undefined;
export async function dummyVerify(pw: string) {
  dummy ??= await hashPassword("timing-equaliser-not-a-real-password");
  await verifyPassword(dummy, pw);
}

const COMMON = new Set([
  "password", "password1", "password123", "123456789012", "qwertyuiop", "letmein123",
  "welcome123", "iloveyou123", "admin123456", "passw0rd", "changeme123", "qwerty123456",
]);

/** Returns a list of problems; empty means acceptable. */
export function passwordProblems(pw: string, email?: string, name?: string): string[] {
  const problems: string[] = [];
  if (pw.length < 12) problems.push("Use at least 12 characters.");
  if (pw.length > 128) problems.push("Use at most 128 characters.");
  if (COMMON.has(pw.toLowerCase())) problems.push("This password is too common.");
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes < 3) problems.push("Mix at least three of: lowercase, uppercase, numbers, symbols.");
  const local = email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && pw.toLowerCase().includes(local)) problems.push("Don't include your email address.");
  const first = name?.split(" ")[0]?.toLowerCase();
  if (first && first.length >= 4 && pw.toLowerCase().includes(first)) problems.push("Don't include your name.");
  return problems;
}
