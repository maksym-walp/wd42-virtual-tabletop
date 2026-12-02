import { useState } from 'react';
import Sheet from '../ui/Sheet';
import Button from '../ui/Button';
import mapsApi, { regionsApi } from '../../api/maps';
import { DEFAULT_REGION_COLOR, DEFAULT_REGION_OPACITY } from '../../constants/maps';
import RecordFields from './RecordFields';
import RecordVersionFields from './RecordVersionFields';
import RecordPicker from './RecordPicker';
import RegionStyleFields from './RegionStyleFields';

const EMPTY_BASE = { name: '', types: [], is_public: false, is_canonical: true };
const EMPTY_VERSION = { start_year: null, description: '', gm_note: '', image_url: null };

// Puts a region on the map: pick an existing one (collection → search →
// region) or create a new one, choose its fill; then the page switches to
// contour drawing for it (onPlaced(placement)).
export default function AddRegionSheet({ mapId, excludeRegionIds, knownTypes, onPlaced, onClose }) {
  const [mode, setMode] = useState('existing');
  const [regionId, setRegionId] = useState('');
  const [base, setBase] = useState(EMPTY_BASE);
  const [version, setVersion] = useState(EMPTY_VERSION);
  const [style, setStyle] = useState({ color: DEFAULT_REGION_COLOR, fill_opacity: DEFAULT_REGION_OPACITY });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const tabClass = (active) => `flex-1 rounded-lg border px-3 py-1.5 text-sm font-semibold ${
    active ? 'border-gold/60 bg-gold/10 text-gold' : 'border-border text-text-dim'
  }`;

  const save = async () => {
    setError('');
    setSaving(true);
    try {
      let id = regionId;
      if (mode === 'new') {
        if (!base.name.trim()) { setError('Вкажіть назву регіону'); setSaving(false); return; }
        const created = await regionsApi.create({
          ...base,
          name: base.name.trim(),
          description: version.description || undefined,
          gm_note: version.gm_note || undefined,
          image_url: version.image_url || undefined,
        });
        id = created.id;
      }
      if (!id) { setError('Оберіть або створіть регіон'); setSaving(false); return; }
      const placement = await mapsApi.addMapRegion(mapId, { region_id: id, ...style });
      onPlaced(placement);
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось додати регіон');
      setSaving(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Регіон на мапі" size="xl">
      <div className="flex flex-col gap-4">
        <div className="flex gap-2">
          <button type="button" className={tabClass(mode === 'existing')} onClick={() => setMode('existing')}>Існуючий регіон</button>
          <button type="button" className={tabClass(mode === 'new')} onClick={() => setMode('new')}>Новий регіон</button>
        </div>

        {mode === 'existing' ? (
          <RecordPicker kind="region" mapId={mapId} value={regionId} onChange={setRegionId} excludeIds={excludeRegionIds} />
        ) : (
          <>
            <RecordFields value={base} onChange={setBase} knownTypes={knownTypes} />
            <RecordVersionFields kind="region" value={version} onChange={setVersion} isBase knownTypes={knownTypes} />
          </>
        )}

        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Заливка на цій мапі</p>
          <RegionStyleFields value={style} onChange={setStyle} />
        </div>

        <p className="text-xs text-text-dim">Після додавання намалюйте контур: клікайте точки на мапі, клік по першій точці замикає частину.</p>

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex gap-2">
          <Button onClick={save} disabled={saving}>{saving ? 'Збереження…' : 'Додати й малювати контур'}</Button>
          <Button variant="ghost" onClick={onClose}>Скасувати</Button>
        </div>
      </div>
    </Sheet>
  );
}
