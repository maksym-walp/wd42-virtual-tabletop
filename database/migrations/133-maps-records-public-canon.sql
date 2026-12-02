-- ================================================================
-- Локації стають повноцінними записами каталогу, як решта:
--   - is_public    — видима всім (а не лише тим, хто бачить мапу з
--                    її міткою — це правило теж лишається);
--   - is_canonical — канонічна (аналог equipment/spellbook/abilities,
--                    див. 29-canonical-override.sql і 83).
-- Наявні локації створювали лише GM/адмін, тож вони вважаються
-- канонічними (так само, як canonicalOnCreate у нових записів).
-- ================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'maps' AND table_name = 'locations' AND column_name = 'is_canonical'
  ) THEN
    ALTER TABLE maps.locations ADD COLUMN is_canonical BOOLEAN NOT NULL DEFAULT false;
    UPDATE maps.locations SET is_canonical = true;
  END IF;
END $$;

ALTER TABLE maps.locations ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_locations_is_public ON maps.locations(is_public) WHERE is_public = true;
