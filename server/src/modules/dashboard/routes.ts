import { Router } from "express";
import { buildOverview, scopedBusinessIds } from "./service.js";

export const dashboardRouter = Router();

dashboardRouter.get("/", async (req, res) => {
  const businessId = typeof req.query.businessId === "string" ? req.query.businessId : undefined;
  const ids = await scopedBusinessIds(req.auth!.user.id, businessId);
  res.json(await buildOverview(req.auth!.user.id, ids));
});
