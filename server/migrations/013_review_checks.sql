-- What the reviewer marked as correct or wrong when deciding on someone.
ALTER TABLE kyc_records ADD COLUMN checked jsonb NOT NULL DEFAULT '{}';
