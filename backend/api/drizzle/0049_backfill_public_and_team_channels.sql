-- Migration 0049: Backfill public non-archived channel memberships for non-guest members,
-- and team channel memberships for admins and superadmins. Insert-only and idempotent.

INSERT INTO channel_members (channel_id, workspace_id, user_id, last_read_message_id)
SELECT c.id, c.workspace_id, wm.user_id, c.last_message_id
FROM channels c
JOIN workspace_members wm
  ON wm.workspace_id = c.workspace_id
 AND wm.is_guest = false
WHERE c.type = 'public'
  AND c.archived_at IS NULL
ON CONFLICT (channel_id, user_id) DO NOTHING;

INSERT INTO channel_members (channel_id, workspace_id, user_id, last_read_message_id)
SELECT c.id, c.workspace_id, wm.user_id, c.last_message_id
FROM channels c
JOIN workspace_members wm
  ON wm.workspace_id = c.workspace_id
 AND wm.role IN ('admin', 'superadmin')
WHERE c.team IS NOT NULL
  AND c.archived_at IS NULL
ON CONFLICT (channel_id, user_id) DO NOTHING;
