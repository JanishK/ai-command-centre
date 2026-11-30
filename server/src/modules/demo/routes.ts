import { Router } from "express";
import { audit } from "../../lib/audit.js";
import { clearDemoData, loadDemoData } from "./service.js";

export const demoRouter = Router();

demoRouter.post("/", async (req, res) => {
  const result = await loadDemoData(req.auth!.user.id);
  await audit(req, "demo.load");
  res.json(result);
});

demoRouter.delete("/", async (req, res) => {
  const result = await clearDemoData(req.auth!.user.id);
  await audit(req, "demo.clear", { metadata: result });
  res.json(result);
});
