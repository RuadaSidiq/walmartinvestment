-- Something staff ask one customer for. The answer and its file are encrypted.
CREATE TABLE info_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  admin_id uuid NOT NULL REFERENCES admin_users(id),
  title text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','done','cancelled')),
  answer_enc text,
  file_enc text,
  file_kind text CHECK (file_kind IN ('jpg','pdf')),
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  closed_by uuid REFERENCES admin_users(id),
  closed_at timestamptz
);
CREATE INDEX info_requests_user ON info_requests(user_id, created_at DESC);
CREATE INDEX info_requests_status ON info_requests(status, created_at DESC);
