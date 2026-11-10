CREATE TYPE "UserGender" AS ENUM ('MALE', 'FEMALE');
ALTER TABLE "User" ADD COLUMN "gender" "UserGender";
