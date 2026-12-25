-- The profile no longer asks for a document or a number, and the sample people leave name search.
ALTER TABLE kyc_records ALTER COLUMN document_number_enc DROP NOT NULL;
UPDATE customer_profiles p SET discoverable=false FROM users u WHERE u.id=p.user_id AND u.is_demo;
UPDATE ledger_accounts SET name='Cash and settlement' WHERE code='1000';
UPDATE ledger_accounts SET name='Treasury' WHERE code='3000';
