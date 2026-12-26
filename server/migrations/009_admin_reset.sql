-- Administrators can reset their own password with an emailed code.
ALTER TABLE verification_codes ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE verification_codes ADD COLUMN admin_id uuid REFERENCES admin_users(id);
ALTER TABLE verification_codes ADD CONSTRAINT verification_codes_owner CHECK ((user_id IS NULL) <> (admin_id IS NULL));
CREATE INDEX verification_codes_admin ON verification_codes(admin_id) WHERE admin_id IS NOT NULL;
