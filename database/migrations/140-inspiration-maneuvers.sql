-- Види натхнення (1.3) з видачею через вузли дерева та маневри (4.6) як
-- дії в бою.

ALTER TABLE skill_tree.nodes
  ADD COLUMN IF NOT EXISTS inspiration_grants JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Кубики, які персонаж тримає. narrative_inspiration_die уже є (12);
-- game_inspiration_die — виданий умінням замість кубика за Харизмою.
ALTER TABLE character_sheet.characters
  ADD COLUMN IF NOT EXISTS combat_inspiration_die VARCHAR(10),
  ADD COLUMN IF NOT EXISTS game_inspiration_die   VARCHAR(10);

-- Новий маневр виконується з перешкодою, доки не вдасться вперше (4.2).
ALTER TABLE character_sheet.abilities
  ADD COLUMN IF NOT EXISTS mastered BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE abilities.entries
  ADD COLUMN IF NOT EXISTS action_cost       SMALLINT    NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS maneuver_skill    VARCHAR(40),
  ADD COLUMN IF NOT EXISTS maneuver_check    VARCHAR(10) NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS resist_skill      VARCHAR(40),
  ADD COLUMN IF NOT EXISTS damage_die        VARCHAR(10),
  ADD COLUMN IF NOT EXISTS damage_dice_count SMALLINT    NOT NULL DEFAULT 1;

ALTER TABLE abilities.entries DROP CONSTRAINT IF EXISTS abilities_entries_maneuver_check;
ALTER TABLE abilities.entries ADD CONSTRAINT abilities_entries_maneuver_check
  CHECK (maneuver_check IN ('none', 'defense', 'resist', 'contest', 'self'));

ALTER TABLE campaigns.combat_log_entries DROP CONSTRAINT IF EXISTS combat_log_entries_kind_check;
ALTER TABLE campaigns.combat_log_entries ADD CONSTRAINT combat_log_entries_kind_check
  CHECK (kind IN ('attack', 'dodge', 'initiative', 'death_save', 'damage', 'cast',
                  'action', 'assist', 'heroism', 'luck', 'maneuver', 'inspiration'));
