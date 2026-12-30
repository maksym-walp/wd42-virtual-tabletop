import { useState } from 'react';
import campaignApi from '../../api/campaigns';
import { canReact, combatEffects, heroicAvailable, isDown } from '../../utils/combatState';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { inputClass } from '../ui/Field';
import { INSPIRATION_LABEL } from '../../constants/inspiration';

const ACTIONS = [
  { type: 'move', label: 'Переміщення', cost: 1 },
  { type: 'interact', label: 'Взаємодія' },
  { type: 'help', label: 'Допомога' },
  // Персонажі виконують маневри вміннями (кнопка в рядку), НІП — без вікна.
  { type: 'maneuver', label: 'Маневр', npcOnly: true },
];

// Панель поточного ходу: хто ходить, дії без власного вікна (атака й
// чарування — у рядку таблиці), допомога непритомному й завершення ходу.
export default function TurnBar({ campaignId, scene, combatant, sheet, isGm, isMine, combatants, effectsById, onChanged }) {
  const [cost, setCost] = useState(1);
  const [heroic, setHeroic] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [allyId, setAllyId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!combatant) {
    return (
      <Card>
        <p className="m-0 text-sm text-text-dim">
          {scene.current_combatant_id ? 'Хід супротивника.' : 'Зараз нічий хід.'}
        </p>
      </Card>
    );
  }

  const canControl = isGm || isMine;
  const effects = combatEffects(combatant, sheet);
  const down = isDown(combatant, sheet);
  const total = effects?.actions_per_turn ?? 3;
  const left = Math.max(0, total - (combatant.actions_used ?? 0));
  const asHeroic = heroic && heroicAvailable(sheet);
  // Гравець не може перевитратити дії; майстер — може.
  const affordable = (c) => asHeroic || isGm || c <= left;

  const fallen = combatants.filter((c) => c.id !== combatant.id && c.character_id
    && isDown(c, effectsById[c.character_id]) && c.assisted_round !== scene.round_number);
  const target = fallen.find((c) => c.id === targetId);

  // Натхнення, яке персонаж уміє давати в бою (наративне — лише поза боєм).
  const gives = (sheet?.inspiration_gives ?? []).filter((g) => g.kind !== 'narrative');
  const allies = combatants.filter((c) => c.id !== combatant.id && c.character_id);
  const ally = allies.find((c) => c.id === allyId);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setHeroic(false);
      onChanged();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося виконати дію');
    } finally {
      setBusy(false);
    }
  };

  const act = (type, c) => run(() => campaignApi.combatAction(campaignId, {
    combatant_id: combatant.id, type, cost: c, heroic: asHeroic,
  }));

  return (
    <Card>
      <div className="flex flex-col gap-2 text-sm">
        <p className="m-0 text-text">
          Зараз ходить <strong>{combatant.name}</strong>
          {!down && <span className="text-text-dim"> · дій лишилося {left} з {total}</span>}
          {sheet?.movement && !down && (
            <span className="text-text-dim"> · переміщення {sheet.movement.normal} м (обережне {sheet.movement.careful} м)</span>
          )}
          {canReact(combatant, sheet, scene.round_number) && <span className="text-sage"> · реакція готова</span>}
        </p>

        {down && (
          <p className="m-0 font-semibold text-danger">
            Непритомність: на початку ходу — рятівний кидок від смерті (кнопка з черепом у рядку).
          </p>
        )}

        {canControl && (
          <div className="flex flex-wrap items-center gap-2">
            {!down && (
              <>
                <select
                  className={`${inputClass} !w-auto`} value={cost} aria-label="Вартість дії"
                  onChange={(e) => setCost(Number(e.target.value))}
                >
                  {[1, 2, 3].map((n) => <option key={n} value={n}>{n} д.</option>)}
                </select>
                {ACTIONS.filter((a) => !a.npcOnly || !combatant.character_id).map((a) => (
                  <Button
                    key={a.type} size="sm" variant="ghost"
                    disabled={busy || !affordable(a.cost ?? cost)}
                    onClick={() => act(a.type, a.cost ?? cost)}
                  >
                    {a.label}
                  </Button>
                ))}
                {heroicAvailable(sheet) && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-text">
                    <input type="checkbox" checked={heroic} onChange={(e) => setHeroic(e.target.checked)} />
                    героїчна дія ({sheet.heroic_left})
                  </label>
                )}
                {asHeroic && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act('other', 1)}>Інша героїчна дія</Button>
                )}
              </>
            )}
            <Button size="sm" disabled={busy} onClick={() => run(() => campaignApi.endTurn(campaignId, combatant.id))}>
              Завершити хід
            </Button>
          </div>
        )}

        {canControl && !down && fallen.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${inputClass} !w-auto`} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              <option value="">— непритомний союзник —</option>
              {fallen.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <Button
              size="sm" variant="ghost" disabled={busy || !target || !affordable(Math.min(cost, 2))}
              onClick={() => run(() => campaignApi.combatAssist(campaignId, {
                helper_id: combatant.id, target_id: targetId, cost: Math.min(cost, 2), heroic: asHeroic,
              }))}
            >
              Допомогти (+1 на шкалі смерті)
            </Button>
          </div>
        )}

        {canControl && !down && gives.length > 0 && allies.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${inputClass} !w-auto`} value={allyId} onChange={(e) => setAllyId(e.target.value)} aria-label="Кому натхнення">
              <option value="">— кому натхнення —</option>
              {allies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {gives.map((g) => (
              <Button
                key={g.kind} size="sm" variant="ghost" disabled={busy || !ally || !affordable(1)}
                onClick={() => run(() => campaignApi.combatInspire(campaignId, {
                  giver_id: combatant.id, target_id: allyId, kind: g.kind, heroic: asHeroic,
                }))}
              >
                {INSPIRATION_LABEL[g.kind]} натхнення {g.die} (1 д.)
              </Button>
            ))}
          </div>
        )}

        {error && <p className="m-0 text-danger">{error}</p>}
      </div>
    </Card>
  );
}
