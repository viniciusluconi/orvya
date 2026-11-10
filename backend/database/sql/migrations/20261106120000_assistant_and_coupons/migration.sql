-- Cupons de assinatura e assistente de IA do site. Tabelas de plataforma: o acesso do runtime de
-- escritório é revogado em prisma/sql/rls.sql, aplicado logo após esta migração.

CREATE TYPE "CouponDiscountType" AS ENUM ('PERCENT', 'FIXED');

CREATE TYPE "AssistantConversationStatus" AS ENUM ('ACTIVE', 'HANDOFF', 'CLOSED');

CREATE TYPE "AssistantMessageRole" AS ENUM ('USER', 'ASSISTANT', 'EVENT');

CREATE TYPE "AssistantActionStatus" AS ENUM ('PENDING', 'EXECUTED', 'REJECTED', 'FAILED', 'EXPIRED');

CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "discountType" "CouponDiscountType" NOT NULL,
    "discountValue" DECIMAL(14,2) NOT NULL,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "maxRedemptions" INTEGER,
    "redeemedCount" INTEGER NOT NULL DEFAULT 0,
    "planCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cycles" "RecurrenceCycle"[] DEFAULT ARRAY[]::"RecurrenceCycle"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assistantEnabled" BOOLEAN NOT NULL DEFAULT false,
    "assistantGuidance" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planCode" TEXT NOT NULL,
    "cycle" "RecurrenceCycle" NOT NULL,
    "originalValue" DECIMAL(14,2) NOT NULL,
    "discountValue" DECIMAL(14,2) NOT NULL,
    "finalValue" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "CouponRedemption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AssistantConversation" (
    "id" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "status" "AssistantConversationStatus" NOT NULL DEFAULT 'ACTIVE',
    "page" TEXT,
    "ipHash" TEXT,
    "verifiedEmail" TEXT,
    "verifiedUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantConversation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AssistantMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" "AssistantMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "metadata" JSONB,
    "model" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AssistantActionRequest" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "status" "AssistantActionStatus" NOT NULL DEFAULT 'PENDING',
    "targetEmail" TEXT,
    "targetUserId" TEXT,
    "payload" JSONB,
    "summary" TEXT,
    "resultCode" TEXT,
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantActionRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AssistantKnowledgeArticle" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceRef" TEXT,
    "title" TEXT NOT NULL,
    "category" TEXT,
    "url" TEXT,
    "body" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssistantKnowledgeArticle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

CREATE INDEX "Coupon_isActive_assistantEnabled_idx" ON "Coupon"("isActive", "assistantEnabled");

CREATE INDEX "CouponRedemption_tenantId_idx" ON "CouponRedemption"("tenantId");

CREATE UNIQUE INDEX "CouponRedemption_couponId_tenantId_key" ON "CouponRedemption"("couponId", "tenantId");

CREATE UNIQUE INDEX "AssistantConversation_accessHash_key" ON "AssistantConversation"("accessHash");

CREATE INDEX "AssistantConversation_lastMessageAt_idx" ON "AssistantConversation"("lastMessageAt");

CREATE INDEX "AssistantConversation_createdAt_idx" ON "AssistantConversation"("createdAt");

CREATE INDEX "AssistantMessage_conversationId_createdAt_idx" ON "AssistantMessage"("conversationId", "createdAt");

CREATE INDEX "AssistantActionRequest_status_createdAt_idx" ON "AssistantActionRequest"("status", "createdAt");

CREATE INDEX "AssistantActionRequest_conversationId_idx" ON "AssistantActionRequest"("conversationId");

CREATE INDEX "AssistantActionRequest_action_targetEmail_createdAt_idx" ON "AssistantActionRequest"("action", "targetEmail", "createdAt");

CREATE UNIQUE INDEX "AssistantKnowledgeArticle_sourceRef_key" ON "AssistantKnowledgeArticle"("sourceRef");

CREATE INDEX "AssistantKnowledgeArticle_isActive_idx" ON "AssistantKnowledgeArticle"("isActive");

ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AssistantMessage" ADD CONSTRAINT "AssistantMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AssistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AssistantActionRequest" ADD CONSTRAINT "AssistantActionRequest_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AssistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
