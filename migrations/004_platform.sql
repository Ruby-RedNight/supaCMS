ALTER TABLE cms.credentials ADD COLUMN models text[];
ALTER TABLE cms.preview_sessions ADD COLUMN models text[];
CREATE TABLE cms.policy (id boolean PRIMARY KEY DEFAULT true CHECK(id), require_approval boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1);
INSERT INTO cms.policy(id) VALUES(true);
CREATE TABLE cms.release_approvals (
  release_id text PRIMARY KEY REFERENCES cms.releases(id),
  actor text NOT NULL REFERENCES cms.credentials(id),
  approved_at timestamptz NOT NULL DEFAULT now(), revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE cms.components (
  id text NOT NULL, version integer NOT NULL CHECK(version>0), schema jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(id,version)
);
CREATE TRIGGER immutable_components BEFORE UPDATE OR DELETE ON cms.components FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();
CREATE TABLE cms.revision_references (
  entry_id text NOT NULL, revision integer NOT NULL, path text NOT NULL, target_id text NOT NULL REFERENCES cms.entries(id),
  PRIMARY KEY(entry_id,revision,path), FOREIGN KEY(entry_id,revision) REFERENCES cms.revisions(entry_id,revision)
);
CREATE INDEX reference_target ON cms.revision_references(target_id);
CREATE TABLE cms.assets (
  id text PRIMARY KEY, bucket text NOT NULL, path text UNIQUE NOT NULL,
  mime_type text NOT NULL, size integer NOT NULL CHECK(size>0 AND size<=52428800),
  metadata jsonb NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready')),
  etag text, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION cms.protect_asset() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP='DELETE' OR OLD.state='ready' THEN RAISE EXCEPTION 'immutable_asset' USING ERRCODE='23514'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.path IS DISTINCT FROM OLD.path OR NEW.bucket IS DISTINCT FROM OLD.bucket
    OR NEW.metadata IS DISTINCT FROM OLD.metadata OR NEW.size IS DISTINCT FROM OLD.size OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
    THEN RAISE EXCEPTION 'immutable_asset' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER immutable_asset BEFORE UPDATE OR DELETE ON cms.assets FOR EACH ROW EXECUTE FUNCTION cms.protect_asset();
CREATE TABLE cms.revision_assets (
  entry_id text NOT NULL, revision integer NOT NULL, path text NOT NULL, asset_id text NOT NULL REFERENCES cms.assets(id),
  PRIMARY KEY(entry_id,revision,path), FOREIGN KEY(entry_id,revision) REFERENCES cms.revisions(entry_id,revision)
);
CREATE TABLE cms.webhooks (
  id text PRIMARY KEY, url text NOT NULL, topics text[] NOT NULL, secret_encrypted text NOT NULL,
  enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cms.events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type text NOT NULL, resource text NOT NULL, detail jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE ON cms.events FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();
CREATE TABLE cms.deliveries (
  id text PRIMARY KEY, event_id bigint NOT NULL REFERENCES cms.events(id), webhook_id text NOT NULL REFERENCES cms.webhooks(id),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','failed')),
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token text, lease_until timestamptz, last_status integer, last_error text,
  UNIQUE(event_id,webhook_id)
);
CREATE INDEX deliveries_due ON cms.deliveries(next_attempt_at) WHERE state='pending';
CREATE FUNCTION cms.emit_event() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE event_id bigint; BEGIN
  IF NEW.action IN ('entry.publish','entry.unpublish','release.publish','release.unpublish','release.schedule.failed','release.expiration.failed','asset.ready') THEN
    INSERT INTO cms.events(type,resource,detail) VALUES(NEW.action,NEW.resource,NEW.detail) RETURNING id INTO event_id;
    INSERT INTO cms.deliveries(id,event_id,webhook_id)
      SELECT event_id::text || ':' || w.id,event_id,w.id FROM cms.webhooks w WHERE w.enabled AND NEW.action=ANY(w.topics);
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER audit_outbox AFTER INSERT ON cms.audit FOR EACH ROW EXECUTE FUNCTION cms.emit_event();
CREATE TABLE cms.release_expirations (
  release_id text PRIMARY KEY REFERENCES cms.releases(id), version integer NOT NULL,
  status text NOT NULL CHECK(status IN ('scheduled','cancelled','unpublished','failed')),
  scheduled_for timestamptz NOT NULL, actor text NOT NULL REFERENCES cms.credentials(id),
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL,
  last_error jsonb, completed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expirations_due ON cms.release_expirations(scheduled_for) WHERE status='scheduled';
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['policy','release_approvals','components','revision_references','assets','revision_assets','webhooks','events','deliveries','release_expirations'] LOOP
    EXECUTE format('ALTER TABLE cms.%I ENABLE ROW LEVEL SECURITY',t);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA cms FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cms FROM PUBLIC;
