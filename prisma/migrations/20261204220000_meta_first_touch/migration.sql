ALTER TABLE "Order"
  ADD COLUMN "firstTouchLandingPage" TEXT,
  ADD COLUMN "firstTouchUtmSource" TEXT,
  ADD COLUMN "firstTouchUtmMedium" TEXT,
  ADD COLUMN "firstTouchUtmCampaign" TEXT,
  ADD COLUMN "firstTouchUtmContent" TEXT,
  ADD COLUMN "firstTouchMetaFbc" TEXT,
  ADD COLUMN "firstTouchAt" TIMESTAMP(3);
