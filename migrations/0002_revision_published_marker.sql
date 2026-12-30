ALTER TABLE revisions ADD COLUMN was_published INTEGER NOT NULL DEFAULT 0 CHECK (was_published IN (0, 1));

UPDATE revisions SET was_published = 1
WHERE CASE
  WHEN json_valid(snapshot_json) THEN COALESCE(json_extract(snapshot_json, '$.status'), '') NOT IN ('draft', 'approved')
  ELSE 1
END;

CREATE TRIGGER revisions_mark_published
AFTER INSERT ON revisions
BEGIN
  UPDATE revisions SET was_published = 1
  WHERE id = NEW.id AND CASE
    WHEN json_valid(NEW.snapshot_json) THEN COALESCE(json_extract(NEW.snapshot_json, '$.status'), '') NOT IN ('draft', 'approved')
    ELSE 1
  END;
END;

CREATE INDEX idx_revisions_created ON revisions (created_at);
