-- ================================================================
-- Зброя: «Модифікатор» → «Навичка» + власні модифікатори влучання.
--
-- 1. equipment.weapons.modifier (міграція 53) завжди означав, яка навичка
--    персонажа кидається разом зі зброєю ('universal' або ключ однієї з 20
--    навичок). Назва «модифікатор» плутала його з модифікаторами вузлів
--    дерева, тож колонка перейменовується на skill — значення й CHECK ті
--    самі.
--
-- 2. equipment.weapons.modifiers — справжні модифікатори зброї, у тому ж
--    форматі, що й skill_tree.nodes.modifiers (міграція 112):
--
--      { "id": "<uuid>", "target": "attack", "mode": "adv|dis|wadv|wdis|
--        bal|ext|bonus|rank_up|rank_down", "value": 1,
--        "situational": false, "note": "проти кіз" }
--
--    Для зброї target завжди 'attack' (влучання). Несituативні застосовуються
--    при кожній атаці цією зброєю, ситуативні гравець вмикає перемикачем у
--    вікні атаки трекера бою. JSONB, а не окрема таблиця — читаються й
--    пишуться цілим списком разом зі зброєю, як і modifiers вузла.
-- ================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'equipment' AND table_name = 'weapons' AND column_name = 'modifier'
  ) THEN
    ALTER TABLE equipment.weapons RENAME COLUMN modifier TO skill;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'equipment.weapons'::regclass AND conname = 'weapons_modifier_check'
  ) THEN
    ALTER TABLE equipment.weapons RENAME CONSTRAINT weapons_modifier_check TO weapons_skill_check;
  END IF;
END $$;

ALTER TABLE equipment.weapons
  ADD COLUMN IF NOT EXISTS modifiers JSONB NOT NULL DEFAULT '[]'::jsonb;
