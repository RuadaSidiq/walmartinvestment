-- Whether a second administrator is needed is now a setting, so the server decides (needsSecond in settings.ts).
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_check;
