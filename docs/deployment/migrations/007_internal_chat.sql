-- Correctif additif (RoaDV2 §19) : système de chat interne.
--
-- Conversations entre Webmaster, équipes de salon et clients :
-- - `chat_conversations` : fil (support = avec le Webmaster, direct =
--   entre un salon et un client / membres), rattaché à un établissement
--   quand il concerne un salon ;
-- - `chat_participants` : membres du fil avec rôle et curseur de lecture
--   (accusés de lecture / compteurs de non-lus) ;
-- - `chat_messages` : messages horodatés.
-- L'identifiant `webmaster` (rôle `webmaster`) désigne le Superadmin,
-- qui n'a pas de ligne dans `users`.
-- RLS : bypass applicatif (Webmaster) ou contexte tenant de
-- l'établissement ; les fils sans établissement (support client pur)
-- ne sont lisibles qu'en bypass, le contrôle de participation étant
-- également vérifié côté service.

CREATE TABLE IF NOT EXISTS hairycut_app.chat_conversations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'support' CHECK (kind IN ('support','direct')),
  subject TEXT NOT NULL DEFAULT '',
  establishment_id TEXT REFERENCES hairycut_app.establishments(id) ON DELETE SET NULL,
  organization_id TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  created_by TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_chat_conv_est
  ON hairycut_app.chat_conversations(establishment_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_hc_chat_conv_updated
  ON hairycut_app.chat_conversations(updated_at DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.chat_participants (
  conversation_id TEXT NOT NULL REFERENCES hairycut_app.chat_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',
  last_read_at TIMESTAMPTZ,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_hc_chat_part_user
  ON hairycut_app.chat_participants(user_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES hairycut_app.chat_conversations(id) ON DELETE CASCADE,
  sender_user_id TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT '',
  sender_role TEXT NOT NULL DEFAULT 'customer',
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_chat_msg_conv
  ON hairycut_app.chat_messages(conversation_id, created_at ASC);

ALTER TABLE hairycut_app.chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.chat_conversations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_chat_conversations_isolation ON hairycut_app.chat_conversations;
CREATE POLICY hairycut_chat_conversations_isolation ON hairycut_app.chat_conversations
  USING (
    hairycut_app.rls_bypass()
    OR establishment_id = ANY(hairycut_app.current_tenant_ids())
    OR establishment_id IS NULL
  )
  WITH CHECK (
    hairycut_app.rls_bypass()
    OR establishment_id = ANY(hairycut_app.current_tenant_ids())
    OR establishment_id IS NULL
  );

ALTER TABLE hairycut_app.chat_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.chat_participants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_chat_participants_isolation ON hairycut_app.chat_participants;
CREATE POLICY hairycut_chat_participants_isolation ON hairycut_app.chat_participants
  USING (
    hairycut_app.rls_bypass()
    OR EXISTS (
      SELECT 1 FROM hairycut_app.chat_conversations c
      WHERE c.id = chat_participants.conversation_id
        AND (c.establishment_id = ANY(hairycut_app.current_tenant_ids()) OR c.establishment_id IS NULL)
    )
  )
  WITH CHECK (
    hairycut_app.rls_bypass()
    OR EXISTS (
      SELECT 1 FROM hairycut_app.chat_conversations c
      WHERE c.id = chat_participants.conversation_id
        AND (c.establishment_id = ANY(hairycut_app.current_tenant_ids()) OR c.establishment_id IS NULL)
    )
  );

ALTER TABLE hairycut_app.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.chat_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_chat_messages_isolation ON hairycut_app.chat_messages;
CREATE POLICY hairycut_chat_messages_isolation ON hairycut_app.chat_messages
  USING (
    hairycut_app.rls_bypass()
    OR EXISTS (
      SELECT 1 FROM hairycut_app.chat_conversations c
      WHERE c.id = chat_messages.conversation_id
        AND (c.establishment_id = ANY(hairycut_app.current_tenant_ids()) OR c.establishment_id IS NULL)
    )
  )
  WITH CHECK (
    hairycut_app.rls_bypass()
    OR EXISTS (
      SELECT 1 FROM hairycut_app.chat_conversations c
      WHERE c.id = chat_messages.conversation_id
        AND (c.establishment_id = ANY(hairycut_app.current_tenant_ids()) OR c.establishment_id IS NULL)
    )
  );
