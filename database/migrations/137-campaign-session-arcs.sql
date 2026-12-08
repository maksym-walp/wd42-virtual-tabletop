-- ================================================================
-- Migration: campaign session arcs
--   An arc is a record of the same shape as a session (title, content,
--   locations/events/NPCs) without a session date; it groups sessions via
--   arc_id. Deleting an arc keeps its sessions (they become ungrouped).
-- ================================================================

ALTER TABLE campaigns.campaign_sessions
  ADD COLUMN IF NOT EXISTS kind   VARCHAR(10) NOT NULL DEFAULT 'session',
  ADD COLUMN IF NOT EXISTS arc_id UUID REFERENCES campaigns.campaign_sessions(id) ON DELETE SET NULL;

ALTER TABLE campaigns.campaign_sessions
  DROP CONSTRAINT IF EXISTS campaign_sessions_kind_check;
ALTER TABLE campaigns.campaign_sessions
  ADD CONSTRAINT campaign_sessions_kind_check CHECK (kind IN ('session', 'arc'));

CREATE INDEX IF NOT EXISTS idx_campaign_sessions_arc_id ON campaigns.campaign_sessions(arc_id);
