// Спосіб перевірки маневру (4.6). Ключі — як у abilities.entries.maneuver_check.
export const MANEUVER_CHECKS = [
  { key: 'none',    label: 'Без перевірки' },
  { key: 'defense', label: 'Проти захисту цілі' },
  { key: 'resist',  label: 'Опір цілі (складність 6 + L + S)' },
  { key: 'contest', label: 'Змагання' },
  { key: 'self',    label: 'Самоперевірка' },
];

export const MANEUVER_CHECK_LABEL = Object.fromEntries(MANEUVER_CHECKS.map((c) => [c.key, c.label]));

// Складність перешкоди середовища за рівнем: 4C + 1 (4.6.3).
export const DIFFICULTY_LEVELS = [
  { value: 5, label: 'Примітивне (5)' },
  { value: 9, label: 'Просте (9)' },
  { value: 13, label: 'Середнє (13)' },
  { value: 17, label: 'Комплексне (17)' },
  { value: 21, label: 'Надзвичайно складне (21)' },
];
