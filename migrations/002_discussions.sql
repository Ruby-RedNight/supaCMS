-- Threads refer to the revision the author saw. Subsequent drafts and publication
-- changes do not alter their text, participants, or resolution state.
CREATE TABLE cms.discussions (
  id text PRIMARY KEY,
  entry_id text NOT NULL,
  revision integer NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  assignee text REFERENCES cms.credentials(id),
  resolved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (entry_id, revision) REFERENCES cms.revisions(entry_id, revision)
);
CREATE INDEX discussions_by_entry ON cms.discussions(entry_id, updated_at DESC, id);
CREATE INDEX discussions_by_assignee ON cms.discussions(assignee, updated_at DESC, id)
  WHERE resolved_by IS NULL;

CREATE TABLE cms.discussion_messages (
  thread_id text NOT NULL REFERENCES cms.discussions(id),
  version integer NOT NULL,
  actor text NOT NULL,
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, version)
);
CREATE TRIGGER immutable_discussion_messages BEFORE UPDATE OR DELETE ON cms.discussion_messages
  FOR EACH ROW EXECUTE FUNCTION cms.reject_mutation();

ALTER TABLE cms.discussions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.discussion_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.discussions, cms.discussion_messages FROM PUBLIC;
-- Existing installations may run migrations independently of runtime-role.sql.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='supacms_runtime') THEN
    GRANT SELECT,INSERT,UPDATE ON cms.discussions TO supacms_runtime;
    GRANT SELECT,INSERT ON cms.discussion_messages TO supacms_runtime;
    CREATE POLICY trusted_runtime ON cms.discussions TO supacms_runtime USING (true) WITH CHECK (true);
    CREATE POLICY trusted_runtime ON cms.discussion_messages TO supacms_runtime USING (true) WITH CHECK (true);
  END IF;
END $$;
