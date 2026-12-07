
-- ═══════════════════════════════════════════════════════════════════════════════
-- REELASSATI — Initial PostgreSQL Schema (for Supabase)
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── Enums ────────────────────────────────────────────────────────────────────
CREATE TYPE "role" AS ENUM ('admin', 'editor', 'client');
CREATE TYPE "subscription" AS ENUM ('free', 'pro', 'agency');
CREATE TYPE "platform" AS ENUM ('tiktok', 'instagram', 'youtube', 'x', 'facebook', 'linkedin', 'pinterest', 'snapchat', 'spotify', 'threads', 'reddit', 'bluesky', 'telegram', 'discord');
CREATE TYPE "status" AS ENUM ('active', 'paused', 'archived');
CREATE TYPE "connection_status" AS ENUM ('connected', 'expired', 'disconnected');
CREATE TYPE "content_type" AS ENUM ('video', 'script', 'image', 'audio', 'template', 'avatar');
CREATE TYPE "content_status" AS ENUM ('draft', 'review', 'approved', 'scheduled', 'published', 'archived');
CREATE TYPE "content_format" AS ENUM ('slideshow', 'wall_of_text', 'hook_demo', 'green_screen', 'ugc', 'meme', 'reel', 'short', 'carousel', 'story');
CREATE TYPE "schedule_status" AS ENUM ('pending', 'processing', 'published', 'failed', 'cancelled');
CREATE TYPE "ai_job_type" AS ENUM ('script_generate', 'video_analyze', 'video_edit', 'avatar_generate', 'caption_generate', 'image_generate', 'voice_synthesize');
CREATE TYPE "ai_job_status" AS ENUM ('queued', 'processing', 'completed', 'failed');
CREATE TYPE "script_status" AS ENUM ('draft', 'review', 'approved', 'archived');
CREATE TYPE "auth_provider" AS ENUM ('local', 'google');

-- ── Users ────────────────────────────────────────────────────────────────────
CREATE TABLE "users" (
  "id" SERIAL PRIMARY KEY,
  "name" VARCHAR(255) NOT NULL,
  "email" VARCHAR(255) NOT NULL UNIQUE,
  "password" VARCHAR(255),
  "google_id" VARCHAR(255) UNIQUE,
  "auth_provider" "auth_provider" NOT NULL DEFAULT 'local',
  "avatar" VARCHAR(500),
  "role" "role" NOT NULL DEFAULT 'editor',
  "subscription" "subscription" NOT NULL DEFAULT 'free',
  "credits" INTEGER NOT NULL DEFAULT 100,
  "language" VARCHAR(10) DEFAULT 'en',
  "timezone" VARCHAR(50) DEFAULT 'Europe/Rome',
  "onboarding_completed" BOOLEAN DEFAULT FALSE,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Clients ──────────────────────────────────────────────────────────────────
CREATE TABLE "clients" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "name" VARCHAR(255) NOT NULL,
  "brand" VARCHAR(255),
  "niche" VARCHAR(255),
  "target_audience" VARCHAR(500),
  "brand_voice" TEXT,
  "guidelines" TEXT,
  "logo" VARCHAR(500),
  "primary_color" VARCHAR(50),
  "secondary_color" VARCHAR(50),
  "fonts" VARCHAR(255),
  "status" "status" NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Platform Connections ─────────────────────────────────────────────────────
CREATE TABLE "platform_connections" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "platform" "platform" NOT NULL,
  "account_name" VARCHAR(255),
  "account_handle" VARCHAR(255),
  "avatar_url" VARCHAR(1000),
  "zernio_account_id" VARCHAR(255),
  "access_token" TEXT,
  "refresh_token" TEXT,
  "expires_at" TIMESTAMP,
  "followers" INTEGER DEFAULT 0,
  "status" "connection_status" NOT NULL DEFAULT 'disconnected',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Content Library ──────────────────────────────────────────────────────────
CREATE TABLE "content_library" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "title" VARCHAR(255) NOT NULL,
  "description" TEXT,
  "type" "content_type" NOT NULL,
  "url" VARCHAR(1000),
  "thumbnail" VARCHAR(1000),
  "tags" JSONB,
  "format" "content_format",
  "duration" INTEGER,
  "status" "content_status" NOT NULL DEFAULT 'draft',
  "metadata" JSONB,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Scripts ──────────────────────────────────────────────────────────────────
CREATE TABLE "scripts" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "title" VARCHAR(255) NOT NULL,
  "hook" TEXT,
  "body" TEXT,
  "cta" TEXT,
  "full_script" TEXT,
  "target_platform" "platform",
  "tone" VARCHAR(50),
  "duration" INTEGER,
  "language" VARCHAR(10),
  "hook_score" INTEGER,
  "ai_generated" BOOLEAN DEFAULT FALSE,
  "status" "script_status" NOT NULL DEFAULT 'draft',
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Templates ────────────────────────────────────────────────────────────────
CREATE TABLE "templates" (
  "id" SERIAL PRIMARY KEY,
  "name" VARCHAR(255) NOT NULL,
  "description" TEXT,
  "niche" VARCHAR(100),
  "structure" JSONB,
  "best_for" VARCHAR(255),
  "performance" VARCHAR(100),
  "usage_count" INTEGER DEFAULT 0,
  "is_active" BOOLEAN DEFAULT TRUE,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Publishing Schedule ──────────────────────────────────────────────────────
CREATE TABLE "publishing_schedule" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "content_id" BIGINT,
  "platform" "platform" NOT NULL,
  "scheduled_at" TIMESTAMP NOT NULL,
  "caption" TEXT,
  "hashtags" TEXT,
  "media_url" VARCHAR(1000),
  "status" "schedule_status" NOT NULL DEFAULT 'pending',
  "zernio_post_id" VARCHAR(255),
  "published_at" TIMESTAMP,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Analytics ────────────────────────────────────────────────────────────────
CREATE TABLE "analytics" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "content_id" BIGINT,
  "platform" "platform" NOT NULL,
  "views" INTEGER DEFAULT 0,
  "likes" INTEGER DEFAULT 0,
  "comments" INTEGER DEFAULT 0,
  "shares" INTEGER DEFAULT 0,
  "impressions" INTEGER DEFAULT 0,
  "engagement_rate" VARCHAR(20),
  "recorded_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Trending Content ─────────────────────────────────────────────────────────
CREATE TABLE "trending_content" (
  "id" SERIAL PRIMARY KEY,
  "title" VARCHAR(255) NOT NULL,
  "description" TEXT,
  "platform" "platform" NOT NULL,
  "niche" VARCHAR(100),
  "format" "content_format",
  "views" INTEGER DEFAULT 0,
  "likes" INTEGER DEFAULT 0,
  "shares" INTEGER DEFAULT 0,
  "viral_score" INTEGER,
  "source_url" VARCHAR(1000),
  "thumbnail_url" VARCHAR(1000),
  "is_active" BOOLEAN DEFAULT TRUE,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── AI Jobs ──────────────────────────────────────────────────────────────────
CREATE TABLE "ai_jobs" (
  "id" SERIAL PRIMARY KEY,
  "user_id" BIGINT NOT NULL,
  "client_id" BIGINT,
  "type" "ai_job_type" NOT NULL,
  "status" "ai_job_status" NOT NULL DEFAULT 'queued',
  "input" JSONB,
  "output" JSONB,
  "credits_used" INTEGER DEFAULT 0,
  "error_message" TEXT,
  "completed_at" TIMESTAMP,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Brand Kits ───────────────────────────────────────────────────────────────
CREATE TABLE "brand_kits" (
  "id" SERIAL PRIMARY KEY,
  "client_id" BIGINT NOT NULL,
  "name" VARCHAR(255) NOT NULL,
  "colors" JSONB,
  "fonts" JSONB,
  "voice_guidelines" TEXT,
  "visual_guidelines" TEXT,
  "is_active" BOOLEAN DEFAULT TRUE,
  "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Enable RLS (Supabase best practice) ──────────────────────────────────────
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_library" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scripts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "publishing_schedule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "analytics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "brand_kits" ENABLE ROW LEVEL SECURITY;

-- ── Create RLS policies (allow all for now — will tighten later) ─────────────
CREATE POLICY "allow_all_users" ON "users" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_clients" ON "clients" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_platform_connections" ON "platform_connections" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_content_library" ON "content_library" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_scripts" ON "scripts" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_publishing_schedule" ON "publishing_schedule" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_analytics" ON "analytics" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_ai_jobs" ON "ai_jobs" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "allow_all_brand_kits" ON "brand_kits" FOR ALL USING (true) WITH CHECK (true);

-- ── Grant permissions ────────────────────────────────────────────────────────
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
