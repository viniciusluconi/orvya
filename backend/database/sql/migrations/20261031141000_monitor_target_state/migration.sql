-- The initial load belongs to each registration, even when another registration shares its CNJ.
ALTER TABLE "MonitoringTarget" ADD COLUMN "initialized" BOOLEAN NOT NULL DEFAULT false;
