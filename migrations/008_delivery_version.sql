CREATE TABLE cms.delivery_version (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  version bigint NOT NULL DEFAULT 1
);
INSERT INTO cms.delivery_version(id) VALUES(true);
ALTER TABLE cms.delivery_version ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.delivery_version FROM PUBLIC;

CREATE FUNCTION cms.advance_delivery_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.published_revision IS NOT DISTINCT FROM NEW.published_revision
       AND OLD.archived_at IS NOT DISTINCT FROM NEW.archived_at THEN
      RETURN NEW;
    END IF;
    IF OLD.published_revision IS NULL AND NEW.published_revision IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.published_revision IS NULL THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.published_revision IS NULL THEN RETURN OLD; END IF;
  END IF;
  UPDATE cms.delivery_version SET version=version+1 WHERE id=true;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER advance_delivery_version AFTER INSERT OR UPDATE OR DELETE ON cms.entries
FOR EACH ROW EXECUTE FUNCTION cms.advance_delivery_version();
