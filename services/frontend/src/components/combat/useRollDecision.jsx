import { useRef, useState } from 'react';
import characterApi from '../../api/characterSheet';
import campaignApi from '../../api/campaigns';
import { useDice } from '../../context/DiceContext';
import { naturalD20 } from '../../utils/combatState';
import { dieFormula } from '../../constants/dice';
import Button from '../ui/Button';

// Крок між кидком d20 і розвʼязанням дії: перекинути за вдачу (7.3.1) чи
// додати натхнення — ігрове або бойове, одне на кидок (1.3). Захист цілі тут
// навмисно не показується.
//
// ask(roll) → Promise<{ total, natural, notes }>; element — сама панель.
export default function useRollDecision({ campaignId, combatant, sheet }) {
  const { roll: rollDice } = useDice();
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Залишки живуть у ref: каст по кількох цілях питає кілька разів поспіль,
  // а лист оновиться лише після всього.
  const spent = useRef({ luck: 0, game: false, combat: false });

  const characterId = combatant?.character_id;
  const luckLeft = () => Math.max(0, (sheet?.luck_current ?? 0) - spent.current.luck);
  const inspirations = () => [
    { kind: 'game', label: 'ігрове', die: sheet?.inspiration_die },
    { kind: 'combat', label: 'бойове', die: sheet?.combat_inspiration_die },
  ].filter((i) => i.die && !spent.current[i.kind]);

  const ask = (roll, label) => {
    const value = { total: roll.total, natural: naturalD20(roll), notes: [] };
    if (!characterId || (!luckLeft() && !inspirations().length)) return Promise.resolve(value);
    return new Promise((resolve) => setPending({ ...value, label, resolve, inspired: false }));
  };

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося виконати');
    } finally {
      setBusy(false);
    }
  };

  const log = (payload) => campaignApi
    .addCombatLogEntry(campaignId, { combatant_id: combatant.id, kind: 'luck', payload })
    .catch(() => {});

  const useLuck = () => run(async () => {
    await characterApi.spendLuck(characterId);
    spent.current.luck += 1;
    const again = naturalD20(await rollDice('1d20'));
    const kept = Math.max(pending.natural, again);
    log({ source: 'luck', from: pending.natural, rolled: again });
    setPending((p) => ({
      ...p, natural: kept, total: p.total - p.natural + kept,
      notes: [...p.notes, `вдача: на d20 було ${p.natural}, перекид ${again}, лишилося ${kept}`],
    }));
  });

  const useInspiration = ({ kind, label }) => run(async () => {
    const { result } = await characterApi.spendInspiration(characterId, kind);
    spent.current[kind] = true;
    const rolled = (await rollDice(dieFormula(result.die))).total;
    log({ source: 'inspiration', kind, die: result.die, rolled });
    setPending((p) => ({
      ...p, inspired: true, total: p.total + rolled, notes: [...p.notes, `${label} натхнення +${rolled}`],
    }));
  });

  const accept = () => {
    const { resolve, total, natural, notes } = pending;
    setPending(null);
    resolve({ total, natural, notes });
  };

  const element = pending && (
    <div className="flex flex-col gap-2 rounded-lg border border-accent bg-bg p-3 text-sm">
      <p className="m-0 text-text">
        {pending.label ? `${pending.label}: ` : ''}
        випало <strong>{pending.total}</strong> (на d20 — {pending.natural})
      </p>
      {pending.notes.length > 0 && <p className="m-0 text-xs text-text-dim">{pending.notes.join(', ')}</p>}
      <div className="flex flex-wrap gap-2">
        {luckLeft() > 0 && (
          <Button size="sm" variant="ghost" onClick={useLuck} disabled={busy}>Перекинути за вдачу ({luckLeft()})</Button>
        )}
        {!pending.inspired && inspirations().map((i) => (
          <Button key={i.kind} size="sm" variant="ghost" onClick={() => useInspiration(i)} disabled={busy}>
            + {i.label} натхнення ({i.die})
          </Button>
        ))}
        <Button size="sm" onClick={accept} disabled={busy}>Прийняти</Button>
      </div>
      {error && <p className="m-0 text-danger">{error}</p>}
    </div>
  );

  return { ask, element };
}
