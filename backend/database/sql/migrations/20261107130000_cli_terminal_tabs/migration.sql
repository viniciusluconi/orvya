CREATE TABLE "CliTerminal" (
    "userId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closing" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "CliTerminal_pkey" PRIMARY KEY ("userId", "id"),
    CONSTRAINT "CliTerminal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CliTerminal_userId_closedAt_createdAt_idx" ON "CliTerminal"("userId", "closedAt", "createdAt");
