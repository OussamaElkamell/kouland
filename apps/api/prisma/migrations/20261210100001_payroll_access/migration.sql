-- Pay moves from the HR area to the new Payroll area. Everyone who had HR access keeps seeing pay at the same level,
-- so nothing changes for them until an administrator narrows it. (Separate migration: a new enum value can only be
-- used once the migration that adds it is committed.)
INSERT INTO "member_permissions" ("memberId", "area", "level")
SELECT "memberId", 'PAYROLL', "level" FROM "member_permissions" WHERE "area" = 'HR'
ON CONFLICT DO NOTHING;
