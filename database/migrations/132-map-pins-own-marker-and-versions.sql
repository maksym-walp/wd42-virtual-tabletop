-- ================================================================
-- Мітки ≠ локації.
--
-- Локація — це лор (версії, опис, типи, зображення); мітка — це пара
-- «точка на мапі + локація». Іконка й рівень видимості (масштаб)
-- переїжджають з maps.locations / maps.location_versions на саму
-- мітку, а хронологія мітки (зміна іконки/рівня або приховування в
-- певні роки) живе в новій maps.map_pin_versions.
--
-- Строк мітки (map_pins.start_year/end_year) лишається «загальним
-- часом існування» мітки; версії діють всередині нього. Версії
-- локації мітку більше НЕ ховають — раніше фронтенд ховав мітку, коли
-- рік був поза першою датованою версією локації (pinExistsInYear);
-- щоб це не зламалось, строк мітки без меж підтягується до меж
-- датованих версій її локації (проміжки між версіями не переносяться).
-- ================================================================

-- --- map_pins: власна іконка + рівень ----------------------------
ALTER TABLE maps.map_pins
  ADD COLUMN IF NOT EXISTS marker_icon  VARCHAR(500),
  ADD COLUMN IF NOT EXISTS marker_level SMALLINT;

DO $$ BEGIN
  ALTER TABLE maps.map_pins ADD CONSTRAINT map_pins_marker_level_chk
    CHECK (marker_level IS NULL OR marker_level BETWEEN 1 AND 4);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- --- хронологічні версії мітки -----------------------------------
CREATE TABLE IF NOT EXISTS maps.map_pin_versions (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    pin_id       UUID         NOT NULL REFERENCES maps.map_pins(id) ON DELETE CASCADE,
    start_year   INT          NOT NULL,
    end_year     INT,                       -- NULL = безстроково
    marker_icon  VARCHAR(500),              -- NULL = як у мітки
    marker_level SMALLINT,                  -- NULL = як у мітки
    is_hidden    BOOLEAN      NOT NULL DEFAULT false,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT map_pin_versions_year_range_chk CHECK (end_year IS NULL OR start_year <= end_year),
    CONSTRAINT map_pin_versions_marker_level_chk CHECK (marker_level IS NULL OR marker_level BETWEEN 1 AND 4),
    UNIQUE (pin_id, start_year)
);

CREATE INDEX IF NOT EXISTS idx_map_pin_versions_pin_id ON maps.map_pin_versions(pin_id);

-- --- перенос даних (лише поки колонки ще на локаціях) ------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'maps' AND table_name = 'locations' AND column_name = 'marker_icon'
  ) THEN
    -- базова іконка/рівень локації -> кожна її мітка
    UPDATE maps.map_pins p
       SET marker_icon  = COALESCE(p.marker_icon, l.marker_icon),
           marker_level = COALESCE(p.marker_level, l.marker_level)
      FROM maps.locations l
     WHERE l.id = p.location_id;

    -- перевизначення іконки/рівня в датованих версіях локації -> версії міток
    INSERT INTO maps.map_pin_versions (pin_id, start_year, end_year, marker_icon, marker_level)
    SELECT p.id, v.start_year, v.end_year, v.marker_icon, v.marker_level
      FROM maps.location_versions v
      JOIN maps.map_pins p ON p.location_id = v.location_id
     WHERE v.start_year IS NOT NULL
       AND (v.marker_icon IS NOT NULL OR v.marker_level IS NOT NULL)
    ON CONFLICT (pin_id, start_year) DO NOTHING;

    -- строк мітки: межі датованих версій локації
    UPDATE maps.map_pins p
       SET start_year = b.first_start
      FROM (
        SELECT location_id, MIN(start_year) AS first_start
          FROM maps.location_versions
         WHERE start_year IS NOT NULL
         GROUP BY location_id
      ) b
     WHERE b.location_id = p.location_id
       AND p.start_year IS NULL
       AND (p.end_year IS NULL OR b.first_start <= p.end_year);

    UPDATE maps.map_pins p
       SET end_year = last_v.end_year
      FROM (
        SELECT DISTINCT ON (location_id) location_id, end_year
          FROM maps.location_versions
         WHERE start_year IS NOT NULL
         ORDER BY location_id, start_year DESC
      ) last_v
     WHERE last_v.location_id = p.location_id
       AND last_v.end_year IS NOT NULL
       AND p.end_year IS NULL
       AND (p.start_year IS NULL OR p.start_year <= last_v.end_year);

    ALTER TABLE maps.locations
      DROP COLUMN IF EXISTS marker_icon,
      DROP COLUMN IF EXISTS marker_level;
  END IF;
END $$;

ALTER TABLE maps.location_versions DROP CONSTRAINT IF EXISTS location_versions_marker_level_chk;
ALTER TABLE maps.location_versions
  DROP COLUMN IF EXISTS marker_icon,
  DROP COLUMN IF EXISTS marker_level;
