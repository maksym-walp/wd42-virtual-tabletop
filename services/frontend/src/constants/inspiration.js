// Три види натхнення (1.3). Кубик додається до d20; за один кидок — лише одне.
export const INSPIRATION_KINDS = [
  { key: 'game',      label: 'Ігрове',    hint: 'будь-який кидок d20' },
  { key: 'combat',    label: 'Бойове',    hint: 'лише в бою' },
  { key: 'narrative', label: 'Наративне', hint: 'лише поза боєм' },
];

export const INSPIRATION_LABEL = Object.fromEntries(INSPIRATION_KINDS.map((k) => [k.key, k.label]));
