import { useEffect, useState } from 'react';
import characterApi from '../../api/characterSheet';
import { INSPIRATION_LABEL } from '../../constants/inspiration';
import { inputClass } from '../ui/Field';
import Button from '../ui/Button';

// Видача натхнення товаришу поза боєм — якщо вузли дерева це дозволяють.
// Бойове дають лише з трекера бою (1.3).
export default function GiveInspiration({ characterId }) {
  const [gives, setGives] = useState([]);
  const [targets, setTargets] = useState([]);
  const [targetId, setTargetId] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    characterApi.getEffects([characterId]).then((res) => {
      const list = (res[characterId]?.inspiration_gives ?? []).filter((g) => g.kind !== 'combat');
      setGives(list);
      if (list.length) characterApi.inspirationTargets(characterId).then(setTargets).catch(() => {});
    }).catch(() => {});
  }, [characterId]);

  if (!gives.length) return null;

  const give = async (kind) => {
    setBusy(true);
    setMessage('');
    try {
      const { die } = await characterApi.giveInspiration(characterId, targetId, kind);
      setMessage(`${targets.find((t) => t.id === targetId)?.name}: ${die}`);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Не вдалося дати натхнення');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface p-2 text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Дати натхнення</span>
      {targets.length === 0 ? (
        <p className="m-0 text-xs text-text-dim">Немає товаришів по кампанії.</p>
      ) : (
        <>
          <select className={inputClass} value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label="Кому натхнення">
            <option value="">— кому —</option>
            {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          {gives.map((g) => (
            <Button key={g.kind} size="sm" variant="ghost" disabled={busy || !targetId} onClick={() => give(g.kind)}>
              {INSPIRATION_LABEL[g.kind]} {g.die}
            </Button>
          ))}
        </>
      )}
      {message && <p className="m-0 text-xs text-text-dim">{message}</p>}
    </div>
  );
}
