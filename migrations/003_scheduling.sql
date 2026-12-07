CREATE TABLE cms.release_schedules (
  release_id text PRIMARY KEY REFERENCES cms.releases(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('scheduled','cancelled','published','failed')),
  scheduled_for timestamptz NOT NULL,
  requested_time text NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  actor text NOT NULL REFERENCES cms.credentials(id),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error jsonb,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX release_schedules_due ON cms.release_schedules(next_attempt_at, release_id)
  WHERE status='scheduled';
ALTER TABLE cms.release_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.release_schedules FROM PUBLIC;
