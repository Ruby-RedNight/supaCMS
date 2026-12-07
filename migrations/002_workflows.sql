CREATE TABLE cms.changesets (
  id text PRIMARY KEY,
  operations jsonb NOT NULL,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','committed')),
  result jsonb,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cms.releases (
  id text PRIMARY KEY,
  baseline jsonb NOT NULL,
  state text NOT NULL DEFAULT 'staged' CHECK (state IN ('staged','published')),
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE TABLE cms.release_entries (
  release_id text NOT NULL REFERENCES cms.releases(id),
  entry_id text NOT NULL,
  revision integer NOT NULL,
  expected_published_revision integer,
  PRIMARY KEY (release_id,entry_id),
  FOREIGN KEY (entry_id,revision) REFERENCES cms.revisions(entry_id,revision)
);
ALTER TABLE cms.preview_sessions ADD COLUMN release_id text REFERENCES cms.releases(id);

CREATE FUNCTION cms.protect_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'changesets' THEN
    IF OLD.state = 'committed' OR NEW.operations IS DISTINCT FROM OLD.operations
      OR NEW.actor IS DISTINCT FROM OLD.actor OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'immutable_workflow' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'releases' THEN
    IF OLD.state = 'published' OR NEW.baseline IS DISTINCT FROM OLD.baseline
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
CREATE TRIGGER immutable_release_entries BEFORE UPDATE OR DELETE ON cms.release_entries
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();
ALTER TABLE cms.changesets ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.release_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA cms FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cms FROM PUBLIC;
