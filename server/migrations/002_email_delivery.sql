-- Messages can now be delivered by an email provider. held_demo rows stay on this server.
ALTER TABLE message_outbox
  ADD COLUMN secret boolean NOT NULL DEFAULT false,
  ADD COLUMN send_key uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN attempts int NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN error text;
CREATE INDEX message_outbox_queue ON message_outbox (next_attempt_at) WHERE status='queued';
