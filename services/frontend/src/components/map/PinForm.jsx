import { useState } from 'react';
import Sheet from '../ui/Sheet';
import Button from '../ui/Button';
import mapsApi, { locationsApi } from '../../api/maps';
import RecordFields from './RecordFields';
import RecordVersionFields from './RecordVersionFields';
import RecordPicker from './RecordPicker';
import MarkerFields from './MarkerFields';
import VisibilityFields, { visibilityFromRow, visibilityPayload } from './VisibilityFields';

const EMPTY_BASE = { name: '', types: [], is_public: false, is_canonical: true };
const EMPTY_VERSION = { start_year: null, description: '', gm_note: '', image_url: null };

// Sheet for creating a new pin after the owner clicks the map in placement
// mode (`coords`): pick an existing location (collection → search → record)
// or create a new one, then the pin's own marker and visibility. An existing
// pin is edited in PinEditor.
export default function PinForm({ mapId, coords, lenses, campaigns, activeLensId, knownTypes, onSaved, onClose }) {
  const [mode, setMode] = useState('existing');
  const [existingId, setExistingId] = useState('');
  const [locBase, setLocBase] = useState(EMPTY_BASE);
  const [locVersion, setLocVersion] = useState(EMPTY_VERSION);
  const [marker, setMarker] = useState({ marker_icon: null, marker_level: null });
  // A new pin defaults to the lens it's being placed on, and to every campaign.
  const [visibility, setVisibility] = useState(() => visibilityFromRow(null, activeLensId ? [activeLensId] : []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const tabClass = (active) => `flex-1 rounded-lg border px-3 py-1.5 text-sm font-semibold ${
    active ? 'border-gold/60 bg-gold/10 text-gold' : 'border-border text-text-dim'
  }`;

  const save = async () => {
    setError('');
    const vis = visibilityPayload(visibility);
    if (vis.error) { setError(vis.error); return; }

    setSaving(true);
    try {
      let locationId = existingId;
      if (mode === 'new') {
        if (!locBase.name.trim()) { setError('Вкажіть назву локації'); setSaving(false); return; }
        const created = await locationsApi.create({
          name: locBase.name.trim(),
          types: locBase.types || [],
          is_public: !!locBase.is_public,
          is_canonical: locBase.is_canonical !== false,
          description: locVersion.description || undefined,
          gm_note: locVersion.gm_note || undefined,
          image_url: locVersion.image_url || undefined,
        });
        locationId = created.id;
      }
      if (!locationId) { setError('Оберіть або створіть локацію'); setSaving(false); return; }

      await mapsApi.addPin(mapId, {
        location_id: locationId,
        x_coordinate: coords.x,
        y_coordinate: coords.y,
        marker_icon: marker.marker_icon || null,
        marker_level: marker.marker_level ?? null,
        ...vis.value,
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось створити мітку');
      setSaving(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Нова мітка" size="xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-6">
        <div className="flex flex-1 flex-col gap-4">
          <div className="flex gap-2">
            <button type="button" className={tabClass(mode === 'existing')} onClick={() => setMode('existing')}>
              Існуюча локація
            </button>
            <button type="button" className={tabClass(mode === 'new')} onClick={() => setMode('new')}>
              Нова локація
            </button>
          </div>

          {mode === 'existing' ? (
            <RecordPicker kind="location" mapId={mapId} value={existingId} onChange={setExistingId} />
          ) : (
            <>
              <RecordFields value={locBase} onChange={setLocBase} knownTypes={knownTypes} />
              <RecordVersionFields kind="location" value={locVersion} onChange={setLocVersion} isBase knownTypes={knownTypes} />
              <p className="text-xs text-text-dim">Це базова версія локації. Хронологічні версії за роками додаються в редакторі локації.</p>
            </>
          )}
        </div>

        <div className="flex flex-col gap-4 sm:w-80 sm:shrink-0 sm:border-l sm:border-border sm:pl-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Мітка на мапі</p>
          <MarkerFields value={marker} onChange={setMarker} />
          <VisibilityFields value={visibility} onChange={setVisibility} lenses={lenses} campaigns={campaigns} />
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-danger">{error}</p>}

      <div className="mt-4 flex gap-2">
        <Button onClick={save} disabled={saving}>{saving ? 'Збереження…' : 'Створити мітку'}</Button>
        <Button variant="ghost" onClick={onClose}>Скасувати</Button>
      </div>
    </Sheet>
  );
}
