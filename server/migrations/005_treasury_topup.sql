-- A Super Administrator can add simulated money to the demo treasury.
ALTER TABLE transactions DROP CONSTRAINT transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK (type IN ('deposit','withdrawal','transfer_internal','transfer_momo','transfer_bank',
  'treasury_credit','treasury_debit','investment','investment_refund','investment_exit','payout','pool_funding','opening','treasury_topup'));
