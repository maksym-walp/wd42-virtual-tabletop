import { useState } from 'react';
import campaignApi from '../../api/campaigns';
import { combatantProfile } from '../../utils/combatantProfile';
import { canReact, combatEffects, heroicAvailable, isDown } from '../../utils/combatState';
import { buildRollFormula, mergeRollModes } from '../../utils/rollProfile';
import { useDice } from '../../context/DiceContext';
import { TARGET_LABELS } from '../../constants/nodeModifiers';
import { DIFFICULTY_LEVELS, MANEUVER_CHECK_LABEL } from '../../constants/maneuvers';
import useRollDecision from './useRollDecision';
import Button from '../ui/Button';
import Field, { inputClass } from '../ui/Field';
import Sheet from '../ui/Sheet';

// Маневр — використання вміння в бою (4.6). Той самий потік, що й атака та
// каст: кубики кидаються тут, сервер (POST /:id/combat/maneuver) порівнює.
export default function ManeuverSheet({
  actor, targets, campaignId, sheet, effectsById = {}, round, isGm, onClose, onDone,
}) {
  const { roll: rollDice, rolling } = useDice();
  const [abilityId, setAbilityId] = useState('');
  const [targetIds, setTargetIds] = useState([]);
  const [difficulty, setDifficulty] = useState(13);
  const [heroic, setHeroic] = useState(false);
  const [dodgeOn, setDodgeOn] = useState(true);
  const [known, setKnown] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const decision = useRollDecision({ campaignId, combatant: actor, sheet });

  const maneuvers = sheet?.maneuvers ?? [];
  const maneuver = maneuvers.find((m) => m.ability_id === abilityId) ?? null;
  const check = maneuver?.check ?? 'none';
  const needsTarget = ['defense', 'resist', 'contest'].includes(check);
  const rolls = ['defense', 'contest', 'self'].includes(check);

  const sheetOf = (t) => (t?.character_id ? effectsById[t.character_id] : null);
  const chosen = targets.filter((t) => targetIds.includes(t.id));
  const anyMayDodge = check === 'defense' && chosen.some((t) => canReact(t, sheetOf(t), round));

  const cost = maneuver?.action_cost ?? 1;
  const left = (combatEffects(actor, sheet)?.actions_per_turn ?? 3) - (actor.actions_used ?? 0);
  const overspent = !!maneuver && !heroic && cost > left;
  const ready = !!maneuver && (!needsTarget || targetIds.length > 0) && !busy && !rolling && (!overspent || isGm);

  const select = (id) => {
    setAbilityId(id);
    setTargetIds([]);
    setKnown(false);
    setResults(null);
    setError('');
  };

  const toggleTarget = (id) => setTargetIds((prev) => (
    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
  ));

  const use = async () => {
    setError('');
    setBusy(true);
    try {
      // Перешкоди: новий маневр (4.2) і той самий маневр повторно за хід (4.10).
      const factors = [];
      const notes = [];
      if (!maneuver.mastered && !known) { factors.push('dis'); notes.push('неосвоєний маневр'); }
      const repeats = heroic ? 0 : (actor.actions_log ?? []).filter((a) => a === `maneuver:${abilityId}`).length;
      if (repeats) { factors.push(repeats > 1 ? 'wdis' : 'dis'); notes.push('повторення маневру'); }

      let formulaFor = null;
      if (rolls) {
        const profile = await combatantProfile(actor, sheet, maneuver.skill);
        if (profile?.mode && profile.mode !== 'normal') factors.push(profile.mode);
        if (actor.heroism_active) notes.length = 0;
        formulaFor = (extra = []) => buildRollFormula({
          die: profile?.die ?? null, bonus: profile?.bonus ?? 0, withD20: true,
          mode: actor.heroism_active ? 'adv' : mergeRollModes([...factors, ...extra]),
        });
      }
      const rollActor = async (extra, label) => {
        const formula = formulaFor(extra);
        const roll = await decision.ask(await rollDice(formula), label);
        notes.push(...roll.notes);
        return { total: roll.total, natural: roll.natural, formula };
      };

      // Самоперевірка — один кидок на весь маневр.
      const selfRoll = check === 'self' ? await rollActor([], maneuver.name) : null;
      const damageFormula = maneuver.damage_die ? `${maneuver.damage_dice_count}${maneuver.damage_die}` : null;
      const rollDamage = async () => (damageFormula
        ? { total: (await rollDice(damageFormula)).total, formula: damageFormula } : null);

      const payloads = [];
      for (const target of chosen) {
        const item = { target_id: target.id };
        const down = isDown(target, sheetOf(target));
        if (check === 'defense' || check === 'contest') {
          // По непритомному — з перевагою (5.3.4).
          item.actor_roll = await rollActor(down ? ['adv'] : [], target.name);
        }
        if (check === 'resist' || check === 'contest') {
          const profile = await combatantProfile(target, sheetOf(target), maneuver.resist_skill);
          const formula = buildRollFormula({ die: profile?.die ?? null, bonus: profile?.bonus ?? 0, mode: profile?.mode ?? 'normal', withD20: true });
          const roll = await rollDice(formula);
          const d20 = roll.groups?.find((g) => g.sides === 20);
          item.target_roll = { total: roll.total, formula, natural: d20?.type === 'dice' ? d20.rolls?.[0] : d20?.dice?.[0]?.kept };
        }
        if (check === 'defense' && dodgeOn && canReact(target, sheetOf(target), round)) {
          const profile = await combatantProfile(target, sheetOf(target), 'evasion');
          const formula = buildRollFormula({ ...profile, withD20: false });
          if (formula) item.dodge = { total: (await rollDice(formula)).total, formula };
        }
        item.damage = await rollDamage();
        payloads.push(item);
      }
      // Без цілі шкоду рахувати нікому.
      const response = await campaignApi.combatManeuver(campaignId, {
        actor_id: actor.id,
        ability: { id: abilityId, name: maneuver.name },
        check,
        difficulty: check === 'resist' ? maneuver.difficulty : check === 'self' ? difficulty : null,
        actor_roll: selfRoll,
        targets: payloads,
        heroic,
        action_cost: cost,
      });
      setResults({ rows: response.per_target, notes });
      onDone();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося виконати маневр');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={`Маневр: ${actor.name}`}>
      <div className="flex flex-col gap-3">
        <Field label="Вміння">
          <select className={inputClass} value={abilityId} onChange={(e) => select(e.target.value)}>
            <option value="">— оберіть маневр —</option>
            {maneuvers.map((m) => (
              <option key={m.ability_id} value={m.ability_id}>{m.name}{m.mastered ? '' : ' — не освоєний'}</option>
            ))}
          </select>
        </Field>

        {maneuver && (
          <p className="m-0 text-xs text-text-dim">
            {MANEUVER_CHECK_LABEL[check]}
            {maneuver.skill && check !== 'none' ? ` · ${TARGET_LABELS[maneuver.skill] ?? maneuver.skill}` : ''}
            {maneuver.resist_skill && ['resist', 'contest'].includes(check) ? ` проти: ${TARGET_LABELS[maneuver.resist_skill] ?? maneuver.resist_skill}` : ''}
            {check === 'resist' ? ` · складність ${maneuver.difficulty ?? '—'}` : ''}
            {maneuver.damage_die ? ` · шкода ${maneuver.damage_dice_count}${maneuver.damage_die}` : ''}
          </p>
        )}
        {maneuver?.description && <p className="m-0 whitespace-pre-line text-sm text-text">{maneuver.description}</p>}

        {maneuver && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">{needsTarget ? 'Цілі' : 'Цілі (необовʼязково)'}</span>
            <div className="flex flex-col gap-1">
              {targets.filter((t) => t.id !== actor.id).map((t) => (
                <label key={t.id} className="flex cursor-pointer items-center gap-2 text-sm text-text">
                  <input type="checkbox" checked={targetIds.includes(t.id)} onChange={() => toggleTarget(t.id)} />
                  {t.name}
                </label>
              ))}
            </div>
            <span className="text-xs text-text-dim">Можна обрати декілька</span>
          </div>
        )}

        {check === 'self' && (
          <Field label="Складність" hint="Обирає майстер за перешкодою (4.6.3)">
            <select className={inputClass} value={difficulty} onChange={(e) => setDifficulty(Number(e.target.value))}>
              {DIFFICULTY_LEVELS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </Field>
        )}

        {anyMayDodge && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={dodgeOn} onChange={(e) => setDodgeOn(e.target.checked)} />
            Ціль ухиляється (її реакція)
          </label>
        )}
        {maneuver && !maneuver.mastered && rolls && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={known} onChange={(e) => setKnown(e.target.checked)} />
            Вже освоєний (без перешкоди)
          </label>
        )}
        {heroicAvailable(sheet) && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={heroic} onChange={(e) => setHeroic(e.target.checked)} />
            Героїчна дія (лишилося {sheet.heroic_left})
          </label>
        )}

        {maneuver && (
          <p className={`m-0 text-xs ${overspent ? 'text-danger' : 'text-text-dim'}`}>
            Вартість: {heroic ? 'героїчна дія' : `${cost} д.`}
            {overspent ? ` — лишилося ${Math.max(0, left)}` : ''}
          </p>
        )}

        {decision.element}
        {error && <p className="m-0 text-sm text-danger">{error}</p>}

        {results ? (
          <div className="flex flex-col gap-1 rounded-lg border border-border bg-bg p-3 text-sm">
            {results.rows.map((r, i) => (
              <p key={r.target_id ?? i} className="m-0 text-text">
                <strong className={r.success ? 'text-sage' : 'text-danger'}>{r.success ? 'Вдалося' : 'Не вдалося'}</strong>
                {r.target_id ? ` — ${targets.find((t) => t.id === r.target_id)?.name}` : ''}
                {r.damage ? `, шкода ${r.damage.hp_damage} ХП` : ''}
              </p>
            ))}
            {results.notes.length > 0 && <p className="m-0 text-xs text-text-dim">Умови кидка: {results.notes.join(', ')}</p>}
            <Button variant="ghost" onClick={onClose}>Закрити</Button>
          </div>
        ) : (
          <Button onClick={use} disabled={!ready}>{busy ? 'Виконуємо…' : 'Виконати маневр'}</Button>
        )}
      </div>
    </Sheet>
  );
}
