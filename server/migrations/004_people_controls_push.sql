-- Profile pictures, finding people, per-account controls and phone notifications.
ALTER TABLE customer_profiles
  ADD COLUMN photo text,                                -- a path on this site, never an outside address
  ADD COLUMN discoverable boolean NOT NULL DEFAULT true,
  ADD COLUMN limit_overrides jsonb NOT NULL DEFAULT '{}', -- sendsPerDay, withdrawTx, withdrawDaily, maxBalance
  ADD COLUMN restrictions text[] NOT NULL DEFAULT '{}' CHECK (restrictions <@ ARRAY['send','receive','withdraw','deposit','invest']);
CREATE INDEX customer_first_name ON customer_profiles (lower(first_name) text_pattern_ops);
CREATE TABLE customer_notes (
  id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), admin_id uuid NOT NULL REFERENCES admin_users(id),
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_notes_user ON customer_notes (user_id, id DESC);
CREATE TABLE push_keys (id int PRIMARY KEY CHECK (id=1), public_key text NOT NULL, private_key_enc text NOT NULL);
CREATE TABLE push_subscriptions (
  id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL, auth text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
ALTER TABLE notifications ADD COLUMN push_pending boolean NOT NULL DEFAULT false;
CREATE INDEX notifications_push ON notifications (id) WHERE push_pending;
-- Drawn portraits for the sample people already in the database.
UPDATE customer_profiles p SET photo='/people/' || split_part(u.email,'@',1) || '.svg'
  FROM users u WHERE u.id=p.user_id AND u.is_demo AND u.email IN ('ama@demo.crestfield.example','kofi@demo.crestfield.example','lena@demo.crestfield.example','tunde@demo.crestfield.example','grace@demo.crestfield.example','marcus@demo.crestfield.example','priya@demo.crestfield.example','yaw@demo.crestfield.example');
