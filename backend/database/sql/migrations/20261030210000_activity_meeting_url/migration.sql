-- Link da sala virtual de eventos e audiências com modalidade Virtual ou Híbrida.
ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "meetingUrl" TEXT;
