-- Calibrated auto-accept v2: every organization section (alias, primary, secondary) is
-- classified into a predicate class, and each class is calibrated against the owner's own
-- historical review decisions instead of one alias-only policy tuple.
ALTER TABLE paper_organization_calibration_labels RENAME COLUMN normalized_alias TO normalized_target;
ALTER TABLE paper_organization_calibration_labels ADD COLUMN section_kind TEXT NOT NULL DEFAULT 'alias';
ALTER TABLE paper_organization_calibration_labels ADD COLUMN predicate_class TEXT NOT NULL DEFAULT 'legacy';

ALTER TABLE paper_organization_auto_events RENAME COLUMN normalized_alias TO normalized_target;
ALTER TABLE paper_organization_auto_events ADD COLUMN section_kind TEXT NOT NULL DEFAULT 'alias';
ALTER TABLE paper_organization_auto_events ADD COLUMN predicate_class TEXT;

ALTER TABLE paper_organization_auto_ineligibility RENAME COLUMN normalized_alias TO normalized_target;

CREATE INDEX paper_organization_calibration_class
  ON paper_organization_calibration_labels(predicate_class,outcome);

CREATE TABLE paper_organization_predicate_evaluations (
  id TEXT PRIMARY KEY,
  evaluation_hash TEXT NOT NULL UNIQUE,
  predicate_version TEXT NOT NULL,
  predicate_class TEXT NOT NULL,
  label_count INTEGER NOT NULL CHECK(label_count >= 0),
  accepted_count INTEGER NOT NULL CHECK(accepted_count >= 0),
  excluded_count INTEGER NOT NULL CHECK(excluded_count >= 0),
  wilson_lower REAL NOT NULL CHECK(wilson_lower BETWEEN 0 AND 1),
  sample_hash TEXT NOT NULL,
  passed INTEGER NOT NULL CHECK(passed IN (0,1)),
  reasons_json TEXT NOT NULL CHECK(json_valid(reasons_json)),
  created_at TEXT NOT NULL
) STRICT;

-- Single owner switch. Auto-accept is on by default; calibration gates decide per class.
CREATE TABLE paper_organization_automation_switch (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  status TEXT NOT NULL CHECK(status IN ('enabled','suspended')),
  predicate_version TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  suspension_reason TEXT
) STRICT;

INSERT INTO paper_organization_automation_switch (id,status,predicate_version,changed_by,changed_at,suspension_reason)
  VALUES (1,'enabled','organization-auto-accept.v2','migration',strftime('%Y-%m-%dT%H:%M:%fZ','now'),NULL);
