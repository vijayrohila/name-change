-- Run after every migration (deploy.sh does), as the owner role: rights on existing tables,
-- and the audit log stays append-only for the app.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO naamsaathi_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO naamsaathi_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM naamsaathi_app;
