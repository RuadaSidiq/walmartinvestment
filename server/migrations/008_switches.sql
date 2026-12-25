-- Every launch choice is a plain switch. Sign-up no longer asks for an invite code, and no bank is connected until someone says so.
UPDATE settings SET value=jsonb_build_object('demo',true,'invite',false,'bank',false,'momo',false,'phone',true,'address',true,'dateOfBirth',true,'ssn',false,'idDocument',false,'code',value->>'code') WHERE key='access';
-- What an identity company needs, encrypted by the server. Only the last four digits can be read back.
ALTER TABLE kyc_records ADD COLUMN ssn_enc text, ADD COLUMN ssn_last4 text CHECK (ssn_last4 ~ '^\d{4}$');
CREATE TABLE identity_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  kyc_id uuid NOT NULL REFERENCES kyc_records(id),
  side text NOT NULL CHECK (side IN ('front','back')),
  data_enc text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_files_user ON identity_files(user_id);
-- Deposits nobody can finish any more. No money was ever added for these.
UPDATE transactions SET status='failed', failure_reason='No bank is connected yet', completed_at=now() WHERE type='deposit' AND status='pending';
UPDATE users u SET phone='+1'||phone WHERE phone ~ '^[2-9]\d{9}$' AND NOT EXISTS (SELECT 1 FROM users x WHERE x.phone='+1'||u.phone);
UPDATE users SET phone='+12025550'||right(phone,3) WHERE is_demo AND phone ~ '^\+0005550\d{3}$';
UPDATE customer_profiles p SET address='12 Palm Street, Washington, DC', country='United States' FROM users u WHERE u.id=p.user_id AND u.is_demo AND p.address='12 Palm Street, Accra';
