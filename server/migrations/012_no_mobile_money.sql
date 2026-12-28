-- Mobile money is no longer offered. Past payments keep their type.
UPDATE settings SET value=value-'momo' WHERE key IN ('access','institutions');
UPDATE settings SET value=value-'transfer_momo' WHERE key IN ('fees','methods');
