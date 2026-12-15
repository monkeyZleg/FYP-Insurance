-- One row per policy bought (new or renewal), written by the backend in the
-- same statement that saves the policies link. A database copy of the
-- purchase terms for reporting; PolicyRegistry.sol stays the record of
-- status and payments. Safe to run more than once.
CREATE TABLE IF NOT EXISTS policy_purchases (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id     UUID NOT NULL UNIQUE REFERENCES policies(id) ON DELETE CASCADE,
  user_id       UUID REFERENCES users(id),
  holder_id     TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('new','renewal')),
  policy_type   TEXT NOT NULL,
  plan_id       INT NOT NULL,
  plan_name     TEXT NOT NULL,
  premium       NUMERIC(12,2) NOT NULL,                 -- RM
  payment_mode  TEXT NOT NULL,
  instalments   INT NOT NULL,
  tx_hash       TEXT,                                   -- createPolicy / renewPolicy transaction
  purchased_at  TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS policy_purchases_holder_id_idx ON policy_purchases (holder_id);
