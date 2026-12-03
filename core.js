(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.JarvisCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const STOP_WORDS = new Set('que como para por con una uno unos unas el la los las de del en y o a mi mis tu tus es soy fue son era tengo tiene quiero necesito sobre desde hasta esto esta ese esa'.split(' '));
  const ALLOWED_HOSTS = new Set(['www.youtube.com','youtube.com','www.google.com','google.com','maps.google.com','web.whatsapp.com','mail.google.com','open.spotify.com','calendar.google.com','wa.me']);

  function normalize(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  }
  function tokens(value) {
    return normalize(value).split(/[^a-z0-9]+/).filter(word => word.length > 2 && !STOP_WORDS.has(word));
  }
  function parseMemorySaveCommand(value) {
    const text = normalize(value);
    const match = text.match(/^(?:recorda que|recorda|recuerda que|recuerda|acordate|guarda en memoria que|guarda que|guarda)\s+(.+)$/);
    return match ? match[1].trim() : null;
  }
  function classifyMemory(value) {
    const text = normalize(value);
    if (/proyecto|cartech|jarvis|juego|web|html|pagina|app/.test(text)) return 'Proyectos';
    if (/auto|bmw|mercedes|golf|coche|carro|vehiculo|motor/.test(text)) return 'Autos';
    if (/prefiero|me gusta|quiero|estilo|color|voz/.test(text)) return 'Preferencias';
    return 'General';
  }
  function upsertMemory(list, text, idFactory, timestamp) {
    const clean = String(text || '').trim().slice(0, 300);
    if (clean.length < 3) return { ok: false, items: list };
    const key = normalize(clean);
    const next = Array.isArray(list) ? list.map(item => ({ ...item })) : [];
    const existing = next.find(item => normalize(item.text) === key);
    if (existing) {
      existing.text = clean;
      existing.category = classifyMemory(clean);
      existing.updatedAt = timestamp;
      return { ok: true, updated: true, item: existing, items: next };
    }
    const item = { id: idFactory(), text: clean, category: classifyMemory(clean), createdAt: timestamp, updatedAt: timestamp };
    next.unshift(item);
    return { ok: true, updated: false, item, items: next.slice(0, 80) };
  }
  function rankMemories(list, query, limit = 6) {
    const memories = Array.isArray(list) ? list : [];
    const words = tokens(query);
    if (!words.length) return memories.slice(0, Math.min(limit, 4));
    return memories.map(memory => {
      const memoryTokens = tokens(memory.text);
      let score = 0;
      for (const word of words) {
        if (memoryTokens.includes(word)) score += 3;
        else if (memoryTokens.some(token => token.includes(word) || word.includes(token))) score += 1;
      }
      if (normalize(memory.text).includes(normalize(query))) score += 5;
      return { memory, score };
    }).filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || String(b.memory.updatedAt || b.memory.createdAt || '').localeCompare(String(a.memory.updatedAt || a.memory.createdAt || '')))
      .slice(0, limit).map(item => item.memory);
  }
  function splitWakeCommand(value) {
    const raw = String(value || '').trim();
    const match = raw.match(/(?:hola\s+|hey\s+|ok\s+|oye\s+)?(?:jarvis|yarvis)\b/i);
    if (!match) return { triggered: false, command: '' };
    const command = raw.slice(match.index + match[0].length).replace(/^[\s,.;:¡!¿?]+/, '').trim();
    return { triggered: true, command };
  }
  function sanitizePhone(value) {
    const digits = String(value || '').replace(/[\s()\-.]/g, '');
    return /^\+?[0-9]{6,18}$/.test(digits) ? digits : null;
  }
  function isAllowedActionUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:') return ALLOWED_HOSTS.has(url.hostname);
      if (url.protocol === 'tel:') return /^tel:\+?[0-9]{6,18}$/.test(url.href);
      if (url.protocol === 'sms:') return /^sms:\+?[0-9]{6,18}(\?body=[^\s]*)?$/.test(url.href);
      return false;
    } catch { return false; }
  }
  return { normalize, tokens, parseMemorySaveCommand, classifyMemory, upsertMemory, rankMemories, splitWakeCommand, sanitizePhone, isAllowedActionUrl };
});
