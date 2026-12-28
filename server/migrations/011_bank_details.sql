ALTER TABLE beneficiaries ADD COLUMN routing text NOT NULL DEFAULT '';
CREATE INDEX transactions_expected ON transactions((metadata->>'expectedBy')) WHERE status='pending' AND metadata ? 'expectedBy';
