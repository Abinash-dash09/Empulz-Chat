-- Migration 0048: archive #wins, #help-desk and #chai-break in the default server.
-- Archiving keeps every message; an admin can unarchive a channel later.

UPDATE channels
SET archived_at = now()
WHERE workspace_id = '01936000-0000-7000-8000-000000000001'
  AND name IN ('wins', 'help-desk', 'chai-break')
  AND type = 'public'
  AND archived_at IS NULL;
