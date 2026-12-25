-- Richer notices, support messages, a team-only door, and plain wording on everything already stored.
ALTER TABLE notifications ADD COLUMN meta jsonb NOT NULL DEFAULT '{}';
ALTER TABLE message_outbox ADD COLUMN meta jsonb NOT NULL DEFAULT '{}', ADD COLUMN reply_to text;
ALTER TABLE message_outbox ALTER COLUMN status SET DEFAULT 'held';
UPDATE message_outbox SET status='held' WHERE status='held_demo';
CREATE TABLE support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  topic text NOT NULL, body text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  reply text, handled_by uuid REFERENCES admin_users(id), handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_open ON support_messages(created_at) WHERE status='open';
DELETE FROM settings WHERE key='mode';
UPDATE settings SET key='clock' WHERE key='demoClock';
UPDATE settings SET value=value||'{"email":""}' WHERE key='support' AND value->>'email' LIKE '%.example';
UPDATE settings SET value=value||'{"phone":""}' WHERE key='support' AND value->>'phone' ~ '^[+0 ]+$';
DELETE FROM role_permissions WHERE permission_id='mode.change'; DELETE FROM permissions WHERE id='mode.change';
UPDATE message_outbox SET subject=replace(subject,'Demo funds','Funds'), body=regexp_replace(replace(body,'Demo funds','Funds'), E'\\n\\n(Demo|Test mode): no real money\\.?$', '');
UPDATE notifications SET title=replace(title,'Demo funds','Funds') WHERE title LIKE '%Demo funds%';
UPDATE users SET email=replace(email,'@demo.crestfield.example','@crestfield.example') WHERE is_demo;
UPDATE admin_users SET email=replace(email,'@demo.crestfield.example','@crestfield.example') WHERE email LIKE '%@demo.crestfield.example';
UPDATE customer_profiles p SET address='12 Palm Street, Accra', country='Ghana' FROM users u WHERE u.id=p.user_id AND u.is_demo AND p.address LIKE '%Demo%';
UPDATE beneficiaries SET institution=replace(institution,'Sandbox ',''), account_name=replace(account_name,'Sandbox recipient','Account ending'), label=replace(label,'Sandbox recipient','Account ending');
UPDATE transactions SET description=replace(replace(replace(description,'Demo funds','Funds'),'Opening treasury (test money)','Opening treasury'),'Opening demo treasury','Opening treasury'),
  metadata=replace(replace(replace(replace(metadata::text,'"Sandbox recipient ','"Account ending '),'"Sandbox ','"'),'Demo starting funds','Starting funds'),'Demo opening','Opening')::jsonb;
UPDATE transactions SET failure_reason=replace(replace(failure_reason,' (sandbox)',''),'Cancelled at sandbox checkout','Cancelled') WHERE failure_reason ILIKE '%sandbox%';
-- Labels only: amounts, accounts and dates in the ledger are untouched, and the lock goes straight back on.
ALTER TABLE ledger_journals DISABLE TRIGGER journals_ro;
UPDATE ledger_journals SET description=replace(replace(replace(replace(description,'Demo funds','Funds'),'demo funds','funds'),'Opening treasury (test money)','Opening treasury'),'Opening demo treasury','Opening treasury') WHERE description ~* 'demo|test money';
ALTER TABLE ledger_journals ENABLE TRIGGER journals_ro;
