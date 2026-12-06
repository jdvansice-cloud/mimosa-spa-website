-- Wrong tries on a WhatsApp sign-in code.
-- Run this in the Supabase SQL editor BEFORE deploying the code that reads it
-- (src/lib/portal/phoneCode.ts): without the column, signing in with a
-- WhatsApp code answers an error. Adding it first is safe: the code deployed
-- before it does not read the column.
--
-- A code gets five tries; the fifth wrong one kills it. Each try is counted
-- with an update guarded on the count it read, so tries sent at the same
-- moment are counted one by one.

ALTER TABLE phone_verifications
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
