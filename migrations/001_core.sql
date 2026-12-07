CREATE SCHEMA IF NOT EXISTS cms;
REVOKE ALL ON SCHEMA cms FROM PUBLIC;

CREATE TABLE cms.models (
  id text PRIMARY KEY,
  current_version integer NOT NULL CHECK (current_version > 0)
);
CREATE TABLE cms.model_versions (
  model_id text NOT NULL REFERENCES cms.models(id),
  version integer NOT NULL CHECK (version > 0),
  schema jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (model_id, version)
);
ALTER TABLE cms.models ADD FOREIGN KEY (id, current_version)
  REFERENCES cms.model_versions(model_id, version) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE cms.entries (
  id text PRIMARY KEY,
  model_id text NOT NULL REFERENCES cms.models(id),
  draft_revision integer NOT NULL,
  published_revision integer,
  UNIQUE (id, model_id)
);
CREATE TABLE cms.revisions (
  entry_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  model_id text NOT NULL,
  model_version integer NOT NULL,
  data jsonb NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entry_id, revision),
  FOREIGN KEY (entry_id, model_id) REFERENCES cms.entries(id, model_id),
  FOREIGN KEY (model_id, model_version) REFERENCES cms.model_versions(model_id, version)
);
ALTER TABLE cms.entries ADD FOREIGN KEY (id, draft_revision)
  REFERENCES cms.revisions(entry_id, revision) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE cms.entries ADD FOREIGN KEY (id, published_revision)
  REFERENCES cms.revisions(entry_id, revision) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE cms.credentials (
  id text PRIMARY KEY,
  token_hash text UNIQUE NOT NULL,
  scopes text[] NOT NULL,
  revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE cms.preview_targets (
  id text PRIMARY KEY,
  url text NOT NULL
);
CREATE TABLE cms.preview_sessions (
  id text PRIMARY KEY,
  target_id text NOT NULL REFERENCES cms.preview_targets(id),
  entry_id text NOT NULL REFERENCES cms.entries(id),
  mode text NOT NULL CHECK (mode IN ('live', 'snapshot')),
  manifest jsonb NOT NULL,
  code_hash text UNIQUE,
  code_expires_at timestamptz NOT NULL,
  token_hash text UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  actor text NOT NULL
);
CREATE TABLE cms.idempotency (
  actor text NOT NULL,
  key text NOT NULL,
  fingerprint text NOT NULL,
  response jsonb NOT NULL,
  PRIMARY KEY (actor, key)
);
CREATE TABLE cms.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL,
  resource text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION cms.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable_record' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER immutable_revisions BEFORE UPDATE OR DELETE ON cms.revisions
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();
CREATE TRIGGER immutable_models BEFORE UPDATE OR DELETE ON cms.model_versions
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON cms.audit
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

-- No client-facing policies: only the trusted API backend may access these tables.
-- Do not expose cms through PostgREST. API credentials are not Supabase service keys.
ALTER TABLE cms.models ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.model_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.preview_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.preview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA cms FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cms FROM PUBLIC;
