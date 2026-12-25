-- Sign-up no longer asks for a phone number. Only the last four digits of the made-up SSN are kept.
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE kyc_records ADD COLUMN test_ssn_last4 text CHECK (test_ssn_last4 ~ '^\d{4}$');
