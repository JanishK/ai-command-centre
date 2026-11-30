/*
  Warnings:

  - Added the required column `provider` to the `EmailAccount` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "EmailFolder" AS ENUM ('INBOX', 'SENT', 'DRAFTS', 'SPAM', 'OTHER');

-- AlterEnum
ALTER TYPE "IntegrationProvider" ADD VALUE 'DEMO';

-- AlterTable
ALTER TABLE "EmailAccount" ADD COLUMN     "lastSyncAt" TIMESTAMP(3),
ADD COLUMN     "provider" "IntegrationProvider" NOT NULL,
ADD COLUMN     "syncCursor" TEXT,
ADD COLUMN     "syncError" TEXT;

-- AlterTable
ALTER TABLE "EmailThread" ADD COLUMN     "aiAnalysedAt" TIMESTAMP(3),
ADD COLUMN     "aiAnalysis" JSONB,
ADD COLUMN     "folder" "EmailFolder" NOT NULL DEFAULT 'INBOX',
ADD COLUMN     "injectionSuspected" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isArchived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "participants" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "phishingSignals" JSONB;

-- AlterTable
ALTER TABLE "Integration" ADD COLUMN     "connectedById" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "ccAddresses" TEXT,
ADD COLUMN     "fromName" TEXT,
ADD COLUMN     "internetMessageId" TEXT;

-- AlterTable
ALTER TABLE "PendingApproval" ADD COLUMN     "emailThreadId" TEXT,
ADD COLUMN     "providerDraftId" TEXT;

-- CreateTable
CREATE TABLE "OAuthState" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "purpose" TEXT NOT NULL,
    "emailAccountId" TEXT,
    "codeVerifierEnc" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OAuthState_stateHash_key" ON "OAuthState"("stateHash");

-- CreateIndex
CREATE INDEX "OAuthState_userId_idx" ON "OAuthState"("userId");

-- CreateIndex
CREATE INDEX "PendingApproval_emailThreadId_idx" ON "PendingApproval"("emailThreadId");
