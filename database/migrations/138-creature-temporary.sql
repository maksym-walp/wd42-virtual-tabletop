-- ================================================================
-- Migration: temporary creatures
--   A stat block built on the fly for a combat scene ("Новий NPC → Вручну")
--   without saving it to the bestiary. Hidden from the bestiary lists and
--   deleted together with its combatant / scene.
-- ================================================================

ALTER TABLE bestiary.creatures
  ADD COLUMN IF NOT EXISTS is_temporary BOOLEAN NOT NULL DEFAULT false;
