-- Migration 0048: SECURITY DEFINER helper for admin+ channel deletion.
-- Runtime role `empulz_app` keeps zero direct DELETE grants on channels/messages.

CREATE OR REPLACE FUNCTION delete_channel_as_admin(p_workspace_id uuid, p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_workspace_id uuid;
  v_channel_type text;
  v_channel_name text;
BEGIN
  v_user_id := NULLIF(current_setting('app.current_user_id', true), '')::uuid;
  v_workspace_id := NULLIF(current_setting('app.current_workspace_id', true), '')::uuid;

  IF v_user_id IS NULL OR v_workspace_id IS NULL OR v_workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_MISMATCH';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM workspace_members wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = v_user_id
      AND wm.role IN ('admin', 'superadmin')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT c.type, c.name
    INTO v_channel_type, v_channel_name
  FROM channels c
  WHERE c.id = p_channel_id
    AND c.workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_channel_type = 'dm' OR v_channel_name = 'general' THEN
    RAISE EXCEPTION 'CANNOT_DELETE_PROTECTED_CHANNEL';
  END IF;

  DELETE FROM channels
  WHERE id = p_channel_id
    AND workspace_id = p_workspace_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION delete_channel_as_admin(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_channel_as_admin(uuid, uuid) TO empulz_app;
