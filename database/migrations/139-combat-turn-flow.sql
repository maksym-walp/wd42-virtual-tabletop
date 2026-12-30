-- ================================================================
-- Плин ходу, непритомність і ресурси героя в бойовій сцені.
--
-- current_combatant_id — чий зараз хід (ставить next-turn / end-turn).
-- reaction_used — одна реакція між двома власними ходами (4.5).
-- assisted_round — раунд, у якому непритомному вже допомогли (5.3.3).
-- heroism_active — триває хід Передсмертного героїзму (5.4).
-- action_types_used — різні типи дій за бій: вдача пройдисвіта (7.3.1).
-- death_heroism_used — героїзм до наступного повноцінного відпочинку.
-- ================================================================

ALTER TABLE campaigns.combat_scenes
    ADD COLUMN IF NOT EXISTS current_combatant_id UUID
        REFERENCES campaigns.combatants(id) ON DELETE SET NULL;

ALTER TABLE campaigns.combatants
    ADD COLUMN IF NOT EXISTS reaction_used     BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS assisted_round    INTEGER,
    ADD COLUMN IF NOT EXISTS heroism_active    BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS action_types_used TEXT[]  NOT NULL DEFAULT '{}';

ALTER TABLE character_sheet.characters
    ADD COLUMN IF NOT EXISTS death_heroism_used BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE campaigns.combat_log_entries DROP CONSTRAINT IF EXISTS combat_log_entries_kind_check;
ALTER TABLE campaigns.combat_log_entries
    ADD CONSTRAINT combat_log_entries_kind_check
    CHECK (kind IN ('attack', 'dodge', 'initiative', 'death_save', 'damage', 'cast',
                    'action', 'assist', 'heroism', 'luck'));
