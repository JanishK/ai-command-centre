import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { aiConfigured } from "../../lib/anthropic.js";
import { parse } from "../../lib/validate.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { generateBriefing } from "./briefing.js";

export const aiRouter = Router();

aiRouter.get("/status", (_req, res) => {
  res.json({ configured: aiConfigured(), model: env.ANTHROPIC_MODEL });
});

aiRouter.post("/briefing", aiLimiter, async (req, res) => {
  const { businessId } = parse(z.object({ businessId: z.string().optional() }), req.body ?? {});
  res.json(await generateBriefing(req.auth!.user.id, businessId));
});
