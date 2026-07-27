-- ============================================================
-- 038: Transport coordinate integrity.
--
-- 037 added api_type but nothing ties it to the columns that
-- transport actually needs at send time. Today an api_type='evolution'
-- row with NULL api_url / instance_name is representable — and
-- produces a garbage fetch URL at send time instead of a clean error
-- (send-message.ts previously cast those columns to `string` with no
-- guard). Likewise an api_type='meta' row could carry a NULL
-- phone_number_id since 037 dropped its NOT NULL for Evolution's sake.
--
-- access_token is required either way: it holds the Meta bearer token
-- for 'meta' rows and the encrypted Evolution apikey for 'evolution'
-- rows (see 037's storage-model note) — 037 only dropped its NOT NULL
-- to accommodate the rename, not to make it optional.
--
-- Added NOT VALID: enforced on every INSERT/UPDATE from now on, but
-- no full-table scan and no failed deploy if a pre-038 row is dirty.
-- Audit + validate afterwards with:
--
--   SELECT id, account_id, api_type FROM whatsapp_config
--   WHERE NOT (
--     (api_type = 'meta' AND phone_number_id IS NOT NULL AND access_token IS NOT NULL)
--     OR
--     (api_type = 'evolution' AND api_url IS NOT NULL AND instance_name IS NOT NULL AND access_token IS NOT NULL)
--   );
--
--   ALTER TABLE whatsapp_config
--     VALIDATE CONSTRAINT whatsapp_config_transport_coords_check;
-- ============================================================

ALTER TABLE whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_transport_coords_check;

ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_transport_coords_check
  CHECK (
    (api_type = 'meta'
       AND phone_number_id IS NOT NULL
       AND access_token   IS NOT NULL)
    OR
    (api_type = 'evolution'
       AND api_url        IS NOT NULL
       AND instance_name  IS NOT NULL
       AND access_token   IS NOT NULL)
  ) NOT VALID;
