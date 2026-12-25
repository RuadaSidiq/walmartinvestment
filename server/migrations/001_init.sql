-- Money is always an integer number of minor units (cents). Rates are basis points.

-- ───────────── Identity ─────────────
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  phone text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  pin_hash text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  totp_secret_enc text,
  totp_enabled boolean NOT NULL DEFAULT false,
  totp_last_step bigint NOT NULL DEFAULT 0,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  failed_pins int NOT NULL DEFAULT 0,
  pin_locked_until timestamptz,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE customer_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  first_name text NOT NULL,
  last_name text NOT NULL,
  date_of_birth date,
  address text, city text, country text,
  account_number text NOT NULL UNIQUE,
  kyc_status text NOT NULL DEFAULT 'none' CHECK (kyc_status IN ('none','pending','approved','rejected')),
  per_tx_limit_override bigint CHECK (per_tx_limit_override >= 0),
  daily_limit_override bigint CHECK (daily_limit_override >= 0)
);
CREATE TABLE kyc_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  document_type text NOT NULL,
  document_number_enc text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reason text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kyc_one_pending ON kyc_records(user_id) WHERE status = 'pending';

CREATE TABLE roles (id text PRIMARY KEY, name text NOT NULL, description text NOT NULL);
CREATE TABLE permissions (id text PRIMARY KEY, description text NOT NULL);
CREATE TABLE role_permissions (
  role_id text REFERENCES roles(id), permission_id text REFERENCES permissions(id),
  PRIMARY KEY (role_id, permission_id)
);
CREATE TABLE admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text NOT NULL,
  role_id text NOT NULL REFERENCES roles(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  totp_secret_enc text,
  totp_enabled boolean NOT NULL DEFAULT false,
  totp_last_step bigint NOT NULL DEFAULT 0,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid REFERENCES users(id),
  admin_id uuid REFERENCES admin_users(id),
  mfa_pending boolean NOT NULL DEFAULT false,
  ip text, user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK ((user_id IS NULL) <> (admin_id IS NULL))
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_admin ON sessions(admin_id);
CREATE TABLE verification_codes (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  purpose text NOT NULL CHECK (purpose IN ('email','phone','reset')),
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE passkeys (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  public_key bytea NOT NULL,
  counter bigint NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE webauthn_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- ───────────── Platform ─────────────
CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
CREATE TABLE media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mime text NOT NULL, data bytea NOT NULL,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  actor_type text NOT NULL CHECK (actor_type IN ('admin','customer','system')),
  actor_id uuid,
  action text NOT NULL,
  entity_type text, entity_id text,
  details jsonb NOT NULL DEFAULT '{}',
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_created ON audit_logs(created_at DESC);
CREATE INDEX audit_entity ON audit_logs(entity_type, entity_id);
CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL, title text NOT NULL, body text NOT NULL, link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, id DESC);
CREATE TABLE notification_templates (kind text PRIMARY KEY, title text NOT NULL, body text NOT NULL, email boolean NOT NULL, sms boolean NOT NULL);
-- Integration point: a real email/SMS adapter drains this table. In the demo nothing leaves it.
CREATE TABLE message_outbox (
  id bigserial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  recipient text NOT NULL, subject text, body text NOT NULL,
  status text NOT NULL DEFAULT 'held_demo',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Investments: catalogue ─────────────
CREATE TABLE investment_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, description text NOT NULL DEFAULT '',
  archived boolean NOT NULL DEFAULT false
);
CREATE TABLE investment_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','paused','unpublished','archived')),
  current_version_id uuid,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE investment_product_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES investment_products(id) ON DELETE CASCADE,
  version int NOT NULL,
  category_id uuid NOT NULL REFERENCES investment_categories(id),
  name text NOT NULL, description text NOT NULL, image_id uuid REFERENCES media(id),
  product_type text NOT NULL CHECK (product_type IN ('fixed_term','monthly_plan','short_term','long_term','project','other')),
  min_amount bigint NOT NULL CHECK (min_amount > 0),
  max_amount bigint NOT NULL,
  capacity bigint NOT NULL CHECK (capacity > 0),
  method text NOT NULL CHECK (method IN ('fixed','percentage','simple','compound')),
  rate_bps int NOT NULL DEFAULT 0 CHECK (rate_bps BETWEEN 0 AND 100000),
  fixed_return bigint NOT NULL DEFAULT 0 CHECK (fixed_return >= 0),
  duration_value int NOT NULL CHECK (duration_value > 0),
  duration_unit text NOT NULL CHECK (duration_unit IN ('days','months')),
  frequency text NOT NULL CHECK (frequency IN ('monthly','quarterly','annual','maturity')),
  start_date date, maturity_date date,
  early_exit_allowed boolean NOT NULL DEFAULT false,
  early_exit_min_days int NOT NULL DEFAULT 0 CHECK (early_exit_min_days >= 0),
  early_exit_fee_bps int NOT NULL DEFAULT 0 CHECK (early_exit_fee_bps BETWEEN 0 AND 10000),
  risk text NOT NULL CHECK (risk IN ('low','moderate','high')),
  terms text NOT NULL,
  requires_approval boolean NOT NULL DEFAULT false,
  auto_payout boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, version),
  CHECK (max_amount >= min_amount)
);
ALTER TABLE investment_products ADD FOREIGN KEY (current_version_id) REFERENCES investment_product_versions(id) DEFERRABLE INITIALLY DEFERRED;

-- ───────────── Ledger (double entry) ─────────────
CREATE TABLE ledger_accounts (
  id bigserial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  normal_side char(1) NOT NULL CHECK (normal_side IN ('D','C')),
  product_id uuid REFERENCES investment_products(id),
  balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0)
);
CREATE TABLE wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id),
  ledger_account_id bigint NOT NULL UNIQUE REFERENCES ledger_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  type text NOT NULL CHECK (type IN ('deposit','withdrawal','transfer_internal','transfer_momo','transfer_bank',
    'treasury_credit','treasury_debit','investment','investment_refund','investment_exit','payout','pool_funding','opening')),
  status text NOT NULL CHECK (status IN ('pending','completed','failed')),
  user_id uuid REFERENCES users(id),
  counterparty_user_id uuid REFERENCES users(id),
  amount bigint NOT NULL CHECK (amount > 0),
  fee bigint NOT NULL DEFAULT 0 CHECK (fee >= 0),
  description text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}',
  provider text, provider_ref text UNIQUE,
  failure_reason text,
  idempotency_key text, request_hash text,
  reconciled_at timestamptz, reconciled_by uuid REFERENCES admin_users(id),
  created_by_admin uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX tx_user ON transactions(user_id, created_at DESC);
CREATE INDEX tx_cp ON transactions(counterparty_user_id, created_at DESC);
CREATE INDEX tx_status ON transactions(status, type, created_at DESC);
CREATE TABLE ledger_journals (
  id bigserial PRIMARY KEY,
  transaction_id uuid REFERENCES transactions(id),
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX journals_tx ON ledger_journals(transaction_id);
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  journal_id bigint NOT NULL REFERENCES ledger_journals(id),
  account_id bigint NOT NULL REFERENCES ledger_accounts(id),
  side char(1) NOT NULL CHECK (side IN ('D','C')),
  amount bigint NOT NULL CHECK (amount > 0),
  balance_after bigint NOT NULL
);
CREATE INDEX entries_account ON ledger_entries(account_id, id DESC);
CREATE INDEX entries_journal ON ledger_entries(journal_id);

-- Balances move only as a side effect of inserting an entry.
CREATE FUNCTION apply_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ledger_accounts SET balance = balance + CASE WHEN normal_side = NEW.side THEN NEW.amount ELSE -NEW.amount END
   WHERE id = NEW.account_id RETURNING balance INTO NEW.balance_after;
  RETURN NEW;
END $$;
CREATE TRIGGER entry_apply BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION apply_entry();

CREATE FUNCTION guard_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.balance <> 0 THEN RAISE EXCEPTION 'ledger accounts must open at zero'; END IF;
  ELSIF NEW.balance <> OLD.balance AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'balances can only change through ledger entries';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER balance_guard BEFORE INSERT OR UPDATE ON ledger_accounts FOR EACH ROW EXECUTE FUNCTION guard_balance();

CREATE FUNCTION check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint; jid bigint;
BEGIN
  IF TG_TABLE_NAME = 'ledger_journals' THEN jid := NEW.id; ELSE jid := NEW.journal_id; END IF;
  SELECT coalesce(sum(amount) FILTER (WHERE side='D'),0), coalesce(sum(amount) FILTER (WHERE side='C'),0)
    INTO d, c FROM ledger_entries WHERE journal_id = jid;
  IF d <> c OR d = 0 THEN RAISE EXCEPTION 'unbalanced journal %: debit % credit %', jid, d, c; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT ON ledger_journals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_balanced();
CREATE CONSTRAINT TRIGGER entry_balanced AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_balanced();

CREATE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER entries_ro BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE TRIGGER journals_ro BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_journals FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE TRIGGER audit_ro BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION append_only();

-- Published terms are frozen: customer contracts point at them.
CREATE FUNCTION freeze_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN RAISE EXCEPTION 'published product versions are immutable'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER version_frozen BEFORE UPDATE OR DELETE ON investment_product_versions FOR EACH ROW EXECUTE FUNCTION freeze_version();

-- ───────────── Money movement support ─────────────
CREATE TABLE beneficiaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  method text NOT NULL CHECK (method IN ('internal','momo','bank')),
  label text NOT NULL, account text NOT NULL, institution text NOT NULL DEFAULT '', account_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, method, account, institution)
);
CREATE TABLE payment_events (
  id text PRIMARY KEY, provider text NOT NULL, payload jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fraud_flags (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  transaction_id uuid REFERENCES transactions(id),
  rule text NOT NULL, detail text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','cleared','confirmed')),
  reviewed_by uuid REFERENCES admin_users(id), review_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Maker/checker queue for large treasury movements.
CREATE TABLE approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('treasury_credit','treasury_debit')),
  payload jsonb NOT NULL,
  reason text NOT NULL,
  reference text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by uuid NOT NULL REFERENCES admin_users(id),
  decided_by uuid REFERENCES admin_users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

-- ───────────── Investments: contracts ─────────────
CREATE TABLE investments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id),
  product_id uuid NOT NULL REFERENCES investment_products(id),
  version_id uuid NOT NULL REFERENCES investment_product_versions(id),
  principal bigint NOT NULL CHECK (principal > 0),
  projected_return bigint NOT NULL CHECK (projected_return >= 0),
  accrued_return bigint NOT NULL DEFAULT 0,
  paid_return bigint NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('pending_approval','active','matured','completed','exited','rejected')),
  start_date date, maturity_date date,
  terms_accepted_at timestamptz NOT NULL,
  status_note text,
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE INDEX inv_user ON investments(user_id);
CREATE INDEX inv_product ON investments(product_id, status);
CREATE TABLE investment_schedules (
  id bigserial PRIMARY KEY,
  investment_id uuid NOT NULL REFERENCES investments(id),
  seq int NOT NULL,
  period_start date NOT NULL, due_date date NOT NULL,
  return_amount bigint NOT NULL CHECK (return_amount >= 0),
  principal_amount bigint NOT NULL CHECK (principal_amount >= 0),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','due','paid','cancelled')),
  UNIQUE (investment_id, seq)
);
CREATE INDEX sched_due ON investment_schedules(status, due_date);
CREATE TABLE accrued_returns (
  id bigserial PRIMARY KEY,
  investment_id uuid NOT NULL REFERENCES investments(id),
  as_of date NOT NULL, amount bigint NOT NULL CHECK (amount > 0),
  UNIQUE (investment_id, as_of)
);
CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  investment_id uuid NOT NULL REFERENCES investments(id),
  schedule_id bigint NOT NULL UNIQUE REFERENCES investment_schedules(id),
  user_id uuid NOT NULL REFERENCES users(id),
  return_amount bigint NOT NULL, principal_amount bigint NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL CHECK (status IN ('awaiting_approval','approved','paid','failed')),
  automatic boolean NOT NULL DEFAULT false,
  approved_by uuid REFERENCES admin_users(id), approved_at timestamptz,
  released_by uuid REFERENCES admin_users(id), paid_at timestamptz,
  transaction_id uuid REFERENCES transactions(id),
  failure_reason text,
  reconciled_at timestamptz, reconciled_by uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payouts_status ON payouts(status, due_date);
