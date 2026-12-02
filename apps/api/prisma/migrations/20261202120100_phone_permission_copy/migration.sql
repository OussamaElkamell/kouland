-- Keeps what every account could do: phone access starts as its customer access (VIEW: see calls and SMS; EDIT
-- and MANAGE: also call and text). A separate migration, because PostgreSQL cannot use a new enum value in the
-- transaction that added it.
INSERT INTO "user_permissions" ("userId", "area", "level")
SELECT "userId", 'PHONE', CASE WHEN "level" = 'MANAGE' THEN 'EDIT'::"AccessLevel" ELSE "level" END
FROM "user_permissions"
WHERE "area" = 'CUSTOMERS'
ON CONFLICT ("userId", "area") DO NOTHING;
