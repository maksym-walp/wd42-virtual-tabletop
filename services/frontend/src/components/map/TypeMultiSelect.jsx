import { useMemo } from 'react';
import MultiSelectDropdown from '../ui/MultiSelectDropdown';

// Type keys of a location / region: a dropdown of checkboxes over the types
// that already exist (on this map, or in the visible catalog — `knownTypes`),
// with search and "+ Додати «…»" for a brand-new type. value: string[].
export default function TypeMultiSelect({ value = [], onChange, knownTypes = [], placeholder = 'Без типу' }) {
  const options = useMemo(() => {
    const all = [...new Set([...(knownTypes || []), ...value].filter(Boolean))];
    all.sort((a, b) => a.localeCompare(b, 'uk'));
    return all.map((t) => ({ key: t, label: t }));
  }, [knownTypes, value]);

  const handleCreate = (text) => {
    const t = text.trim().slice(0, 50);
    if (t && !value.includes(t)) onChange([...value, t]);
  };

  return (
    <MultiSelectDropdown
      options={options}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      searchable
      onCreate={handleCreate}
      createLabel="Новий тип"
    />
  );
}
