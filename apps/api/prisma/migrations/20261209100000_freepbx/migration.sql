-- FreePBX: each account's extension (and its encrypted SIP password), and each number's platform-menu recording.
ALTER TABLE "users" ADD COLUMN "sipExtension" TEXT;
ALTER TABLE "users" ADD COLUMN "sipSecretEnc" TEXT;
CREATE UNIQUE INDEX "users_sipExtension_key" ON "users"("sipExtension");

ALTER TABLE "phone_numbers" ADD COLUMN "platformPrompt" TEXT;
