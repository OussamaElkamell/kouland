-- Existing accounts keep what they had: until now emails followed the Customers access (view to read, edit to
-- send). Employees cannot have MANAGE.
INSERT INTO "user_permissions" ("userId", "area", "level")
SELECT "userId", 'EMAILS', "level"
FROM "user_permissions"
WHERE "area" = 'CUSTOMERS'
ON CONFLICT ("userId", "area") DO NOTHING;
