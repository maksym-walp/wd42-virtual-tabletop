-- ================================================================
-- Регіони — новий вид записів сервісу maps.
--
--   maps.regions            — запис (назва, типи, is_public, is_canonical);
--   maps.region_versions    — хронологічні версії лору (як location_versions:
--                             перша з start_year NULL — базова);
--   maps.map_regions        — розміщення регіону на конкретній мапі: колір і
--                             прозорість заливки для мапи + перевизначення
--                             для окремих шарів (lens_styles), видимість на
--                             шарах / у кампаніях, строк, підпис;
--   maps.map_region_shapes  — контури регіону на мапі для КОЖНОЇ версії
--                             регіону: polygons = [[[x,y],…],…] у нормалізованих
--                             координатах 0..1 (кілька частин — острови);
--   maps.region_members     — вкладеність: регіон містить локації та інші
--                             регіони (країна -> провінції). Цикли відсікає
--                             сервіс.
-- ================================================================

CREATE TABLE IF NOT EXISTS maps.regions (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by   UUID          NOT NULL,                 -- auth.users.id, cross-schema, no FK
    name         VARCHAR(200)  NOT NULL,
    types        VARCHAR(50)[] NOT NULL DEFAULT '{}',
    is_public    BOOLEAN       NOT NULL DEFAULT false,
    is_canonical BOOLEAN       NOT NULL DEFAULT false,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regions_created_by ON maps.regions(created_by);
CREATE INDEX IF NOT EXISTS idx_regions_is_public  ON maps.regions(is_public) WHERE is_public = true;

CREATE TABLE IF NOT EXISTS maps.region_versions (
    id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    region_id   UUID          NOT NULL REFERENCES maps.regions(id) ON DELETE CASCADE,
    start_year  INT,                        -- NULL = базова версія
    end_year    INT,                        -- NULL = безстроково
    description TEXT,
    gm_note     TEXT,
    image_url   VARCHAR(500),
    name        VARCHAR(200),               -- NULL = як у регіону
    types       VARCHAR(50)[],              -- NULL = як у регіону
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    CONSTRAINT region_versions_year_range_chk
      CHECK (start_year IS NULL OR end_year IS NULL OR start_year <= end_year)
);

CREATE INDEX IF NOT EXISTS idx_region_versions_region_id ON maps.region_versions(region_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_region_versions_year
  ON maps.region_versions(region_id, start_year) WHERE start_year IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_region_versions_base
  ON maps.region_versions(region_id) WHERE start_year IS NULL;

CREATE TABLE IF NOT EXISTS maps.map_regions (
    id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    map_id               UUID         NOT NULL REFERENCES maps.maps(id) ON DELETE CASCADE,
    region_id            UUID         NOT NULL REFERENCES maps.regions(id) ON DELETE CASCADE,
    color                VARCHAR(9)   NOT NULL DEFAULT '#d4af37',
    fill_opacity         NUMERIC(3,2) NOT NULL DEFAULT 0.25 CHECK (fill_opacity >= 0 AND fill_opacity <= 1),
    lens_styles          JSONB        NOT NULL DEFAULT '{}'::jsonb,  -- { lensId: { color?, fill_opacity?, hidden? } }
    lens_ids             UUID[]       NOT NULL DEFAULT '{}',          -- порожньо = на всіх шарах
    visible_campaign_ids UUID[]       NOT NULL DEFAULT '{}',          -- порожньо = всім, хто бачить мапу
    start_year           INT,
    end_year             INT,
    show_label           BOOLEAN      NOT NULL DEFAULT true,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT map_regions_year_range_chk
      CHECK (start_year IS NULL OR end_year IS NULL OR start_year <= end_year),
    UNIQUE (map_id, region_id)
);

CREATE INDEX IF NOT EXISTS idx_map_regions_map_id    ON maps.map_regions(map_id);
CREATE INDEX IF NOT EXISTS idx_map_regions_region_id ON maps.map_regions(region_id);
CREATE INDEX IF NOT EXISTS idx_map_regions_visible_campaign_ids ON maps.map_regions USING GIN (visible_campaign_ids);

CREATE TABLE IF NOT EXISTS maps.map_region_shapes (
    id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    map_region_id     UUID        NOT NULL REFERENCES maps.map_regions(id) ON DELETE CASCADE,
    region_version_id UUID        NOT NULL REFERENCES maps.region_versions(id) ON DELETE CASCADE,
    polygons          JSONB       NOT NULL DEFAULT '[]'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (map_region_id, region_version_id)
);

CREATE TABLE IF NOT EXISTS maps.region_members (
    id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    region_id          UUID        NOT NULL REFERENCES maps.regions(id) ON DELETE CASCADE,
    member_location_id UUID        REFERENCES maps.locations(id) ON DELETE CASCADE,
    member_region_id   UUID        REFERENCES maps.regions(id) ON DELETE CASCADE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT region_members_one_member_chk CHECK (num_nonnulls(member_location_id, member_region_id) = 1),
    CONSTRAINT region_members_not_self_chk CHECK (member_region_id IS NULL OR member_region_id <> region_id)
);

CREATE INDEX IF NOT EXISTS idx_region_members_region_id ON maps.region_members(region_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_region_members_location
  ON maps.region_members(region_id, member_location_id) WHERE member_location_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_region_members_region
  ON maps.region_members(region_id, member_region_id) WHERE member_region_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_region_members_member_location ON maps.region_members(member_location_id);
CREATE INDEX IF NOT EXISTS idx_region_members_member_region   ON maps.region_members(member_region_id);
