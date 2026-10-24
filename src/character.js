// Персонаж Иней: какая поза у какого состояния и когда звучит звук.
// Связь «состояние → поза → звук» хранится здесь, в одной таблице: её можно менять,
// не трогая окно. Сам рисунок и позы — в скине (src/renderer/skins/).
// Модуль подключается и в Node (тесты), и в окне обычным скриптом, поэтому всё внутри функции.

(function () {
  // Состояние из src/sessions.js (overall) → поза скина и звук.
  const CHARACTER = {
    sleeping: { pose: 'sleeping', sound: null }, // нет сессий: спит клубком
    idle: { pose: 'idle', sound: null }, // сессия открыта, задач нет
    accepted: { pose: 'accepted', sound: null }, // вы отправили задачу
    thinking: { pose: 'thinking', sound: null }, // Claude думает
    searching: { pose: 'searching', sound: null }, // читает и ищет
    working: { pose: 'working', sound: null }, // пишет, запускает команды
    waiting: { pose: 'waiting', sound: 'waiting' }, // нужен ваш ответ
    done: { pose: 'done', sound: 'done' }, // задача готова
    error: { pose: 'error', sound: 'error' }, // ошибка или прервано (тихий звук)
  };

  // Если в одном обновлении несколько задач сменили состояние — звучит самое важное.
  const SOUND_ORDER = ['waiting', 'done', 'error'];

  // Короткие мягкие сигналы, синтезируются на месте (без файлов). gain — громкость.
  const SOUNDS = {
    waiting: { type: 'sine', gain: 0.12, notes: [[659, 0, 0.14], [880, 0.15, 0.2]] },
    done: { type: 'triangle', gain: 0.1, notes: [[784, 0, 0.12], [988, 0.1, 0.12], [1319, 0.2, 0.26]] },
    error: { type: 'sine', gain: 0.04, notes: [[294, 0, 0.16], [220, 0.14, 0.24]] },
  };

  function poseFor(state) {
    return (CHARACTER[state] || CHARACTER.idle).pose;
  }

  // Состояния карточек: id → state. Нужны, чтобы звучать только при смене состояния.
  function stateMap(cards) {
    return new Map((cards || []).map((c) => [c.id, c.state]));
  }

  // Какой звук сыграть после обновления карточек.
  // prev — состояния до обновления (null — первое обновление после запуска: молчим,
  // это не новые события, а то, что уже было). soundOn — выключатель в меню.
  function soundFor(prev, cards, soundOn) {
    if (!soundOn || !prev) return null;
    let best = null;
    for (const c of cards || []) {
      const sound = CHARACTER[c.state] && CHARACTER[c.state].sound;
      if (!sound || prev.get(c.id) === c.state) continue;
      if (best == null || SOUND_ORDER.indexOf(sound) < SOUND_ORDER.indexOf(best)) best = sound;
    }
    return best;
  }

  let audio = null;
  // Проиграть звук. В окне — через Web Audio; в Node просто ничего не делает.
  function play(name) {
    const recipe = SOUNDS[name];
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!recipe || !Ctx) return false;
    try {
      audio = audio || new Ctx();
      if (audio.state === 'suspended' && audio.resume) audio.resume();
      const t0 = audio.currentTime + 0.02;
      for (const [freq, at, len] of recipe.notes) {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = recipe.type;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0 + at);
        gain.gain.exponentialRampToValueAtTime(recipe.gain, t0 + at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        osc.connect(gain).connect(audio.destination);
        osc.start(t0 + at);
        osc.stop(t0 + at + len + 0.05);
      }
      return true;
    } catch {
      return false;
    }
  }

  const api = { CHARACTER, SOUNDS, SOUND_ORDER, poseFor, stateMap, soundFor, play };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.IneyCharacter = api;
})();
