-- supaCMS v1 schema. All CMS state lives in the private `cms` schema with RLS
-- enabled and no client-facing policies. Never expose `cms` through PostgREST;
-- only the trusted API backend (ops/runtime-role.sql) may access these tables.
CREATE SCHEMA IF NOT EXISTS cms;
REVOKE ALL ON SCHEMA cms FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Shared trigger functions
-- ---------------------------------------------------------------------------
CREATE FUNCTION cms.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable_record' USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION cms.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Locales
-- ---------------------------------------------------------------------------
CREATE TABLE cms.locales (
  code text PRIMARY KEY,
  fallback text REFERENCES cms.locales(code)
);
INSERT INTO cms.locales(code) VALUES ('und');

-- ---------------------------------------------------------------------------
-- Models and immutable schema versions
-- ---------------------------------------------------------------------------
CREATE TABLE cms.models (
  id text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'collection' CHECK (kind IN ('collection', 'singleton')),
  title text,
  description text,
  delivery text NOT NULL DEFAULT 'public' CHECK (delivery IN ('public', 'authenticated', 'private')),
  ui jsonb NOT NULL DEFAULT '{}',
  current_version integer NOT NULL CHECK (current_version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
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
CREATE TRIGGER touch_models BEFORE UPDATE ON cms.models
  FOR EACH ROW EXECUTE FUNCTION cms.touch_updated_at();
CREATE TRIGGER immutable_models BEFORE UPDATE OR DELETE ON cms.model_versions
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE TABLE cms.components (
  id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  schema jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);
CREATE TRIGGER immutable_components BEFORE UPDATE OR DELETE ON cms.components
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

-- ---------------------------------------------------------------------------
-- Entries and immutable revisions
-- ---------------------------------------------------------------------------
CREATE TABLE cms.entries (
  id text PRIMARY KEY,
  model_id text NOT NULL REFERENCES cms.models(id),
  draft_revision integer NOT NULL,
  published_revision integer,
  owner_actor text,
  archived_at timestamptz,
  locale text NOT NULL DEFAULT 'und' REFERENCES cms.locales(code),
  translation_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (id, model_id)
);
CREATE INDEX entries_model ON cms.entries (model_id, id);
CREATE INDEX entries_model_updated ON cms.entries (model_id, updated_at DESC, id);
CREATE INDEX entries_locale ON cms.entries (locale, id);
CREATE UNIQUE INDEX translation_locale ON cms.entries (translation_key, locale)
  WHERE translation_key IS NOT NULL;

CREATE FUNCTION cms.touch_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.published_revision IS NULL THEN
    NEW.published_at := NULL;
  ELSIF OLD.published_revision IS DISTINCT FROM NEW.published_revision THEN
    NEW.published_at := now();
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER touch_entries BEFORE UPDATE ON cms.entries
  FOR EACH ROW EXECUTE FUNCTION cms.touch_entry();

CREATE TABLE cms.revisions (
  entry_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  model_id text NOT NULL,
  model_version integer NOT NULL,
  data jsonb NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  search_vector tsvector GENERATED ALWAYS AS (jsonb_to_tsvector('simple', data, '["string"]')) STORED,
  PRIMARY KEY (entry_id, revision),
  FOREIGN KEY (entry_id, model_id) REFERENCES cms.entries(id, model_id),
  FOREIGN KEY (model_id, model_version) REFERENCES cms.model_versions(model_id, version)
);
CREATE INDEX content_search ON cms.revisions USING gin (search_vector);
CREATE INDEX content_data ON cms.revisions USING gin (data jsonb_path_ops);
ALTER TABLE cms.entries ADD FOREIGN KEY (id, draft_revision)
  REFERENCES cms.revisions(entry_id, revision) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE cms.entries ADD FOREIGN KEY (id, published_revision)
  REFERENCES cms.revisions(entry_id, revision) DEFERRABLE INITIALLY DEFERRED;
CREATE TRIGGER immutable_revisions BEFORE UPDATE OR DELETE ON cms.revisions
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE TABLE cms.revision_references (
  entry_id text NOT NULL,
  revision integer NOT NULL,
  path text NOT NULL,
  target_id text NOT NULL REFERENCES cms.entries(id),
  kind text NOT NULL DEFAULT 'reference',
  fragment text,
  PRIMARY KEY (entry_id, revision, path),
  FOREIGN KEY (entry_id, revision) REFERENCES cms.revisions(entry_id, revision)
);
CREATE INDEX reference_target ON cms.revision_references (target_id);
CREATE TRIGGER immutable_references BEFORE UPDATE OR DELETE ON cms.revision_references
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE TABLE cms.revision_routes (
  entry_id text NOT NULL,
  revision integer NOT NULL,
  path text NOT NULL,
  PRIMARY KEY (entry_id, revision),
  FOREIGN KEY (entry_id, revision) REFERENCES cms.revisions(entry_id, revision)
);
CREATE INDEX revision_route_path ON cms.revision_routes (path);
CREATE TRIGGER immutable_routes BEFORE UPDATE OR DELETE ON cms.revision_routes
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE TABLE cms.redirects (
  path text PRIMARY KEY,
  target_id text NOT NULL REFERENCES cms.entries(id)
);

-- ---------------------------------------------------------------------------
-- Assets
-- ---------------------------------------------------------------------------
CREATE TABLE cms.assets (
  id text PRIMARY KEY,
  bucket text NOT NULL,
  path text UNIQUE NOT NULL,
  mime_type text NOT NULL,
  size integer NOT NULL CHECK (size > 0 AND size <= 52428800),
  metadata jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'ready')),
  etag text,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_state ON cms.assets (state, created_at DESC, id);
CREATE FUNCTION cms.protect_asset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.state = 'ready' THEN
    RAISE EXCEPTION 'immutable_asset' USING ERRCODE = '23514';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.path IS DISTINCT FROM OLD.path
    OR NEW.bucket IS DISTINCT FROM OLD.bucket OR NEW.metadata IS DISTINCT FROM OLD.metadata
    OR NEW.size IS DISTINCT FROM OLD.size OR NEW.mime_type IS DISTINCT FROM OLD.mime_type THEN
    RAISE EXCEPTION 'immutable_asset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER immutable_asset BEFORE UPDATE OR DELETE ON cms.assets
  FOR EACH ROW EXECUTE FUNCTION cms.protect_asset();

CREATE TABLE cms.revision_assets (
  entry_id text NOT NULL,
  revision integer NOT NULL,
  path text NOT NULL,
  asset_id text NOT NULL REFERENCES cms.assets(id),
  PRIMARY KEY (entry_id, revision, path),
  FOREIGN KEY (entry_id, revision) REFERENCES cms.revisions(entry_id, revision)
);
CREATE INDEX revision_assets_asset ON cms.revision_assets (asset_id);
CREATE TRIGGER immutable_asset_references BEFORE UPDATE OR DELETE ON cms.revision_assets
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE TABLE cms.asset_families (
  id text PRIMARY KEY,
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE cms.asset_family_members (
  family_id text NOT NULL REFERENCES cms.asset_families(id),
  asset_id text PRIMARY KEY REFERENCES cms.assets(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cms.asset_cleanup (
  asset_id text PRIMARY KEY REFERENCES cms.assets(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  remove_after timestamptz NOT NULL DEFAULT now() + interval '3 hours',
  completed_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Identities, idempotency and audit
-- ---------------------------------------------------------------------------
CREATE TABLE cms.credentials (
  id text PRIMARY KEY,
  token_hash text UNIQUE NOT NULL,
  scopes text[] NOT NULL,
  models text[],
  subject uuid UNIQUE,
  policy jsonb NOT NULL DEFAULT '{}',
  revoked boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credentials_expiry ON cms.credentials (expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE cms.idempotency (
  actor text NOT NULL,
  key text NOT NULL,
  fingerprint text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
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
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON cms.audit
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE TABLE cms.policy (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  require_approval boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1
);
INSERT INTO cms.policy(id) VALUES (true);

CREATE TABLE cms.rate_limits (
  bucket text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  requests integer NOT NULL DEFAULT 1
);

-- ---------------------------------------------------------------------------
-- Editorial workflow: changesets and releases
-- ---------------------------------------------------------------------------
CREATE TABLE cms.changesets (
  id text PRIMARY KEY,
  title text,
  description text,
  operations jsonb NOT NULL,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'committed', 'rejected')),
  result jsonb,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rejected_at timestamptz,
  rejected_by text,
  rejection_reason text
);
CREATE INDEX changesets_state ON cms.changesets (state, created_at DESC, id);

CREATE TABLE cms.releases (
  id text PRIMARY KEY,
  title text,
  description text,
  baseline_version bigint NOT NULL,
  state text NOT NULL DEFAULT 'staged' CHECK (state IN ('staged', 'published')),
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX releases_state ON cms.releases (state, created_at DESC, id);

CREATE TABLE cms.release_entries (
  release_id text NOT NULL REFERENCES cms.releases(id),
  entry_id text NOT NULL,
  revision integer NOT NULL,
  expected_published_revision integer,
  PRIMARY KEY (release_id, entry_id),
  FOREIGN KEY (entry_id, revision) REFERENCES cms.revisions(entry_id, revision)
);
CREATE TRIGGER immutable_release_entries BEFORE UPDATE OR DELETE ON cms.release_entries
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

CREATE FUNCTION cms.protect_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'changesets' THEN
    IF OLD.state <> 'proposed' OR NEW.state NOT IN ('committed', 'rejected')
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.operations IS DISTINCT FROM OLD.operations
      OR NEW.actor IS DISTINCT FROM OLD.actor OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'releases' THEN
    IF OLD.state = 'published' OR NEW.state IS DISTINCT FROM 'published'
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.baseline_version IS DISTINCT FROM OLD.baseline_version
      OR NEW.actor IS DISTINCT FROM OLD.actor OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_changesets BEFORE UPDATE OR DELETE ON cms.changesets
  FOR EACH ROW EXECUTE FUNCTION cms.protect_workflow();
CREATE TRIGGER protect_releases BEFORE UPDATE OR DELETE ON cms.releases
  FOR EACH ROW EXECUTE FUNCTION cms.protect_workflow();

CREATE TABLE cms.release_approvals (
  release_id text PRIMARY KEY REFERENCES cms.releases(id),
  actor text NOT NULL REFERENCES cms.credentials(id),
  note text,
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked boolean NOT NULL DEFAULT false
);

CREATE TABLE cms.release_schedules (
  release_id text PRIMARY KEY REFERENCES cms.releases(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('scheduled', 'cancelled', 'published', 'failed')),
  scheduled_for timestamptz NOT NULL,
  requested_time text NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  actor text NOT NULL REFERENCES cms.credentials(id),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error jsonb,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX release_schedules_due ON cms.release_schedules (next_attempt_at, release_id)
  WHERE status = 'scheduled';

CREATE TABLE cms.release_expirations (
  release_id text PRIMARY KEY REFERENCES cms.releases(id),
  version integer NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'cancelled', 'unpublished', 'failed')),
  scheduled_for timestamptz NOT NULL,
  actor text NOT NULL REFERENCES cms.credentials(id),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL,
  last_error jsonb,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expirations_due ON cms.release_expirations (scheduled_for) WHERE status = 'scheduled';

-- ---------------------------------------------------------------------------
-- Preview
-- ---------------------------------------------------------------------------
CREATE TABLE cms.preview_targets (
  id text PRIMARY KEY,
  url text NOT NULL
);
CREATE TABLE cms.preview_sessions (
  id text PRIMARY KEY,
  target_id text NOT NULL REFERENCES cms.preview_targets(id),
  entry_id text NOT NULL REFERENCES cms.entries(id),
  release_id text REFERENCES cms.releases(id),
  mode text NOT NULL CHECK (mode IN ('live', 'snapshot')),
  baseline_version bigint,
  root_revision integer,
  models text[],
  policy jsonb NOT NULL DEFAULT '{}',
  code_hash text UNIQUE,
  code_expires_at timestamptz NOT NULL,
  token_hash text UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX preview_sessions_actor ON cms.preview_sessions (actor, created_at DESC, id);

-- ---------------------------------------------------------------------------
-- Webhooks: durable events and delivery outbox
-- ---------------------------------------------------------------------------
CREATE TABLE cms.webhooks (
  id text PRIMARY KEY,
  url text NOT NULL,
  topics text[] NOT NULL,
  secret_encrypted text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cms.events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type text NOT NULL,
  resource text NOT NULL,
  detail jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE ON cms.events
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();
CREATE TABLE cms.deliveries (
  id text PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES cms.events(id),
  webhook_id text NOT NULL REFERENCES cms.webhooks(id),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token text,
  lease_until timestamptz,
  last_status integer,
  last_error text,
  UNIQUE (event_id, webhook_id)
);
CREATE INDEX deliveries_due ON cms.deliveries (next_attempt_at) WHERE state = 'pending';

CREATE FUNCTION cms.emit_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_id bigint;
BEGIN
  IF NEW.action IN ('entry.publish', 'entry.unpublish', 'release.publish', 'release.unpublish',
                    'release.schedule.failed', 'release.expiration.failed', 'asset.ready') THEN
    INSERT INTO cms.events(type, resource, detail) VALUES (NEW.action, NEW.resource, NEW.detail)
      RETURNING id INTO event_id;
    INSERT INTO cms.deliveries(id, event_id, webhook_id)
      SELECT event_id::text || ':' || w.id, event_id, w.id
      FROM cms.webhooks w WHERE w.enabled AND NEW.action = ANY(w.topics);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER audit_outbox AFTER INSERT ON cms.audit
  FOR EACH ROW EXECUTE FUNCTION cms.emit_event();

-- ---------------------------------------------------------------------------
-- Delivery version and O(1) temporal publication snapshots
-- ---------------------------------------------------------------------------
CREATE TABLE cms.delivery_version (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  version bigint NOT NULL DEFAULT 1
);
INSERT INTO cms.delivery_version(id) VALUES (true);

-- Half-open [valid_from, valid_to) intervals of delivery_version per visible revision.
CREATE TABLE cms.publication_history (
  entry_id text NOT NULL REFERENCES cms.entries(id),
  valid_from bigint NOT NULL,
  valid_to bigint,
  revision integer NOT NULL CHECK (revision > 0),
  PRIMARY KEY (entry_id, valid_from)
);
CREATE UNIQUE INDEX publication_history_active ON cms.publication_history (entry_id)
  WHERE valid_to IS NULL;
CREATE INDEX publication_history_lookup ON cms.publication_history (entry_id, valid_from DESC)
  INCLUDE (valid_to, revision);

CREATE FUNCTION cms.advance_delivery_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v bigint;
  target_id text;
  old_visible boolean := false;
  new_visible boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_visible := OLD.published_revision IS NOT NULL AND OLD.archived_at IS NULL;
    new_visible := NEW.published_revision IS NOT NULL AND NEW.archived_at IS NULL;
    IF NOT old_visible AND NOT new_visible THEN
      RETURN NEW;
    END IF;
    IF old_visible AND new_visible AND OLD.published_revision IS NOT DISTINCT FROM NEW.published_revision THEN
      RETURN NEW;
    END IF;
    target_id := NEW.id;
  ELSIF TG_OP = 'INSERT' THEN
    new_visible := NEW.published_revision IS NOT NULL AND NEW.archived_at IS NULL;
    IF NOT new_visible THEN
      RETURN NEW;
    END IF;
    target_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    old_visible := OLD.published_revision IS NOT NULL AND OLD.archived_at IS NULL;
    IF NOT old_visible THEN
      RETURN OLD;
    END IF;
    target_id := OLD.id;
  END IF;

  UPDATE cms.delivery_version SET version = version + 1 WHERE id = true RETURNING version INTO v;
  UPDATE cms.publication_history SET valid_to = v WHERE entry_id = target_id AND valid_to IS NULL;

  IF new_visible THEN
    INSERT INTO cms.publication_history (entry_id, valid_from, valid_to, revision)
    VALUES (NEW.id, v, NULL, NEW.published_revision)
    ON CONFLICT (entry_id, valid_from) DO UPDATE
      SET valid_to = NULL, revision = EXCLUDED.revision;
  END IF;

  PERFORM pg_notify('supacms_delivery', v::text);

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER advance_delivery_version AFTER INSERT OR UPDATE OR DELETE ON cms.entries
  FOR EACH ROW EXECUTE FUNCTION cms.advance_delivery_version();

-- ---------------------------------------------------------------------------
-- Row level security: no client-facing policies. ops/runtime-role.sql adds the
-- single trusted runtime policy per table.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'cms' LOOP
    EXECUTE format('ALTER TABLE cms.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA cms FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA cms FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cms FROM PUBLIC;
