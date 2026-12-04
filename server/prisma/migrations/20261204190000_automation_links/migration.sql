-- CreateEnum
CREATE TYPE "AutomationCommandStatus" AS ENUM ('QUEUED', 'SENT', 'DONE', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "AutomationLink" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'shorts_factory',
    "tokenHash" TEXT NOT NULL,
    "tokenHint" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotatedAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "snapshot" JSONB,

    CONSTRAINT "AutomationLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationCommand" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "label" TEXT NOT NULL,
    "status" "AutomationCommandStatus" NOT NULL DEFAULT 'QUEUED',
    "resultMessage" TEXT,
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AutomationCommand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AutomationLink_businessId_key" ON "AutomationLink"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationLink_tokenHash_key" ON "AutomationLink"("tokenHash");

-- CreateIndex
CREATE INDEX "AutomationCommand_linkId_status_idx" ON "AutomationCommand"("linkId", "status");

-- CreateIndex
CREATE INDEX "AutomationCommand_businessId_createdAt_idx" ON "AutomationCommand"("businessId", "createdAt");

-- AddForeignKey
ALTER TABLE "AutomationLink" ADD CONSTRAINT "AutomationLink_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationCommand" ADD CONSTRAINT "AutomationCommand_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "AutomationLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

