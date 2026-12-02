-- ================================================================
-- Вищі рівні навичок і характеристик.
--
--   * character_sheet.skills.value / base_value: 0..12 → 0..20.
--     Рівні 13–20 призначає лише майстер (гравцеві стелю 12 тримає
--     skill.controller.js, а не БД).
--   * npcs.npcs і bestiary.creatures: характеристики 1..6 → 1..8
--     (рівні 7–8 = навички 16+ у персонажа).
--
-- Імена автогенерованих CHECK залежать від того, яким шляхом схему
-- створено (init чи міграції), тому старі обмеження шукаємо за
-- визначенням, а не за іменем, і замінюємо іменованими. Повторний
-- запуск безпечний.
-- ================================================================

DO $$
DECLARE
  spec RECORD;
  con  RECORD;
BEGIN
  FOR spec IN
    SELECT * FROM (VALUES
      ('character_sheet', 'skills',    'value',        0, 20),
      ('character_sheet', 'skills',    'base_value',   0, 20),
      ('npcs',            'npcs',      'dexterity',    1, 8),
      ('npcs',            'npcs',      'body',         1, 8),
      ('npcs',            'npcs',      'intelligence', 1, 8),
      ('npcs',            'npcs',      'wisdom',       1, 8),
      ('npcs',            'npcs',      'charisma',     1, 8),
      ('bestiary',        'creatures', 'dexterity',    1, 8),
      ('bestiary',        'creatures', 'body',         1, 8),
      ('bestiary',        'creatures', 'intelligence', 1, 8),
      ('bestiary',        'creatures', 'wisdom',       1, 8),
      ('bestiary',        'creatures', 'charisma',     1, 8)
    ) AS t(schema_name, table_name, col, lo, hi)
  LOOP
    IF to_regclass(format('%I.%I', spec.schema_name, spec.table_name)) IS NULL THEN
      CONTINUE;
    END IF;

    -- Усі CHECK, що стосуються лише цієї колонки.
    FOR con IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.conrelid = format('%I.%I', spec.schema_name, spec.table_name)::regclass
        AND c.contype = 'c'
        AND array_length(c.conkey, 1) = 1
        AND a.attname = spec.col
    LOOP
      EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', spec.schema_name, spec.table_name, con.conname);
    END LOOP;

    EXECUTE format(
      'ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK (%I BETWEEN %s AND %s)',
      spec.schema_name, spec.table_name,
      spec.table_name || '_' || spec.col || '_check',
      spec.col, spec.lo, spec.hi
    );
  END LOOP;
END $$;
