CREATE TABLE "ModelProviderConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "encryptedConfig" TEXT NOT NULL,
    "defaultModel" TEXT NOT NULL,
    "monthlyBudgetUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "monthUsageUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "usageMonth" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModelProviderConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ModelProviderConnection_userId_provider_key"
ON "ModelProviderConnection"("userId", "provider");

CREATE INDEX "ModelProviderConnection_userId_idx"
ON "ModelProviderConnection"("userId");

ALTER TABLE "ModelProviderConnection"
ADD CONSTRAINT "ModelProviderConnection_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
