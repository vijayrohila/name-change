-- Two database roles (run once as the postgres superuser, after creating the database):
--   naamsaathi_owner: owns the tables; used only by migrations (MIGRATE_DATABASE_URL in .env)
--   naamsaathi_app:   what the API runs as (DATABASE_URL): read and write rows, nothing else.
-- It cannot drop or change tables, and it cannot change or delete audit log rows.
-- Replace the two passwords (long random strings) before running.
CREATE ROLE naamsaathi_owner LOGIN PASSWORD 'CHANGE-ME-OWNER';
CREATE ROLE naamsaathi_app LOGIN PASSWORD 'CHANGE-ME-APP';
ALTER DATABASE naamsaathi OWNER TO naamsaathi_owner;
\connect naamsaathi
-- extensions need the superuser: created here once, so the owner's migrations find them in place
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
ALTER SCHEMA public OWNER TO naamsaathi_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO naamsaathi_app;
-- tables created by later migrations get the same rights
ALTER DEFAULT PRIVILEGES FOR ROLE naamsaathi_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO naamsaathi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE naamsaathi_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO naamsaathi_app;
-- the background queue (pg-boss) keeps its own tables in its own schema, created at first start
GRANT CREATE ON DATABASE naamsaathi TO naamsaathi_app;
