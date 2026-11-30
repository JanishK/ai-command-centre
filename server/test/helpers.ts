import request from "supertest";
import type { Express } from "express";

export const H = { "x-requested-with": "command-centre" };
export const STRONG = "Correct-Horse-Battery-9";

let n = 0;
export async function registerAgent(app: Express, name = "Owner") {
  const agent = request.agent(app);
  const email = `user${Date.now()}${n++}@example.com`;
  const res = await agent.post("/api/auth/register").set(H).send({ name, email, password: STRONG });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, email, user: res.body.user as { id: string } };
}
