CREATE TABLE "PlatformNotice" (
  "id" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "fontSize" INTEGER NOT NULL DEFAULT 14,
  "textColor" TEXT NOT NULL,
  "backgroundColor" TEXT NOT NULL,
  "icon" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "dismissible" BOOLEAN NOT NULL DEFAULT true,
  "hasButton" BOOLEAN NOT NULL DEFAULT false,
  "buttonText" TEXT NOT NULL DEFAULT '',
  "buttonUrl" TEXT NOT NULL DEFAULT '',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformNotice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformNotice_fontSize_check" CHECK ("fontSize" BETWEEN 12 AND 18)
);
CREATE INDEX "PlatformNotice_enabled_expiresAt_idx" ON "PlatformNotice"("enabled", "expiresAt");

CREATE TABLE "PlatformNoticeDismissal" (
  "noticeId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformNoticeDismissal_pkey" PRIMARY KEY ("noticeId", "userId"),
  CONSTRAINT "PlatformNoticeDismissal_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "PlatformNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlatformNoticeDismissal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PlatformNoticeDismissal_userId_idx" ON "PlatformNoticeDismissal"("userId");
