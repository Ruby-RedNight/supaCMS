-- Supabase only. Install as the migration owner after initializing the CMS.
-- Disable the API broadcaster when this trigger is installed.
DO $$
BEGIN
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'Supabase Realtime database broadcasts are unavailable';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION cms.broadcast_delivery_version()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- A release can advance this singleton many times. At commit only its last
  -- update matches. Never forward a row, subject, entry ID or draft data.
  IF NEW.version = (SELECT version FROM cms.delivery_version WHERE id) THEN
    PERFORM realtime.send(
      jsonb_build_object('version', encode(sha256(convert_to(NEW.version::text, 'UTF8')), 'hex')),
      'delivery_version', 'supacms:delivery', false
    );
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Clients also poll /v1/content-version. A failed hint must not veto a release.
  RAISE WARNING 'supaCMS Realtime broadcast failed (%)', SQLSTATE;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION cms.broadcast_delivery_version() FROM PUBLIC;
DROP TRIGGER IF EXISTS supacms_realtime_delivery ON cms.delivery_version;
CREATE CONSTRAINT TRIGGER supacms_realtime_delivery
  AFTER UPDATE ON cms.delivery_version
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version)
  EXECUTE FUNCTION cms.broadcast_delivery_version();
