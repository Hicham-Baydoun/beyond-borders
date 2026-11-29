-- AlterEnum
ALTER TYPE "StaffRole" ADD VALUE 'SUPER_ADMIN';

-- AlterTable
ALTER TABLE "staff_user" ADD COLUMN     "branchId" INTEGER;

-- CreateTable
CREATE TABLE "branch" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_name_key" ON "branch"("name");

-- CreateIndex
CREATE INDEX "staff_user_branchId_idx" ON "staff_user"("branchId");

-- AddForeignKey
ALTER TABLE "staff_user" ADD CONSTRAINT "staff_user_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing staff move to a "Head office" branch, so every agent and administrator has a branch.
-- Nobody is promoted here: run `npm run make-super-admin -w server -- <email>` once after deploy.
INSERT INTO "branch" ("name", "city", "updatedAt")
SELECT 'Head office', 'Beirut', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "staff_user");

UPDATE "staff_user" SET "branchId" = (SELECT "id" FROM "branch" WHERE "name" = 'Head office')
WHERE "branchId" IS NULL;
