
CREATE TYPE "goal_type" AS ENUM ('followers', 'posts', 'engagement', 'views', 'revenue');
CREATE TYPE "goal_status" AS ENUM ('active', 'achieved', 'expired', 'paused');
CREATE TYPE "referral_status" AS ENUM ('pending', 'completed', 'rewarded');
CREATE TYPE "voice_status" AS ENUM ('uploaded', 'transcribing', 'transcribed', 'generating', 'completed');
CREATE TYPE "interview_status" AS ENUM ('in_progress', 'completed', 'generating');

CREATE TABLE "goals" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "type" "goal_type" NOT NULL,
  "platform" "platform",
  "target_value" INTEGER NOT NULL,
  "current_value" INTEGER DEFAULT 0,
  "deadline" TIMESTAMP,
  "status" "goal_status" NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE "referrals" (
  "id" SERIAL PRIMARY KEY,
  "referrer_user_id" BIGINT NOT NULL,
  "referred_user_id" BIGINT,
  "referral_code" VARCHAR(50) NOT NULL UNIQUE,
  "status" "referral_status" NOT NULL DEFAULT 'pending',
  "credits_earned" INTEGER DEFAULT 0,
  "dollar_value" VARCHAR(20) DEFAULT '$0.00',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "completed_at" TIMESTAMP
);

CREATE TABLE "voice_notes" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "title" VARCHAR(255),
  "audio_url" VARCHAR(1000),
  "transcription" TEXT,
  "segments" JSONB,
  "language" VARCHAR(10),
  "duration" INTEGER,
  "generated_scripts" JSONB,
  "status" "voice_status" NOT NULL DEFAULT 'uploaded',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE "interview_sessions" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "topic" VARCHAR(255),
  "niche" VARCHAR(255),
  "platform" "platform",
  "questions" JSONB,
  "answers" JSONB,
  "generated_content" JSONB,
  "status" "interview_status" NOT NULL DEFAULT 'in_progress',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE "coaching_insights" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "week_start" TIMESTAMP NOT NULL,
  "week_end" TIMESTAMP NOT NULL,
  "posts_created" INTEGER DEFAULT 0,
  "posts_published" INTEGER DEFAULT 0,
  "total_views" INTEGER DEFAULT 0,
  "total_engagements" INTEGER DEFAULT 0,
  "top_performing_post" JSONB,
  "growth_rate" VARCHAR(20),
  "insights" JSONB,
  "recommendations" JSONB,
  "next_week_goals" JSONB,
  "sent_at" TIMESTAMP,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE "goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "referrals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "voice_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "coaching_insights" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "allow_all_goals" ON "goals" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_referrals" ON "referrals" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_voice_notes" ON "voice_notes" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_interview" ON "interview_sessions" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_coaching" ON "coaching_insights" FOR ALL USING (true) WITH CHECK (true);
