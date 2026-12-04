import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { parse, parsePatch } from "../../lib/validate.js";
import { notFound } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { scopedBusinessIds } from "../dashboard/service.js";

export const tasksRouter = Router();

const taskInput = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(5000).optional().nullable(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  status: z.enum(["TODO", "IN_PROGRESS", "DONE"]).default("TODO"),
  dueAt: z.coerce.date().optional().nullable(),
});

const select = {
  id: true, title: true, description: true, priority: true, status: true, dueAt: true, completedAt: true, source: true,
  createdAt: true, businessId: true, business: { select: { name: true, brandColor: true, isDemo: true } },
} as const;

// GET /api/tasks?businessId=&status=open|done|all
tasksRouter.get("/tasks", async (req, res) => {
  const ids = await scopedBusinessIds(req.auth!.user.id, typeof req.query.businessId === "string" ? req.query.businessId : undefined);
  const status = req.query.status === "done" ? { status: "DONE" as const } : req.query.status === "all" ? {} : { status: { not: "DONE" as const } };
  const tasks = await prisma.task.findMany({
    where: { businessId: { in: ids }, ...status },
    orderBy: [{ status: "asc" }, { dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: 200,
    select,
  });
  res.json({ tasks });
});

tasksRouter.post("/businesses/:businessId/tasks", requireBusinessRole("MEMBER"), async (req, res) => {
  const data = parse(taskInput, req.body);
  const task = await prisma.task.create({
    data: { ...data, completedAt: data.status === "DONE" ? new Date() : null, businessId: req.membership!.businessId, createdById: req.auth!.user.id },
    select,
  });
  await audit(req, "task.create", { businessId: task.businessId, targetType: "task", targetId: task.id });
  res.status(201).json({ task });
});

tasksRouter.patch("/businesses/:businessId/tasks/:taskId", requireBusinessRole("MEMBER"), async (req, res) => {
  const data = parsePatch(taskInput, req.body);
  // Scope by businessId too, so a task id from another tenant can't be touched.
  const existing = await prisma.task.findFirst({ where: { id: String(req.params.taskId), businessId: req.membership!.businessId } });
  if (!existing) throw notFound("Task not found");
  const completedAt = data.status === undefined ? undefined : data.status === "DONE" ? existing.completedAt ?? new Date() : null;
  const task = await prisma.task.update({ where: { id: existing.id }, data: { ...data, completedAt }, select });
  res.json({ task });
});

tasksRouter.delete("/businesses/:businessId/tasks/:taskId", requireBusinessRole("MEMBER"), async (req, res) => {
  const { count } = await prisma.task.deleteMany({ where: { id: String(req.params.taskId), businessId: req.membership!.businessId } });
  if (!count) throw notFound("Task not found");
  await audit(req, "task.delete", { businessId: req.membership!.businessId, targetType: "task", targetId: String(req.params.taskId) });
  res.json({ ok: true });
});
