BEGIN;
SET LOCAL search_path TO public;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

-- CreateEnum
CREATE TYPE "streaming_platform" AS ENUM ('spotify', 'soundcloud');

-- CreateEnum
CREATE TYPE "release_kind" AS ENUM ('album', 'ep', 'single');

-- CreateEnum
CREATE TYPE "release_edition" AS ENUM ('standard', 'deluxe', 'reissue', 'other');

-- CreateEnum
CREATE TYPE "chart_subject" AS ENUM ('track', 'release_family');

-- CreateEnum
CREATE TYPE "chart_cadence" AS ENUM ('daily');

-- CreateTable
CREATE TABLE "artists" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "biography" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "artists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artist_social_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "artist_id" UUID NOT NULL,
    "platform" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "url" TEXT,

    CONSTRAINT "artist_social_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "isrc" TEXT,
    "related_track_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "tracks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "track_artist_credits" (
    "track_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "artist_id" UUID NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "track_artist_credits_pkey" PRIMARY KEY ("track_id","position")
);

-- CreateTable
CREATE TABLE "release_families" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "release_families_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "releases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "release_kind" NOT NULL,
    "edition" "release_edition" NOT NULL DEFAULT 'standard',
    "release_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_artist_credits" (
    "release_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "artist_id" UUID NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "release_artist_credits_pkey" PRIMARY KEY ("release_id","position")
);

-- CreateTable
CREATE TABLE "release_tracks" (
    "release_id" UUID NOT NULL,
    "disc_number" INTEGER NOT NULL,
    "track_number" INTEGER NOT NULL,
    "track_id" UUID NOT NULL,

    CONSTRAINT "release_tracks_pkey" PRIMARY KEY ("release_id","disc_number","track_number")
);

-- CreateTable
CREATE TABLE "platform_recordings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "platform" "streaming_platform" NOT NULL,
    "external_id" TEXT NOT NULL,
    "url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "platform_recordings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "track_recording_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "track_id" UUID NOT NULL,
    "recording_id" UUID NOT NULL,
    "platform" "streaming_platform" NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "track_recording_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_calendars" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" TEXT NOT NULL,

    CONSTRAINT "chart_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_definitions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subject" "chart_subject" NOT NULL,
    "cadence" "chart_cadence" NOT NULL DEFAULT 'daily',
    "rank_limit" INTEGER NOT NULL,
    "calendar_id" UUID NOT NULL,

    CONSTRAINT "chart_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "methodology_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "calendar_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "time_zone" TEXT NOT NULL,
    "cutoff_local_time" TIME(0) NOT NULL,
    "observation_tolerance_minutes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMPTZ(3),

    CONSTRAINT "methodology_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "artists_slug_key" ON "artists"("slug");

-- CreateIndex
CREATE INDEX "artist_social_profiles_artist_id_idx" ON "artist_social_profiles"("artist_id");

-- CreateIndex
CREATE UNIQUE INDEX "artist_social_profiles_platform_handle_key" ON "artist_social_profiles"("platform", "handle");

-- CreateIndex
CREATE UNIQUE INDEX "tracks_slug_key" ON "tracks"("slug");

-- CreateIndex
CREATE INDEX "tracks_isrc_idx" ON "tracks"("isrc");

-- CreateIndex
CREATE INDEX "tracks_related_track_id_idx" ON "tracks"("related_track_id");

-- CreateIndex
CREATE INDEX "track_artist_credits_artist_id_idx" ON "track_artist_credits"("artist_id");

-- CreateIndex
CREATE UNIQUE INDEX "release_families_slug_key" ON "release_families"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "releases_slug_key" ON "releases"("slug");

-- CreateIndex
CREATE INDEX "releases_family_id_release_date_idx" ON "releases"("family_id", "release_date");

-- CreateIndex
CREATE INDEX "release_artist_credits_artist_id_idx" ON "release_artist_credits"("artist_id");

-- CreateIndex
CREATE INDEX "release_tracks_track_id_idx" ON "release_tracks"("track_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_recordings_platform_external_id_key" ON "platform_recordings"("platform", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_recordings_id_platform_key" ON "platform_recordings"("id", "platform");

-- CreateIndex
CREATE INDEX "track_recording_assignments_recording_id_platform_idx" ON "track_recording_assignments"("recording_id", "platform");

-- CreateIndex
CREATE INDEX "track_recording_assignments_track_id_platform_effective_fro_idx" ON "track_recording_assignments"("track_id", "platform", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "chart_calendars_key_key" ON "chart_calendars"("key");

-- CreateIndex
CREATE UNIQUE INDEX "chart_definitions_key_key" ON "chart_definitions"("key");

-- CreateIndex
CREATE INDEX "chart_definitions_calendar_id_idx" ON "chart_definitions"("calendar_id");

-- CreateIndex
CREATE UNIQUE INDEX "methodology_versions_calendar_id_version_key" ON "methodology_versions"("calendar_id", "version");

-- AddForeignKey
ALTER TABLE "artist_social_profiles" ADD CONSTRAINT "artist_social_profiles_artist_id_fkey" FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_related_track_id_fkey" FOREIGN KEY ("related_track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_artist_credits" ADD CONSTRAINT "track_artist_credits_track_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_artist_credits" ADD CONSTRAINT "track_artist_credits_artist_id_fkey" FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "release_families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_artist_credits" ADD CONSTRAINT "release_artist_credits_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_artist_credits" ADD CONSTRAINT "release_artist_credits_artist_id_fkey" FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_tracks" ADD CONSTRAINT "release_tracks_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_tracks" ADD CONSTRAINT "release_tracks_track_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_recording_assignments" ADD CONSTRAINT "track_recording_assignments_track_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "track_recording_assignments" ADD CONSTRAINT "track_recording_assignments_recording_id_platform_fkey" FOREIGN KEY ("recording_id", "platform") REFERENCES "platform_recordings"("id", "platform") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chart_definitions" ADD CONSTRAINT "chart_definitions_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "chart_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "methodology_versions" ADD CONSTRAINT "methodology_versions_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "chart_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Database constraints not expressible in the Prisma schema.
ALTER TABLE "artists"
  ADD CONSTRAINT "artists_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "artists_display_name_present" CHECK ("display_name" ~ '[^[:space:]]');

ALTER TABLE "artist_social_profiles"
  ADD CONSTRAINT "artist_social_profiles_platform_format" CHECK ("platform" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "artist_social_profiles_handle_present" CHECK ("handle" ~ '[^[:space:]]');

ALTER TABLE "tracks"
  ADD CONSTRAINT "tracks_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "tracks_title_present" CHECK ("title" ~ '[^[:space:]]'),
  ADD CONSTRAINT "tracks_cannot_reference_self" CHECK ("id" <> "related_track_id");

ALTER TABLE "track_artist_credits"
  ADD CONSTRAINT "track_artist_credits_position_positive" CHECK ("position" > 0),
  ADD CONSTRAINT "track_artist_credits_role_present" CHECK ("role" ~ '[^[:space:]]');

ALTER TABLE "release_families"
  ADD CONSTRAINT "release_families_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "release_families_title_present" CHECK ("title" ~ '[^[:space:]]');

ALTER TABLE "releases"
  ADD CONSTRAINT "releases_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "releases_title_present" CHECK ("title" ~ '[^[:space:]]');

ALTER TABLE "release_artist_credits"
  ADD CONSTRAINT "release_artist_credits_position_positive" CHECK ("position" > 0),
  ADD CONSTRAINT "release_artist_credits_role_present" CHECK ("role" ~ '[^[:space:]]');

ALTER TABLE "release_tracks"
  ADD CONSTRAINT "release_tracks_disc_number_positive" CHECK ("disc_number" > 0),
  ADD CONSTRAINT "release_tracks_track_number_positive" CHECK ("track_number" > 0);

ALTER TABLE "platform_recordings"
  ADD CONSTRAINT "platform_recordings_external_id_format"
    CHECK ("external_id" <> '' AND "external_id" !~ '[[:space:]]');

ALTER TABLE "track_recording_assignments"
  ADD CONSTRAINT "track_recording_assignments_effective_window"
    CHECK ("effective_until" IS NULL OR "effective_until" > "effective_from"),
  ADD CONSTRAINT "track_recording_assignments_recording_no_overlap"
    EXCLUDE USING gist (
      "recording_id" WITH =,
      daterange("effective_from", "effective_until", '[)') WITH &&
    ),
  ADD CONSTRAINT "track_recording_assignments_primary_no_overlap"
    EXCLUDE USING gist (
      "track_id" WITH =,
      "platform" WITH =,
      daterange("effective_from", "effective_until", '[)') WITH &&
    ) WHERE ("is_primary");

ALTER TABLE "chart_calendars"
  ADD CONSTRAINT "chart_calendars_key_format" CHECK ("key" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE "chart_definitions"
  ADD CONSTRAINT "chart_definitions_key_format" CHECK ("key" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "chart_definitions_name_present" CHECK ("name" ~ '[^[:space:]]'),
  ADD CONSTRAINT "chart_definitions_rank_limit_positive" CHECK ("rank_limit" > 0);

ALTER TABLE "methodology_versions"
  ADD CONSTRAINT "methodology_versions_version_positive" CHECK ("version" > 0),
  ADD CONSTRAINT "methodology_versions_time_zone_present" CHECK ("time_zone" ~ '[^[:space:]]'),
  ADD CONSTRAINT "methodology_versions_cutoff_within_date" CHECK ("cutoff_local_time" < TIME '24:00'),
  ADD CONSTRAINT "methodology_versions_tolerance_within_day"
    CHECK ("observation_tolerance_minutes" BETWEEN 1 AND 1439),
  ADD CONSTRAINT "methodology_versions_approval_order" CHECK ("approved_at" >= "created_at");

CREATE FUNCTION "guard_methodology_version"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'Approved methodology versions are immutable' USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW.approved_at IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_timezone_names WHERE name = NEW.time_zone
  ) THEN
    RAISE EXCEPTION 'Approved methodology requires a PostgreSQL time zone name' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "guard_methodology_version"
BEFORE INSERT OR UPDATE OR DELETE ON "methodology_versions"
FOR EACH ROW EXECUTE FUNCTION "guard_methodology_version"();

-- Stable identities only. The owner approves chart policy in a separate operation.
WITH calendar AS (
  INSERT INTO "chart_calendars" ("key") VALUES ('ender-daily') RETURNING "id"
)
INSERT INTO "chart_definitions" ("key", "name", "subject", "rank_limit", "calendar_id")
SELECT definition.key, definition.name, definition.subject, definition.rank_limit, calendar.id
FROM calendar
CROSS JOIN (VALUES
  ('ender-hot-100', 'Ender Hot 100', 'track'::"chart_subject", 100),
  ('ender-200', 'Ender 200', 'release_family'::"chart_subject", 200)
) AS definition (key, name, subject, rank_limit);

COMMIT;
