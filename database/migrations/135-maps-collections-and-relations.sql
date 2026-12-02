-- ================================================================
-- Колекції записів сервісу maps (локації й регіони разом) та
-- «повʼязані» записи між локаціями й регіонами.
--
--   maps.collections      — як npcs/bestiary-колекції + is_canonical;
--                           map_id — автоколекція мапи (одна на мапу):
--                           сервіс сам додає до неї кожну локацію, яку
--                           закріплюють на цій мапі, і кожен регіон, який
--                           на ній розміщують.
--   maps.collection_items — рівно одне з location_id / region_id (обидва —
--                           справжні FK, тож видалення запису чистить
--                           членство каскадом).
--   maps.record_relations — спрямований звʼязок «ціль — це label для
--                           джерела» (як npcs.npc_relationships); кожен бік —
--                           рівно одне з *_location_id / *_region_id.
-- ================================================================

CREATE TABLE IF NOT EXISTS maps.collections (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by   UUID         NOT NULL,                 -- auth.users.id, cross-schema, no FK
    name         VARCHAR(200) NOT NULL,
    description  TEXT,
    is_public    BOOLEAN      NOT NULL DEFAULT false,
    is_canonical BOOLEAN      NOT NULL DEFAULT false,
    image_url    VARCHAR(500),
    image_crop   JSONB,
    map_id       UUID         UNIQUE REFERENCES maps.maps(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_maps_collections_created_by ON maps.collections(created_by);
CREATE INDEX IF NOT EXISTS idx_maps_collections_is_public  ON maps.collections(is_public) WHERE is_public = true;

CREATE TABLE IF NOT EXISTS maps.collection_items (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    collection_id UUID        NOT NULL REFERENCES maps.collections(id) ON DELETE CASCADE,
    location_id   UUID        REFERENCES maps.locations(id) ON DELETE CASCADE,
    region_id     UUID        REFERENCES maps.regions(id) ON DELETE CASCADE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT collection_items_one_item_chk CHECK (num_nonnulls(location_id, region_id) = 1)
);

CREATE INDEX IF NOT EXISTS idx_maps_collection_items_collection ON maps.collection_items(collection_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_maps_collection_items_location
  ON maps.collection_items(collection_id, location_id) WHERE location_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_maps_collection_items_region
  ON maps.collection_items(collection_id, region_id) WHERE region_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_maps_collection_items_location ON maps.collection_items(location_id);
CREATE INDEX IF NOT EXISTS idx_maps_collection_items_region   ON maps.collection_items(region_id);

CREATE TABLE IF NOT EXISTS maps.record_relations (
    id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    source_location_id UUID         REFERENCES maps.locations(id) ON DELETE CASCADE,
    source_region_id   UUID         REFERENCES maps.regions(id)   ON DELETE CASCADE,
    target_location_id UUID         REFERENCES maps.locations(id) ON DELETE CASCADE,
    target_region_id   UUID         REFERENCES maps.regions(id)   ON DELETE CASCADE,
    label              VARCHAR(100) NOT NULL,
    note               TEXT,
    created_by         UUID         NOT NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT record_relations_one_source_chk CHECK (num_nonnulls(source_location_id, source_region_id) = 1),
    CONSTRAINT record_relations_one_target_chk CHECK (num_nonnulls(target_location_id, target_region_id) = 1),
    CONSTRAINT record_relations_not_self_chk CHECK (
      (source_location_id IS NULL OR target_location_id IS NULL OR source_location_id <> target_location_id)
      AND (source_region_id IS NULL OR target_region_id IS NULL OR source_region_id <> target_region_id)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_record_relations_pair ON maps.record_relations (
  COALESCE(source_location_id, source_region_id),
  COALESCE(target_location_id, target_region_id)
);
CREATE INDEX IF NOT EXISTS idx_record_relations_source_location ON maps.record_relations(source_location_id);
CREATE INDEX IF NOT EXISTS idx_record_relations_source_region   ON maps.record_relations(source_region_id);
CREATE INDEX IF NOT EXISTS idx_record_relations_target_location ON maps.record_relations(target_location_id);
CREATE INDEX IF NOT EXISTS idx_record_relations_target_region   ON maps.record_relations(target_region_id);

-- --- автоколекція кожної наявної мапи + закріплені на ній локації --
INSERT INTO maps.collections (created_by, name, map_id, is_public)
SELECT m.created_by, m.name, m.id, m.is_public
  FROM maps.maps m
 WHERE NOT EXISTS (SELECT 1 FROM maps.collections c WHERE c.map_id = m.id);

INSERT INTO maps.collection_items (collection_id, location_id)
SELECT DISTINCT c.id, p.location_id
  FROM maps.map_pins p
  JOIN maps.collections c ON c.map_id = p.map_id
ON CONFLICT DO NOTHING;
