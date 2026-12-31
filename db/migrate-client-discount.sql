-- A discount (write-down) applied to what a client still owes on a visit: an
-- amount of their co-pay or self-pay balance that has been forgiven. It reduces
-- what shows as owed, and is tracked as its own category — never counted as cash
-- collected, revenue, or payout. ADDITIVE and re-runnable. (The app also adds
-- this column automatically the first time a discount is recorded.)

ALTER TABLE billing_sessions
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC;
