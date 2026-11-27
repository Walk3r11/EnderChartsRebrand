BEGIN;
SET LOCAL search_path TO public;

ALTER TABLE artists
  ADD COLUMN artwork_ref text,
  ADD CONSTRAINT artists_artwork_ref_supported CHECK (artwork_ref IS NULL OR artwork_ref = 'fictional-placeholder');

ALTER TABLE tracks
  ADD COLUMN release_date date,
  ADD COLUMN explicit boolean,
  ADD COLUMN artwork_ref text,
  ADD CONSTRAINT tracks_artwork_ref_supported CHECK (artwork_ref IS NULL OR artwork_ref = 'fictional-placeholder');

ALTER TABLE releases
  ADD COLUMN spotify_url text,
  ADD COLUMN soundcloud_url text,
  ADD COLUMN artwork_ref text,
  ADD CONSTRAINT releases_artwork_ref_supported CHECK (artwork_ref IS NULL OR artwork_ref = 'fictional-placeholder');

CREATE INDEX artists_display_name_id_idx ON artists (display_name, id);
CREATE INDEX tracks_title_id_idx ON tracks (title, id);
CREATE INDEX releases_title_id_idx ON releases (title, id);
CREATE INDEX release_families_title_id_idx ON release_families (title, id);

COMMIT;
