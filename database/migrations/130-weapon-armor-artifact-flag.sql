-- ================================================================
-- Унікальні артефакти серед зброї й обладунків.
--
-- Окремий артефакт (equipment.artifacts, міграція 51) лишається для
-- предметів, що не є ні зброєю, ні обладунком. А зброя чи обладунок, що
-- водночас є унікальним артефактом, лишається ОДНИМ рядком у своїй таблиці
-- (той самий id для листа персонажа й колекцій) і лише отримує прапорець
-- та поля артефакта — тими самими колонками, що й у equipment.artifacts:
--
--   is_artifact — показувати запис і в переліку артефактів
--   creator     — творець (має сенс лише при is_artifact)
--   rarity      — common | uncommon | rare | legendary (так само)
--
-- Перелік артефактів збирає equipment.artifacts і ці прапорцеві рядки
-- (catalog.model.js, CATALOG_UNION). creator/rarity дублюються в трьох
-- таблицях свідомо: альтернатива — звʼязок «один предмет = два рядки» —
-- розвела б назву, зображення, видимість і колекції по двох id.
-- ================================================================

ALTER TABLE equipment.weapons
  ADD COLUMN IF NOT EXISTS is_artifact BOOLEAN     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS creator     VARCHAR(200),
  ADD COLUMN IF NOT EXISTS rarity      VARCHAR(20)
    CHECK (rarity IS NULL OR rarity IN ('common', 'uncommon', 'rare', 'legendary'));

ALTER TABLE equipment.armor
  ADD COLUMN IF NOT EXISTS is_artifact BOOLEAN     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS creator     VARCHAR(200),
  ADD COLUMN IF NOT EXISTS rarity      VARCHAR(20)
    CHECK (rarity IS NULL OR rarity IN ('common', 'uncommon', 'rare', 'legendary'));

CREATE INDEX IF NOT EXISTS idx_equipment_weapons_artifact ON equipment.weapons(is_artifact) WHERE is_artifact = true;
CREATE INDEX IF NOT EXISTS idx_equipment_armor_artifact   ON equipment.armor(is_artifact)   WHERE is_artifact = true;
