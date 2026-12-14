-- Field anchors refer to the schema of the saved revision.
ALTER TABLE cms.discussions ADD COLUMN field text;

-- Heartbeats are ephemeral. Clients never receive another session's identifier.
CREATE TABLE cms.entry_presence (
  entry_id text NOT NULL REFERENCES cms.entries(id),
  actor text NOT NULL,
  session_id text NOT NULL,
  field text,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (entry_id,actor,session_id)
);
CREATE INDEX presence_expiration ON cms.entry_presence(expires_at);
ALTER TABLE cms.entry_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.entry_presence FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='supacms_runtime') THEN
    GRANT SELECT,INSERT,UPDATE,DELETE ON cms.entry_presence TO supacms_runtime;
    CREATE POLICY trusted_runtime ON cms.entry_presence TO supacms_runtime USING (true) WITH CHECK (true);
  END IF;
END $$;
