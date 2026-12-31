-- Web Terminal is the only host-trust authority. First trust, replacement
-- and removal all invalidate the old grant, even if a key is later restored.
CREATE TRIGGER mcp_changed_host_key AFTER UPDATE OF host_fingerprint ON servers
WHEN OLD.host_fingerprint IS NOT NEW.host_fingerprint
BEGIN
  UPDATE mcp_target_identities SET version = lower(hex(randomblob(16))) WHERE server_id = NEW.id;
END;
