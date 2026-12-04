-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN     "allDay" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "emailAccountId" TEXT,
ADD COLUMN     "htmlLink" TEXT,
ADD COLUMN     "remindedAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "aiSummarisedAt" TIMESTAMP(3),
ADD COLUMN     "aiSummary" JSONB,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "originalName" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "EmailAccount" ADD COLUMN     "calendarError" TEXT,
ADD COLUMN     "calendarSyncedAt" TIMESTAMP(3),
ADD COLUMN     "canReadCalendar" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEvent_emailAccountId_providerEventId_key" ON "CalendarEvent"("emailAccountId", "providerEventId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_storageKey_key" ON "Document"("storageKey");

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_emailAccountId_fkey" FOREIGN KEY ("emailAccountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

