-- AlterTable
ALTER TABLE "customer" ADD COLUMN     "sessionsRevokedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "staff_user" ADD COLUMN     "sessionsRevokedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "maintenance_notice" (
    "id" SERIAL NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "message" VARCHAR(300) NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "actualStart" TIMESTAMP(3),
    "actualEnd" TIMESTAMP(3),

    CONSTRAINT "maintenance_notice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "maintenance_notice_endsAt_idx" ON "maintenance_notice"("endsAt");

-- AddForeignKey
ALTER TABLE "maintenance_notice" ADD CONSTRAINT "maintenance_notice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "staff_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
