// Шаблони для POST /api/maps/locations/import і /api/maps/regions/import —
// JSONC (з коментарями), щоб людина чи LLM бачила допустимі поля прямо у
// файлі. Коментарі знімає stripJsonComments перед JSON.parse.
//
// Локації й регіони — записи лору з однаковою формою. Іконка й рівень
// видимості належать МІТЦІ на мапі, а не локації, тож тут їх немає (старі
// файли з marker_icon / marker_level імпортуються, ці поля ігноруються).

const KIND = {
  location: {
    endpoint: '/api/maps/locations/import',
    title: 'локацій',
    record: 'локацією',
    fields: 'Поля локації (базові)',
    example: `[
  {
    "name": "Вірантія",
    "types": ["capital", "city"],
    "is_public": false,
    "is_canonical": true,
    "versions": [
      {
        "start_year": null,
        "description": "Столиця Старого Легіону.",
        "gm_note": null
      },
      {
        "start_year": 500,
        "end_year": 599,
        "description": "Розквіт: центр торгівлі та магії.",
        "gm_note": null,
        "types": ["capital"]
      },
      {
        "start_year": 600,
        "description": "Руїни, поглинуті пустелею. [[1d6]] небезпеки за ніч.",
        "gm_note": "Під руїнами — запечатана крипта.",
        "name": "Руїни Вірантії",
        "types": ["ruin"]
      }
    ]
  }
]`,
  },
  region: {
    endpoint: '/api/maps/regions/import',
    title: 'регіонів',
    record: 'регіоном',
    fields: 'Поля регіону (базові)',
    example: `[
  {
    "name": "Королівство Арден",
    "types": ["країна"],
    "is_public": true,
    "is_canonical": true,
    "versions": [
      {
        "start_year": null,
        "description": "Північне королівство між горами й морем.",
        "gm_note": null
      },
      {
        "start_year": 812,
        "description": "Після розколу — дві ворожі половини.",
        "name": "Розколотий Арден",
        "types": ["країна", "зона війни"]
      }
    ]
  }
]`,
  },
};

function buildTemplate(kind) {
  const k = KIND[kind];
  return `// Шаблон імпорту ${k.title} для POST ${k.endpoint}.
// Масив об'єктів — кожен є окремим ${k.record} з хронологічними версіями.
// Запис з тим самим "id" або назвою, який ви вже можете редагувати,
// оновлюється (версії замінюються повністю), інакше створюється новий.
// Усі "image_url" стають null — зображення з чужого експорту тут не лежать
// на диску. Власником нових записів стає користувач, що робить імпорт.
// Контури регіонів на мапах і мітки локацій в імпорт не входять.
//
// ${k.fields}:
//   name         — обов'язкове, рядок (до 200)
//   types        — масив рядків-ключів типів для фільтра на мапі (або [])
//   is_public    — true / false (бачать усі, а не лише ви)
//   is_canonical — true / false (лише для майстра гри / адміністратора)
//   versions     — масив версій (див. нижче). Одна версія без "start_year"
//                  вважається базовою.
//
// Поля версії:
//   start_year   — рік, з якого версія активна (ціле), або null для базової
//   end_year     — рік, після якого версія більше не діє, або null (без межі)
//   description  — рядок або null. Підтримує [[1d6]] і [текст](URL).
//   gm_note      — рядок або null (лише для власника)
//   name         — назва саме в цей період, або null (=успадкувати базову)
//   types        — масив типів саме в цей період, або null (=успадкувати)
${k.example}
`;
}

export function buildLocationImportTemplate() {
  return buildTemplate('location');
}

export function buildRegionImportTemplate() {
  return buildTemplate('region');
}

// Records inside a maps collection carry "kind": "location" | "region".
export function buildMapsCollectionRecordTemplate() {
  return buildTemplate('location').replace(
    '//   name         — обов\'язкове',
    '//   kind         — "location" (за замовчуванням) або "region"\n//   name         — обов\'язкове',
  );
}
