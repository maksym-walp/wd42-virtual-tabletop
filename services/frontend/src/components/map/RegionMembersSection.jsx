import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Hexagon, Trash2 } from 'lucide-react';
import { regionsApi } from '../../api/maps';
import Button from '../ui/Button';
import RecordPicker from './RecordPicker';
import { recordHref } from './recordLinks';

// "Містить" on a region: the locations and regions nested inside it (a
// country holds its provinces). Editable by the region's writer.
export default function RegionMembersSection({ region, canEdit, onChanged }) {
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState('location');
  const [memberId, setMemberId] = useState('');
  const [error, setError] = useState('');
  const members = region.members || [];

  if (!members.length && !canEdit) return null;

  const add = async () => {
    if (!memberId) return;
    setError('');
    try {
      await regionsApi.addMember(region.id, kind, memberId);
      setMemberId('');
      setAdding(false);
      onChanged();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося додати');
    }
  };

  const remove = async (membershipId) => {
    setError('');
    try {
      await regionsApi.removeMember(region.id, membershipId);
      onChanged();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося прибрати');
    }
  };

  const tabClass = (active) => `flex-1 rounded-lg border px-3 py-1 text-sm font-semibold ${
    active ? 'border-gold/60 bg-gold/10 text-gold' : 'border-border text-text-dim'
  }`;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Містить</p>
      {members.length === 0 && !adding && <p className="text-sm text-text-dim">Нічого не вкладено</p>}
      <ul className="flex flex-col gap-1">
        {members.map((m) => (
          <li key={m.membership_id} className="flex items-center gap-2 text-sm">
            {m.kind === 'region' ? <Hexagon size={14} className="text-text-dim" /> : <MapPin size={14} className="text-text-dim" />}
            <Link to={recordHref(m.kind, m.id)} className="flex-1 text-accent hover:underline">{m.name}</Link>
            {(m.types || []).length > 0 && <span className="text-xs text-text-dim">{m.types.join(' · ')}</span>}
            {canEdit && (
              <button type="button" onClick={() => remove(m.membership_id)} className="p-1 text-text-dim hover:text-danger" aria-label="Прибрати з регіону">
                <Trash2 size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (adding ? (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-bg p-3">
          <div className="flex gap-2">
            <button type="button" className={tabClass(kind === 'location')} onClick={() => { setKind('location'); setMemberId(''); }}>Локація</button>
            <button type="button" className={tabClass(kind === 'region')} onClick={() => { setKind('region'); setMemberId(''); }}>Регіон</button>
          </div>
          <RecordPicker
            kind={kind}
            value={memberId}
            onChange={setMemberId}
            excludeIds={[region.id, ...members.map((m) => m.id)]}
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={add} disabled={!memberId}>Додати</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Скасувати</Button>
          </div>
        </div>
      ) : (
        <button type="button" className="self-start text-sm text-accent" onClick={() => setAdding(true)}>+ Додати до регіону</button>
      ))}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
