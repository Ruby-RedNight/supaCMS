CREATE TABLE cms.publication_history (
  entry_id text NOT NULL REFERENCES cms.entries(id),
  valid_from bigint NOT NULL,
  valid_to bigint,
  revision integer NOT NULL CHECK (revision > 0),
  PRIMARY KEY (entry_id, valid_from)
);

CREATE UNIQUE INDEX publication_history_active ON cms.publication_history (entry_id) WHERE valid_to IS NULL;
CREATE INDEX publication_history_lookup ON cms.publication_history (entry_id, valid_from DESC) INCLUDE (valid_to, revision);
CREATE INDEX IF NOT EXISTS revision_assets_asset ON cms.revision_assets (asset_id);
CREATE INDEX IF NOT EXISTS entries_model ON cms.entries (model_id, id);

ALTER TABLE cms.publication_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.publication_history FROM PUBLIC;

ALTER TABLE cms.releases ADD COLUMN baseline_version bigint;
ALTER TABLE cms.preview_sessions ADD COLUMN baseline_version bigint;
ALTER TABLE cms.preview_sessions ADD COLUMN root_revision integer;

INSERT INTO cms.publication_history (entry_id, valid_from, valid_to, revision)
SELECT e.id, dv.version, NULL, e.published_revision
FROM cms.entries e
CROSS JOIN cms.delivery_version dv
WHERE dv.id = true AND e.published_revision IS NOT NULL AND e.archived_at IS NULL;

CREATE OR REPLACE FUNCTION cms.protect_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'changesets' THEN
    IF OLD.state = 'committed' OR NEW.state IS DISTINCT FROM 'committed'
      OR NEW.operations IS DISTINCT FROM OLD.operations
      OR NEW.actor IS DISTINCT FROM OLD.actor OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'releases' THEN
    IF OLD.state = 'published' OR NEW.state IS DISTINCT FROM 'published'
      OR NEW.baseline IS DISTINCT FROM OLD.baseline
      OR NEW.baseline_version IS DISTINCT FROM OLD.baseline_version
      OR NEW.actor IS DISTINCT FROM OLD.actor OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION cms.advance_delivery_version() RETURNS trigger LANGUAGE plpgsql AS $$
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

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cms FROM PUBLIC;
