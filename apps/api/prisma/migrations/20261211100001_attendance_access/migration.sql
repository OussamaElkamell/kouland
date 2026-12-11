-- The new Attendance area starts with the access people have on HR; an administrator can change it afterwards.
-- (Separate migration: a new enum value can only be used once the migration that adds it is committed.)
INSERT INTO "member_permissions" ("memberId", "area", "level")
SELECT "memberId", 'ATTENDANCE', "level" FROM "member_permissions" WHERE "area" = 'HR'
ON CONFLICT DO NOTHING;
