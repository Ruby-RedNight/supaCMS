ALTER TABLE cms.credentials ADD COLUMN expires_at timestamptz;
CREATE INDEX credentials_expiry ON cms.credentials(expires_at) WHERE expires_at IS NOT NULL;
