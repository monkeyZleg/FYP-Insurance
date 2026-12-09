-- A local Hardhat node starts policy ids from 1 again after a restart, while
-- the database keeps its rows. With on_chain_policy_id UNIQUE, buying a policy
-- after a restart failed to save its link. The backend now keeps the newest
-- row per on-chain id (services/policyView.js). Safe to run more than once.
ALTER TABLE policies DROP CONSTRAINT IF EXISTS policies_on_chain_policy_id_key;
CREATE INDEX IF NOT EXISTS policies_on_chain_policy_id_idx ON policies (on_chain_policy_id);
