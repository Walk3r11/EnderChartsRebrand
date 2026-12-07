BEGIN;
SET LOCAL search_path TO public;
SET LOCAL lock_timeout TO '5s';

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- Keep the existing ILIKE predicate and pagination order. These indexes only
-- accelerate searches that touch the publicly visible catalogue.
CREATE INDEX artists_public_display_name_trgm_idx
  ON artists USING gin (display_name gin_trgm_ops)
  WHERE archived_at IS NULL AND published_at IS NOT NULL;
CREATE INDEX tracks_public_title_trgm_idx
  ON tracks USING gin (title gin_trgm_ops)
  WHERE archived_at IS NULL AND published_at IS NOT NULL;
CREATE INDEX releases_public_title_trgm_idx
  ON releases USING gin (title gin_trgm_ops)
  WHERE archived_at IS NULL AND published_at IS NOT NULL;

COMMIT;
