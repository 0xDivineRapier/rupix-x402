-- Rupix x402 Gateway — PostgreSQL schema

CREATE TABLE IF NOT EXISTS x402_nonces (
  nonce        TEXT        PRIMARY KEY,
  used_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  tx_hash      TEXT,
  valid_before TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_x402_nonces_valid_before ON x402_nonces (valid_before);

CREATE TABLE IF NOT EXISTS x402_settlements (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_hash      TEXT        UNIQUE NOT NULL,
  seller_wallet     TEXT        NOT NULL,
  idrx_amount       NUMERIC     NOT NULL,
  tx_hash           TEXT,
  offramp_status    TEXT        NOT NULL DEFAULT 'pending',
  offramp_reference TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_x402_settlements_offramp_status ON x402_settlements (offramp_status);
CREATE INDEX IF NOT EXISTS idx_x402_settlements_seller_wallet  ON x402_settlements (seller_wallet);

CREATE TABLE IF NOT EXISTS x402_registry (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_name      TEXT        NOT NULL,
  api_url          TEXT        NOT NULL UNIQUE,
  description      TEXT,
  idrx_price       TEXT        NOT NULL,
  recipient_wallet TEXT        NOT NULL,
  active           BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Trigger to auto-update updated_at on x402_settlements
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_updated_at ON x402_settlements;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON x402_settlements
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
