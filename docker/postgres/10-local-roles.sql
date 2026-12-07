\set ON_ERROR_STOP on
\getenv migrator_password POSTGRES_MIGRATOR_PASSWORD
\getenv app_password POSTGRES_APP_PASSWORD

CREATE ROLE endercharts_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE endercharts_app LOGIN PASSWORD :'app_password';
REVOKE CONNECT, TEMPORARY ON DATABASE endercharts FROM PUBLIC;
GRANT CONNECT ON DATABASE endercharts TO endercharts_migrator, endercharts_app;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO endercharts_migrator;
GRANT USAGE ON SCHEMA public TO endercharts_app;
ALTER ROLE endercharts_app IN DATABASE endercharts SET statement_timeout = '3s';
