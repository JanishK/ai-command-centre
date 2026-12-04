import { z } from "zod";

// What the Shorts Factory computer may send. Everything here is UNTRUSTED: it comes
// from a script on someone's computer, so every field is typed, trimmed and capped,
// unknown fields are dropped, and the React UI renders it as plain text only.
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => z.string().trim().max(max).optional().nullable();
const id = z.number().int().positive().max(2_147_483_647);
const count = z.number().int().min(0).max(1_000_000_000);
const optNum = z.number().finite().optional().nullable();

export const snapshotSchema = z.object({
  version: z.literal(1),
  generatedAt: z.iso.datetime({ offset: true }),
  healthy: z.boolean(),
  stats: z
    .object({
      videosGenerated: count.optional().nullable(),
      videosPublished: count.optional().nullable(),
      awaitingApproval: count.optional().nullable(),
      ideasProposed: count.optional().nullable(),
      totalViews: count.optional().nullable(),
      subscribersGained: z.number().int().min(-1_000_000_000).max(1_000_000_000).optional().nullable(),
      avgPctViewed: optNum,
    })
    .default({}),
  channels: z.array(z.object({ name: text(120), connected: z.boolean(), uploadsLeftToday: count.optional().nullable() })).max(10).default([]),
  awaiting: z
    .array(
      z.object({
        id,
        title: text(300),
        description: optText(600),
        durationS: optNum,
        qcScore: optNum,
        channel: optText(120),
        createdAt: optText(40),
      }),
    )
    .max(20)
    .default([]),
  ideas: z.array(z.object({ id, title: text(300), score: optNum, angle: optText(400) })).max(15).default([]),
  runs: z
    .array(z.object({ id, kind: text(30), status: text(30), stage: optText(60), error: optText(300), createdAt: optText(40) }))
    .max(15)
    .default([]),
  alerts: z.array(z.object({ at: text(40), text: text(300) })).max(20).default([]),
  views: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), views: count })).max(60).default([]),
  topVideos: z.array(z.object({ id, title: text(300), views: count })).max(10).default([]),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export const syncSchema = z.object({
  snapshot: snapshotSchema.optional(),
  results: z
    .array(z.object({ id: z.string().min(1).max(40), ok: z.boolean(), message: optText(300) }))
    .max(50)
    .default([]),
});

// Actions the owner can queue from the business page. The computer only runs actions
// from this list, so a stolen sync token can read the queue but never invent actions,
// and a stolen session can only queue these. Publishing needs an admin.
export const ACTIONS = {
  approve_video: { minRole: "ADMIN", target: "awaiting", label: "Approve for publishing" },
  reject_video: { minRole: "MEMBER", target: "awaiting", label: "Reject video" },
  produce_idea: { minRole: "MEMBER", target: "ideas", label: "Make a video from idea" },
  reject_idea: { minRole: "MEMBER", target: "ideas", label: "Reject idea" },
  retry_run: { minRole: "MEMBER", target: "runs", label: "Retry run" },
  cancel_run: { minRole: "MEMBER", target: "runs", label: "Cancel run" },
  run_discovery: { minRole: "MEMBER", target: null, label: "Find new trending topics" },
  refresh_stats: { minRole: "MEMBER", target: null, label: "Refresh YouTube stats" },
} as const;
export type Action = keyof typeof ACTIONS;

export const commandSchema = z.object({
  action: z.enum(Object.keys(ACTIONS) as [Action, ...Action[]]),
  targetId: id.optional(),
  note: optText(300),
});
