# maps

Інтерактивні мапи світу та лор-записи, які на них розміщують. Порт **3013** (`/api/maps/` через Nginx), схема БД `maps`.

Поняття:
- **Мапа** — набір **шарів** (зображень, що змінюються за роками світу).
- **Локація** — лор-запис: хронологічні **версії** (опис, нотатка майстра, зображення, перевизначення назви й типів), типи, `is_public`, `is_canonical`. Іконки й рівня видимості в неї **немає**.
- **Мітка** — пара «точка на мапі + локація». Має власні іконку, рівень видимості (масштаб), видимість на шарах і в кампаніях, строк існування та **власні хронологічні версії** (у межах строку змінюють іконку чи рівень або ховають мітку). Версії локації мітку не ховають — лише міняють її підпис і типи.
- **Регіон** — лор-запис тієї самої форми, що й локація. Може **містити** локації та інші регіони (країна → провінції). На мапу він потрапляє не міткою, а **розміщенням**: колір і прозорість заливки для мапи з перевизначеннями для окремих шарів, видимість і **контури для кожної версії регіону**.
- **Колекції** об'єднують локації й регіони. Кожна мапа має власну **автоколекцію** (`collections.map_id`): до неї сервіс сам додає кожну закріплену на мапі локацію й кожен розміщений регіон. Прибрати мітку — не означає прибрати локацію з колекції.
- **Повʼязані** — спрямовані звʼязки між локаціями й регіонами (як звʼязки НІПів), з підписом і нотаткою.

Мапи автономні: до кампанії вони привʼязуються не тут, а записом `map` на Столі кампанії та рядком у `campaigns.campaign_maps` ([campaigns](campaigns.md)). Сервіс лише читає цей зв'язок, щоб вирішити, які мітки й регіони бачить гравець.

## Ендпоінти

Усі маршрути потребують `Authorization: Bearer <access-token>` (`requireAuth`, `JWT_ACCESS_SECRET`). Єдиний публічний — `GET /collections/public/:id`. Роутери: `/locations`, `/regions`, `/collections`, решта (корінь) → мапи (перші три змонтовані **раніше**, бо мапи володіють кореневим `/:id`). Помилки — `{ message }`; `409` при дубліку версії для року.

Права (`src/controllers/access.js`):
- **створювати** мапи, локації й регіони — лише `game_master` та `admin`; колекції — будь-хто;
- **читати мапу** — власник (`created_by`), будь-хто, якщо `is_public`, або `admin`; **писати** — власник чи `admin`;
- **локація / регіон** (`models/record-kinds.js`): писати й бачити `gm_note` — власник чи `admin`. Читати — ще й будь-хто, якщо `is_public`. **Приватний** запис сторонній бачить лише тоді, коли йому показано одну з його міток чи контурів: на власній мапі або на публічній мапі, де мітка чи контур перелічує кампанію (привʼязану до цієї мапи), учасником якої він є. `gm_note` такі читачі не бачать;
- **мітки й контури на мапі** (`placementShownToReaderSql`): власник мапи й адмін бачать усі. Решта бачить мітку чи контур публічного (або власного) запису, якщо в нього немає обмеження кампаніями чи він перелічує їхню кампанію. Мітку чи контур **приватного** запису — лише якщо перелічено їхню кампанію: без вибраних кампаній їх не бачить ніхто, крім власника мапи;
- **`is_canonical`** ставить і знімає лише `game_master`/`admin`, який може писати запис. Під час створення від GM/адміна прапорець за замовчуванням увімкнений;
- **колекція**: читати — власник, `is_public`, `admin`, а автоколекцію мапи — ще й читачі цієї мапи. Елементи фільтруються за правом читати сам запис. Писати — власник чи `admin`.

### Мапи (`/`)

| Метод | Шлях | Доступ | Тіло запиту | Відповідь |
|---|---|---|---|---|
| GET | `/` | авторизований | — | `200 { maps }` — власні + публічні (адмін: усі) |
| POST | `/` | `game_master` / `admin` | `{ name*, is_public? }` | `201 { map }` / `400` / `403` |
| GET | `/:id` | читання мапи | — | `200 { map }` (з `is_owner`) / `403` / `404` |
| PATCH | `/:id` | власник / `admin` | `{ name?, is_public?, preview_image_url?, preview_thumbnail_url?, scale_km_per_pixel?, scale_reference_width?, scale_reference_height? }` — `preview_*`: `undefined` — не чіпати, `null`/`''` — прибрати; лише `/uploads/…` або `https://`; мініатюра йде в парі з оригіналом. `scale_*`: `undefined` — не чіпати, `null` — скинути калібрування масштабу, інакше всі три поля разом (`scale_km_per_pixel` — додатне число, `scale_reference_width`/`scale_reference_height` — додатні цілі) | `200 { map }` / `400` / `403` / `404` |
| PATCH | `/:id/owner` | лише `admin` | `{ owner_username }` | `200 { map }` / `400` / `404` |
| DELETE | `/:id` | власник / `admin` | — | `204` (каскадно шари, версії, мітки, розміщення регіонів; автоколекція лишається без `map_id`) |
| GET | `/:mapId/export` | читання мапи | `?year=`, `?lens_id=`, `?aspect=` (ширина/висота зображення) | `200` — JSON «для ШІ», див. «Експорт для ШІ» |

### Шари (`/:mapId/lenses`)

Шар — іменована картинка мапи (напр. «Політична», «Фізична»); кожен має щонайменше одну версію зображення, привʼязану до року світу (`year`, може бути від'ємним; `NULL` — «позачасова»).

| Метод | Шлях | Доступ | Тіло запиту | Відповідь |
|---|---|---|---|---|
| GET | `/:mapId/lenses` | читання мапи | — | `200 { lenses }` (з `versions`) |
| POST | `/:mapId/lenses` | запис мапи | `{ name*, image_url*, year? }` — створює шар і його першу версію | `201 { lens }` / `400` |
| PATCH | `/:mapId/lenses/:lensId` | запис мапи | `{ name* }` — лише перейменування | `200 { lens }` / `404` |
| DELETE | `/:mapId/lenses/:lensId` | запис мапи | — | `204` / `404` |
| POST | `/:mapId/lenses/:lensId/versions` | запис мапи | `{ image_url*, year? }` | `201 { version }` / `400` / `409` (вже є версія на цей рік) |
| PATCH | `/:mapId/lenses/:lensId/versions/:versionId` | запис мапи | `{ image_url*, year? }` | `200 { version }` / `404` / `409` |
| DELETE | `/:mapId/lenses/:lensId/versions/:versionId` | запис мапи | — | `204` / `400` (єдину версію шару видаляти не можна) / `404` |

### Мітки (`/:mapId/pins`)

Мітка ставить локацію на мапу в нормалізованих координатах і має власний маркер.

| Метод | Шлях | Доступ | Тіло запиту | Відповідь |
|---|---|---|---|---|
| GET | `/:mapId/pins` | читання мапи | — | `200 { pins }`. Кожна мітка має: власні поля; `versions` (власні версії); з локації — `location_name`, `location_types` і `location_versions` (датовані перевизначення назви й типів). Власник/адмін бачить усі мітки (з повним `visible_campaign_ids`). Решта бачить мітки публічних локацій без обмеження кампанією, а також мітки, що перелічують кампанію, привʼязану до цієї мапи (`campaigns.campaign_maps`), учасником якої є глядач (ГМ або власник приєднаного персонажа). Мітку приватної локації — лише в другому випадку. Контекст рахується на сервері, не з `?campaign_id`. Має `location_is_public` |
| POST | `/:mapId/pins` | запис мапи | `{ location_id*, x_coordinate*, y_coordinate*, marker_icon?, marker_level?, min_zoom?, max_zoom?, lens_ids?, visible_campaign_ids?, start_year?, end_year? }` | `201 { pin }` / `400`. Локація потрапляє в автоколекцію мапи |
| PATCH | `/:mapId/pins/:pinId` | запис мапи | ті самі поля без `location_id` (повна заміна) | `200 { pin }` / `400` / `404` |
| DELETE | `/:mapId/pins/:pinId` | запис мапи | — | `204` / `404` |
| POST | `/:mapId/pins/:pinId/versions` | запис мапи | `{ start_year*, end_year?, marker_icon?, marker_level?, is_hidden? }` | `201 { version }` / `400` / `409` (вже є версія на цей рік) |
| PATCH | `/:mapId/pins/:pinId/versions/:versionId` | запис мапи | ті самі поля | `200 { version }` / `404` / `409` |
| DELETE | `/:mapId/pins/:pinId/versions/:versionId` | запис мапи | — | `204` / `404` |

Валідація:
- координати — числа `0..1`;
- `marker_icon` — URL `/uploads/…`, `/map-markers/…`, `https://…` або короткий емодзі (≤ 16 символів);
- `marker_level` — ціле 1–4: 4 видно на будь-якому масштабі, 1 — лише при сильному наближенні;
- `min_zoom`/`max_zoom` — цілі ≥ 0, `min_zoom ≤ max_zoom` (застарілі, фронтенд їх не використовує);
- `lens_ids` — масив UUID **шарів цієї мапи**;
- `visible_campaign_ids` — масив UUID кампаній (перевіряється лише форма, не існування; порожній = без обмеження);
- `start_year ≤ end_year` — строк існування мітки; порожні межі — без обмеження.

Закріпити можна будь-яку локацію, яку користувач бачить напряму: власну, публічну або будь-яку для `admin`.

Версії мітки діють від `start_year` до `end_year` (порожній `end_year` — до наступної версії). `marker_icon`/`marker_level` версії: `null` — як у мітки. `is_hidden` ховає мітку в ці роки.

### Регіони на мапі (`/:mapId/regions`)

| Метод | Шлях | Доступ | Тіло запиту | Відповідь |
|---|---|---|---|---|
| GET | `/:mapId/regions` | читання мапи | — | `200 { regions }`: розміщення з `region_name`, `region_types`, компактними `region_versions` (`id`, роки, `name`, `types`) і `shapes` (`[{ region_version_id, polygons }]`). Фільтр видимості для гравців такий самий, як у міток (з `region_is_public`) |
| POST | `/:mapId/regions` | запис мапи | `{ region_id*, color?, fill_opacity?, lens_styles?, lens_ids?, visible_campaign_ids?, start_year?, end_year?, show_label? }` | `201 { region }` / `400` / `409` (регіон уже на мапі). Регіон потрапляє в автоколекцію |
| PATCH | `/:mapId/regions/:mapRegionId` | запис мапи | ті самі поля без `region_id`; пропущені лишаються як були | `200 { region }` / `400` / `404` |
| DELETE | `/:mapId/regions/:mapRegionId` | запис мапи | — | `204` (разом з контурами) |
| PUT | `/:mapId/regions/:mapRegionId/shapes/:regionVersionId` | запис мапи | `{ polygons }` | `200 { shape }`; порожній масив прибирає контур (`204`). `404`, якщо версія належить іншому регіону |
| DELETE | `/:mapId/regions/:mapRegionId/shapes/:regionVersionId` | запис мапи | — | `204` / `404` |

Поля розміщення:
- `color` — `#rrggbb[aa]`, за замовчуванням `#d4af37`;
- `fill_opacity` — 0..1, за замовчуванням 0.25;
- `lens_styles` — `{ <lensId>: { color?, fill_opacity?, hidden? } }`, лише шари цієї мапи; порожні перевизначення відкидаються;
- `polygons` — масив частин контуру (острови), кожна — `[[x, y], …]` у `0..1`, щонайменше 3 точки, не замкнена. Не більше 50 частин і 5000 точок.

На фронтенді для року береться версія регіону, що діє, і її контур на цій мапі. Якщо в цієї версії контуру немає, береться контур найближчої попередньої версії, що його має, потім базової (`constants/maps.js`: `resolveRegionShape`).

### Локації (`/locations`) і регіони (`/regions`)

Однаковий набір маршрутів для обох видів (`routes/record.routes.js`, фабрики `controllers/record.controller.js` і `models/record.model.js`). Нижче `<kind>` — `locations` або `regions`, у відповіді ключ `location`/`region` (`locations`/`regions` для списку).

| Метод | Шлях | Доступ | Тіло запиту | Відповідь |
|---|---|---|---|---|
| GET | `/<kind>` | авторизований | `?scope=mine\|canonical\|user`, `?search=` (назва чи назва версії) | `200 { <kind> }` — власні + публічні (адмін: усі), з `versions`, `is_owner`, `owner_username`; `gm_note` лише у власних |
| GET | `/<kind>/types` | авторизований | — | `200 { types }` — усі типи видимого каталогу (база + версії), для підказок |
| POST | `/<kind>` | `game_master` / `admin` | `{ name*, types?, is_public?, is_canonical?, ...поля першої версії }` | `201` — запис разом з базовою версією |
| GET | `/<kind>/export` | авторизований | `?id=` для одного | `200 [ записи з versions ]` — масив у форматі імпорту; з `gm_note`, тому лише власна бібліотека або власник/адмін для `?id` (`403` інакше) |
| POST | `/<kind>/import` | `game_master` / `admin` | масив записів | `201 { imported, created, updated }` / `400` (не масив) |
| GET | `/<kind>/:id` | див. права | — | `200` з `versions`, `is_owner`, `parents` (регіони, що містять запис), `maps` (читабельні мапи, де він розміщений); у регіону ще `members` (вкладені локації й регіони) / `403` / `404` |
| PATCH | `/<kind>/:id` | власник / `admin` | `{ name*, types?, is_public?, is_canonical? }` — лише базові поля; пропущені прапорці лишаються як були | `200` |
| PATCH | `/<kind>/:id/canonical` | GM/`admin`, який може писати запис | `{ is_canonical }` | `200` / `403` |
| PATCH | `/<kind>/:id/owner` | лише `admin` | `{ owner_username }` | `200` / `400` / `404` |
| DELETE | `/<kind>/:id` | власник / `admin` | — | `204` (каскадно мітки / розміщення, членство, звʼязки) |
| POST | `/<kind>/:id/versions` | власник / `admin` | поля версії | `201 { version }` / `400` / `409` |
| PATCH | `/<kind>/:id/versions/:versionId` | власник / `admin` | поля версії | `200 { version }` / `404` / `409` |
| DELETE | `/<kind>/:id/versions/:versionId` | власник / `admin` | — | `204` / `400` (єдину версію видаляти не можна) / `404` |
| GET | `/<kind>/:id/relations` | читання запису | — | `200 { outgoing: [{ id, target_type, target_id, target, label, note }], incoming: [{ id, source_type, source_id, source, label, note }] }` — невидимі глядачу записи відфільтровано |
| POST | `/<kind>/:id/relations` | власник / `admin` | `{ target_type ('location'\|'region'), target_id, label* (≤100), note? }` | `201 { relation }` / `400` (зокрема звʼязок із собою) / `404` ціль невидима / `409` звʼязок із цією ціллю вже є |
| PATCH | `/<kind>/:id/relations/:relationId` | власник / `admin` | `{ label*, note? }` | `200` / `404` |
| DELETE | `/<kind>/:id/relations/:relationId` | власник / `admin` | — | `204` / `404` |
| POST | `/regions/:id/members` | власник регіону / `admin` | `{ member_type ('location'\|'region'), member_id }` | `201 { membership }` / `400` (цикл: регіон не може містити сам себе, зокрема через вкладені) / `404` (запис невидимий) / `409` (уже вкладений) |
| DELETE | `/regions/:id/members/:membershipId` | власник регіону / `admin` | — | `204` / `404` |

**Базові поля**:
- `name`;
- `types` — масив довільних ключів, до 50 символів кожен, не більше 50 ключів; білого списку немає;
- `is_public`, `is_canonical`.

Старі поля `marker_icon`/`marker_level` у тілі запиту чи файлі імпорту ігноруються.

**Версії** — хронологічні знімки:
- `start_year`/`end_year` — діапазон років, коли версія діє (порожній `end_year` — безстроково, `start_year ≤ end_year`);
- `description` і `gm_note` — rich-text HTML; `gm_note` бачить лише власник/адмін;
- `image_url` — `/uploads/…` або `https://`;
- необовʼязкові перевизначення `name` (≤ 200) і `types` (`null` — успадкувати від запису).

Перша версія — базова, перевизначень у неї немає. Другої версії з тим самим `start_year` бути не може (`409`).

Експорт/імпорт:
- файл несе `gm_note` і версії без `id`;
- прибираються `id`, `created_by`, `created_at`, `updated_at`, `owner_username`, `is_owner`;
- імпорт прибирає некоректні типи (порожнє замість помилки);
- запис, що збігається за `id` чи назвою з тим, який імпортер може писати, оновлюється, а його версії замінюються повністю;
- `is_canonical` від GM/адміна — `true`, якщо у файлі не `false`;
- власник нових записів — імпортер;
- контури й мітки в імпорт не входять.

### Колекції (`/collections`)

Ті самі маршрути, що й у колекцій інших каталогів (див. [npcs](npcs.md)): `GET /public/:id` (без авторизації, лише публічні записи), `GET /` (`?search=`, `?scope=mine|canonical|user`, `?map_id=` — автоколекція мапи), `POST /`, `POST /import`, `GET /:id/export`, `GET /:id`, `PUT /:id`, `PATCH /:id/owner` (admin), `PATCH /:id/canonical` (GM/admin), `DELETE /:id`, `POST /:id/items { item_id, item_type? }`, `DELETE /:id/items/:recordId`.

Елементи колекції (`items`) — `[{ kind: 'location'|'region', id, name, types, is_public, is_canonical }]`. Без `item_type` id шукається спершу серед локацій, потім серед регіонів. Додати можна будь-який запис, який власник колекції бачить напряму.

Експорт віддає колекцію з повними записами (`items` з полем `kind`). Імпорт приймає той самий формат; вкладені записи імпортує лише GM/адмін, решта отримує `items_skipped`.

### Експорт для ШІ (`GET /:mapId/export`)

Один JSON з усім, що глядач може бачити на мапі, плюс готові просторові факти (`utils/map-export.js`, чиста функція без БД; зчитування — `controllers/map-export.controller.js`, пакетні запити — `models/map-export.model.js` і `findManyWithVersions` у `record.model.js`). Моделі погано рахують геометрію з голих координат, тому в файл покладено готові відповіді.

Параметри: `year` (ціле), `lens_id` (шар цієї мапи) і `aspect` задають стан, для якого рахуються похідні факти й прапорець `in_overview`. Це стан, який малюється на зображенні. Без них береться базовий стан без фільтра за шаром, а сітка — за `scale_reference_*` чи квадратна. JSON завжди містить **усі** хронологічні версії.

Видимість та сама, що в `GET /:mapId/pins` і `/regions`: власник мапи й адмін бачать усе (з `visible_campaign_ids`), решта лише те, що їм показано (правило приватності з міграції 136). `gm_note` лише в записах, які глядач може редагувати.

Корінь: `schema_version`, `exported_at`, `readme` (пояснення систем координат для моделі), `map` (масштаб, шари, `years` — усі роки, що трапляються), `view` (`year`, `lens_id`, `image_file`, `grid`), `locations`, `pins`, `regions`, `collections`. Записи посилаються один на одного за `id`.

Похідні факти:
- Сітка: 10 стовпців `A–J`, рядки підібрано так, щоб клітинки були майже квадратні (`cell`, `grid.cell_labels`).
- Координати: нормалізовані `x`,`y` (0..1, `y` зверху), `px` і `km` від лівого верхнього кута (лише з масштабом; без нього відстані в одиницях `map_width`).
- Мітка: `n`, `region_containing` (найвужчий регіон навколо, point-in-polygon) і `regions_containing`, `nearest` (до 5 найближчих міток із `distance`, `bearing_deg` і `bearing` як «пн-сх»; пн = угору).
- Регіон: `area_km2`, `centroid`, `bbox`, `cells`, `adjacent_regions` (контури ближче за 0,4 % діагоналі), `contains_pins`, `shapes` з усіма контурами та `shown_shape_version_id` для обраного року.

Версії, що діють на `year`, і контур регіону обираються тими самими правилами, що й на фронтенді (`constants/maps.js`); логіка продубльована в `utils/map-export.js` свідомо, бо зображення малюється з JSON на клієнті.

Зображення: кнопка «Експорт для ШІ» в шапці мапи (`MapView.jsx`) завантажує два файли `<назва>_<рік|all>_map.json` і `_overview.jpg`. Малює `utils/mapOverviewImage.js` лише з даних JSON: довша сторона ≤ 1568 px, підписана сітка, контури регіонів із назвами, мітки-кружки з номерами `n`, підпис «мапа · рік · шар». Якщо зображення зібрати не вдалось (завелике чи заблоковане CORS), завантажується лише JSON.

### Масштаб і рулетка

Мапа може мати **масштаб**: власник клікає дві точки на зображенні активного шару та вказує реальну відстань між ними в км (фронтенд: `pages/MapView.jsx`, режим калібрування); сервер зберігає виведене `scale_km_per_pixel` разом із пікс. розмірами зображення, яке було активним під час калібрування (`scale_reference_width`/`scale_reference_height`).

Шари можуть мати різну роздільність зображення, але спільне співвідношення сторін (мітки рендеряться консистентно в нормалізованих координатах на будь-якому шарі), тож один масштаб лишається коректним при перемиканні шарів: клієнт завжди множить нормалізовані координати на ЗБЕРЕЖЕНІ `scale_reference_width`/`scale_reference_height`, а не на натуральні піксельні розміри поточного зображення (`constants/maps.js`: `mapScale`, `segmentKm`, `pathLengthKm`, `polygonAreaKm2`).

Сам інструмент рулетки (вимірювання відстані по складній ламаній і, за явним замиканням фігури, площі) доступний усім учасникам столу, які можуть читати мапу — не лише власнику; неактивний, якщо масштаб не задано. Його стан (точки, відстань/площа) не зберігається на сервері й не синхронізується між гравцями: це локальний ефемерний оверлей (`components/map/MapCanvas.jsx`), що зникає при вимкненні інструмента, початку нового вимірювання або переході з мапи.

Контури регіонів малюються тим самим механізмом, що й рулетка (`MapCanvas.jsx`: `RegionDraft`):
- клік додає точку, клік біля першої точки (≥ 3 точки) замикає частину контуру;
- вершини готових частин можна перетягувати, правий клік видаляє вершину;
- є «крок назад» і «прибрати частину»;
- площа показується, якщо задано масштаб;
- контур зберігається для обраної у панелі версії регіону (`PUT …/shapes/:regionVersionId`).

## Схема БД

Сервіс володіє схемою `maps` (міграції 35–38 — створення, 61, 64–66, `67-location-multi-type-version-range`, 84, `125-maps-scale`, `132-map-pins-own-marker-and-versions`, `133-maps-records-public-canon`, `134-maps-regions`, `135-maps-collections-and-relations`, `136-maps-backfill-public-locations`):

- `maps.maps` — `created_by`, `name`, `is_public`, `preview_image_url`, `preview_thumbnail_url`, `scale_km_per_pixel`, `scale_reference_width`, `scale_reference_height`, часові мітки.
- `maps.map_lenses` — `map_id` (FK `CASCADE`), `name`.
- `maps.map_lens_versions` — `map_lens_id` (FK `CASCADE`), `year` (nullable), `image_url`; унікальність пари (шар, рік).
- `maps.map_pins`:
  - `map_id` (FK `CASCADE`), `location_id` (FK `CASCADE`);
  - `x_coordinate`, `y_coordinate` (0..1);
  - `marker_icon`, `marker_level` (1–4);
  - `min_zoom`, `max_zoom`;
  - `lens_ids UUID[]`, `visible_campaign_ids UUID[]` (голі UUID кампаній);
  - `start_year`, `end_year`.
- `maps.map_pin_versions` — `pin_id` (FK `CASCADE`), `start_year` (NOT NULL), `end_year`, `marker_icon`, `marker_level`, `is_hidden`; `UNIQUE (pin_id, start_year)`.
- `maps.locations` / `maps.regions` — `created_by`, `name`, `types VARCHAR(50)[]`, `is_public`, `is_canonical`.
- `maps.location_versions` / `maps.region_versions` — FK `CASCADE` на запис, `start_year`, `end_year`, `description`, `gm_note`, `image_url`, перевизначення `name`/`types`; одна базова (`start_year IS NULL`) і не більше однієї на рік.
- `maps.map_regions`:
  - `map_id`, `region_id` (обидва FK `CASCADE`, пара унікальна);
  - `color`, `fill_opacity`, `lens_styles JSONB`;
  - `lens_ids`, `visible_campaign_ids`;
  - `start_year`, `end_year`, `show_label`.
- `maps.map_region_shapes` — `map_region_id`, `region_version_id` (обидва FK `CASCADE`, пара унікальна), `polygons JSONB`.
- `maps.region_members` — `region_id` і рівно одне з `member_location_id`/`member_region_id` (FK `CASCADE`, без членства в собі).
- `maps.collections` — `created_by`, `name`, `description`, `is_public`, `is_canonical`, `image_url`, `image_crop`, `map_id` (UNIQUE, FK `SET NULL`: після видалення мапи колекція лишається звичайною).
- `maps.collection_items` — `collection_id` і рівно одне з `location_id`/`region_id` (FK `CASCADE`).
- `maps.record_relations` — рівно одне з `source_location_id`/`source_region_id` і одне з `target_location_id`/`target_region_id` (FK `CASCADE`), `label`, `note`, `created_by`; унікальна пара (джерело, ціль), без звʼязку із собою.

Міграція 132 переносить іконку й рівень з локацій на їхні мітки, а перевизначення з версій локацій — у версії міток. Строк мітки без меж вона підтягує до меж датованих версій локації, щоб мітки не зʼявилися там, де раніше їх ховали версії локації. Міграція 135 створює автоколекцію кожної наявної мапи з уже закріпленими локаціями. Міграція 136 робить публічними локації, що мають мітку без обмеження кампаніями на публічній мапі, щоб ці мітки не зникли в гравців після того, як приватність почала ховати мітки.

Міжсхемні читання:
- `campaigns.campaign_maps`, `campaigns.campaigns`, `campaigns.campaign_characters`, `character_sheet.characters` (членство в кампанії) — лише для видимості міток і регіонів;
- `auth.users` — `owner_username`, зміна власника.

Локації та їхній `id` використовують [chronology](chronology.md) (`location_id` події) і Стіл кампанії (запис `location`). На локації й регіони можна послатися внутрішніми посиланнями (`entityRegistry`: види `location`, `region`, `map_collection`).

Зображення завантажуються через [media](media.md): `map-lenses`, `map-preview`, `location`, `region`, `marker-icon`.

## Змінні оточення

- `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` — спільна БД (`src/config/db.js`).
- `JWT_ACCESS_SECRET` — перевірка access-токена.
- `FRONTEND_URL` — origin для CORS (за замовчуванням `http://localhost`).
- `PORT` — порт сервіса (за замовчуванням `3013`).

## Тести

```bash
cd services/maps
npm install
npm test
```

Jest, у `src/**/__tests__` (контролери, моделі). Сервіс не входить до матриці `test-backend` у `.github/workflows/deploy.yml`, тож у CI його тести не запускаються.
