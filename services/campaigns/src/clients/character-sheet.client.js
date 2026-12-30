// HTTP-клієнт до character-sheet — задокументований виняток із правила
// «сервіси не викликають один одного» (docs/conventions.md): правила станів,
// таймера й відпочинку живуть лише там, тож campaigns не дублює їх, а
// просить character-sheet застосувати. Заголовок Authorization пересилається
// як є — права (ГМ кампанії персонажа чи адмін) перевіряє сам character-sheet.

const TIMEOUT_MS = 5000;

function baseUrl() {
  return (process.env.CHARACTER_SHEET_URL || 'http://character-sheet:3005').replace(/\/+$/, '');
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// Недоступність або таймаут → 502; відповідь-помилка character-sheet
// (400/403/404) прокидається з тим самим статусом і повідомленням.
async function request(method, path, { authorization, body } = {}) {
  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw httpError(502, 'Сервіс листів персонажів недоступний');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status >= 500) throw httpError(502, 'Сервіс листів персонажів повернув помилку');
    throw httpError(response.status, data?.message || 'Помилка сервісу листів персонажів');
  }
  return data;
}

const CharacterSheetClient = {
  // → { results: [{ character_id, name, skipped, hours_added, checks, fatigue_before, fatigue_after, timer }] }
  advanceTimer(authorization, { characterIds, hours, sourceKey }) {
    return request('POST', '/timer/advance', {
      authorization,
      body: { character_ids: characterIds, hours, ...(sourceKey ? { source_key: sourceKey } : {}) },
    });
  },

  // Шкода по персонажу вже після поглинання пасивним захистом: трекер знає
  // захист, але поточний максимум здоровʼя, пороги Травми й масивної шкоди
  // та шкала смерті — правила листа (character-sheet/src/rules/combat.js).
  // → { result: { hp_after, temp_after, hp_lost, fell, massive, trauma_suggested, death_scale }, character }
  applyDamage(authorization, characterId, amount) {
    return request('POST', `/${characterId}/damage`, { authorization, body: { amount } });
  },

  // → { result: { rolled, success, death_scale, awake, dead }, character }
  deathSave(authorization, characterId, rolled) {
    return request('POST', `/${characterId}/death-save`, { authorization, body: { rolled } });
  },

  spendHeroic(authorization, characterId) {
    return request('POST', `/${characterId}/heroic/spend`, { authorization });
  },

  // Пункт вдачі пройдисвіту за різноманітність дій у бою (7.3.1).
  awardLuck(authorization, characterId) {
    return request('POST', `/${characterId}/luck/award`, { authorization });
  },

  // → { result: { death_scale, awake, current_hp } }
  deathAssist(authorization, characterId) {
    return request('POST', `/${characterId}/death-assist`, { authorization });
  },

  startHeroism(authorization, characterId) {
    return request('POST', `/${characterId}/heroism/start`, { authorization });
  },

  endHeroism(authorization, characterId) {
    return request('POST', `/${characterId}/heroism/end`, { authorization });
  },

  // → { result: { kind, die, target_id } }
  giveInspiration(authorization, giverId, body) {
    return request('POST', `/${giverId}/inspiration/give`, { authorization, body });
  },

  // Маневр уперше вдався — далі без перешкоди (4.2).
  masterAbility(authorization, characterId, abilityId) {
    return request('PATCH', `/${characterId}/abilities/${abilityId}`, { authorization, body: { mastered: true } });
  },

  // Витрата магічної енергії (розділ 9.1) — каст заклинання з трекера бою
  // (POST /:id/combat/cast). 400, якщо персонажу не вистачає енергії.
  // → { result: { magic_before, magic_after, spent }, character }
  spendMagic(authorization, characterId, amount) {
    return request('POST', `/${characterId}/magic/spend`, { authorization, body: { amount } });
  },
};

module.exports = CharacterSheetClient;
module.exports.TIMEOUT_MS = TIMEOUT_MS;
