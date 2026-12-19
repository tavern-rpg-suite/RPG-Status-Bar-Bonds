import { getContext, extension_settings } from '../../../../extensions.js';
import { saveChatDebounced, saveSettingsDebounced, characters } from '../../../../../script.js';
import { selected_group, groups } from '../../../../group-chats.js';
import { hasLocale, resolveLang, translate } from '../locales/i18n.js';
import { engines } from '../shared/engines.js';

export const MODULE_NAME = 'rpg_body';
export const PROMPT_KEY = 'rpg_body_state';

export const defaultSettings = {
    enabled: false,
    language: '',           // '' = as the Status Bar
    needs: true,            // satiety, water, strength — wear down with the story's time
    needsSpeed: 100,        // %
    // how much a part of the day takes, and what the story gives back or takes (the old fixed numbers are the defaults)
    amtSat: 18, amtEng: 9, amtEngNight: 22, amtHyg: 8,
    amtAte: 55, amtDrank: 15, amtSlept: 92, amtDirty: 15, amtWore: 30, amtDrained: 40,
    gm: false,              // GM mode: the needs are set by hand with a click on their bar
    offscreen: true,        // off screen they see to their own needs (eat, sleep, wash) without it being written
    fxMax: 3,               // at most this many effects after intimacy at once (the oldest gives way)
    partEvery: 8,           // with no Scene Card clock: a new part of the day every N replies
    cycle: true,            // the menstrual cycle of the characters who have one
    pregnancy: false,       // a chance of pregnancy after an intimate scene — off until asked for
    hidePregnancy: true,    // nobody knows until the period is late
    ailments: true,         // small illnesses: from the story, and a die once a day
    ailmentChance: 5,       // % per character per day
    slots: true,            // the character's pockets
    slotCount: 5,
    dice: true,             // the body moves the relationship checks' difficulty
    itemsSelf: true,        // they pick things up for themselves and use what is in their pockets
    nights: true,           // a hangover after drinking, a bad day after a night without sleep
    adrenaline: true,       // after a fight: a rush, then the crash
    intimFx: true,          // after intimacy the character feels something too (afterglow, a mark…): read in the Status Bar's own request
    inject: true,
    injectDepth: 2,
    birth: true,            // at term: the newspaper window (play now / later / skip), then a child
    pregSpeed: 1,           // one story day is this many days of a pregnancy and of a child's growing up (1, 7, 30)
    childDesc: true,        // one model call writes the newborn's note (the Status Bar's connection)
    babyNights: true,       // a newborn with no one else to look after it: the parents do not sleep
    traits: {}              // per character, for good: { sex, cycle, fertile, len, period, pain, rolls }
};
export const settings = {};
export const rt = {
    journal: null,
    turnJ: null,
    refreshTimer: null,
};
export const bodyHooks = {
    babyNights: null,
    updateInjection: null,
    checkTerm: null,
    deliver: null,
    closeBirth: null,
    refresh: null,
};

/* ---------------- language: the block follows the Status Bar's switch ---------------- */
// its own switch; left empty, it follows the Status Bar's
export function lang() {
    if (settings && hasLocale(settings.language)) return settings.language;
    try { return resolveLang(engines.sb.settings().language); } catch (e) { return 'en'; }
}

export function t(key, vars) { return translate('body', lang(), key, vars); }
export function esc(x) { return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
export function d100() { return 1 + Math.floor(Math.random() * 100); }
export function genId() { return Math.random().toString(36).slice(2, 10); }
export function keyOf(name) { return String(name || '').trim().toLowerCase(); }

/* ---------------- settings ---------------- */
export function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    const loaded = Object.assign({}, defaultSettings, extension_settings[MODULE_NAME]);
    Object.keys(settings).forEach(k => delete settings[k]);
    Object.assign(settings, loaded);
    if (!settings.traits || typeof settings.traits !== 'object') settings.traits = {};
    ['needsSpeed', 'partEvery', 'ailmentChance', 'slotCount', 'injectDepth', 'amtSat', 'amtEng', 'amtEngNight', 'amtHyg', 'amtAte', 'amtDrank', 'amtSlept', 'amtDirty', 'amtWore', 'amtDrained'].forEach(k => { if (!Number.isFinite(+settings[k])) settings[k] = defaultSettings[k]; });
    if (![1, 7, 30].includes(+settings.pregSpeed)) settings.pregSpeed = 1;
    settings.pregSpeed = +settings.pregSpeed;
    settings.needPresets = cleanNeedPresets(settings.needPresets);
}
/* Presets of needs: a set of which ordinary needs a character has and which needs of their own —
   for a vampire, an angel, a demon… A few come built in; you can keep your own (saved, applied,
   deleted). Only names, icons and speeds: what a preset holds goes into the request only as the
   names of needs, the way a need typed by hand does. */
export const NEED_PRESETS = [
    { id: 'human', sat: true, eng: true, hyg: true, own: [] },
    { id: 'vampire', sat: false, eng: true, hyg: true, own: [{ k: 'blood', icon: '🩸', rate: 'mid' }] },
    { id: 'angel', sat: false, eng: false, hyg: true, own: [{ k: 'grace', icon: '✨', rate: 'slow' }, { k: 'faith', icon: '🕊', rate: 'slow' }] },
    { id: 'demon', sat: true, eng: false, hyg: true, own: [{ k: 'fear', icon: '😱', rate: 'mid' }, { k: 'contracts', icon: '📜', rate: 'slow' }] },
    { id: 'werewolf', sat: true, eng: true, hyg: true, own: [{ k: 'moon', icon: '🌕', rate: 'slow' }, { k: 'hunt', icon: '🐺', rate: 'mid' }] },
    { id: 'android', sat: false, eng: false, hyg: false, own: [{ k: 'charge', icon: '🔋', rate: 'mid' }, { k: 'service', icon: '🛠', rate: 'slow' }] },
    { id: 'fae', sat: true, eng: true, hyg: true, own: [{ k: 'nature', icon: '🌿', rate: 'slow' }, { k: 'mischief', icon: '🎭', rate: 'mid' }] },
    { id: 'ghost', sat: false, eng: false, hyg: false, own: [{ k: 'memory', icon: '🕯', rate: 'slow' }] },
    { id: 'mage', sat: true, eng: true, hyg: true, own: [{ k: 'mana', icon: '🔮', rate: 'mid' }] }
];
export function cleanNeedPresets(list) {
    if (!Array.isArray(list)) return [];
    const rates = ['slow', 'mid', 'fast'];
    return list.filter(x => x && typeof x === 'object' && typeof x.name === 'string' && x.name.trim()).slice(0, 30).map(x => ({
        id: typeof x.id === 'string' && /^[a-z0-9]{4,16}$/.test(x.id) ? x.id : genId(),
        name: x.name.trim().slice(0, 40),
        sat: x.sat !== false, eng: x.eng !== false, hyg: x.hyg !== false,
        own: (Array.isArray(x.own) ? x.own : []).filter(o => o && typeof o.name === 'string' && o.name.trim()).slice(0, 4)
            .map(o => ({ name: o.name.trim().slice(0, 24), icon: String(o.icon || '✦').slice(0, 4), rate: rates.includes(o.rate) ? o.rate : 'mid' }))
    }));
}
export const presetChosen = {};   // the preset last chosen for each character, shown as chosen after the redraw
export function applyNeedPreset(name, preset) {
    const nd = needsOf(name);
    nd.sat = preset.sat !== false; nd.eng = preset.eng !== false; nd.hyg = preset.hyg !== false;
    const want = (preset.own || []).map(o => ({ name: o.name || t('np_need_' + o.k), icon: o.icon || '✦', rate: o.rate || 'mid' }));
    // a need already there by the same name keeps its id, so its meter keeps its value
    const keep = nd.own.filter(o => want.some(w => keyOf(w.name) === keyOf(o.name)));
    const c = charOf(name, false);
    nd.own.filter(o => !keep.includes(o)).forEach(o => { if (c) delete c.own[o.id]; });
    nd.own = want.slice(0, 4).map(w => { const k0 = keep.find(o => keyOf(o.name) === keyOf(w.name)); return k0 ? Object.assign(k0, { icon: w.icon, rate: w.rate }) : { id: genId(), name: w.name, icon: w.icon, rate: w.rate }; });
    saveSettings(); if (c) saveChat();
}
export function saveSettings() { extension_settings[MODULE_NAME] = settings; saveSettingsDebounced(); }
export function on() { return !!settings.enabled; }

/* ---------------- the chat's own state ---------------- */
export function chatState() {
    const md = getContext().chatMetadata;
    if (!md) return null;
    if (!md.rpg_body || typeof md.rpg_body !== 'object') md.rpg_body = {};
    const s = md.rpg_body;
    if (!Number.isFinite(s.day)) s.day = 1;
    if (!s.chars || typeof s.chars !== 'object') s.chars = {};
    if (!Number.isFinite(s.partTick)) s.partTick = 0;
    if (!Number.isFinite(s.turn)) s.turn = 0;
    if (typeof s.part !== 'string') s.part = '';
    if (typeof s.dateKey !== 'string') s.dateKey = '';
    if (!s.lastRead || typeof s.lastRead !== 'object') s.lastRead = {};
    if (!Array.isArray(s.children)) s.children = [];
    if (s.birth && typeof s.birth !== 'object') s.birth = null;
    return s;
}
export function saveChat() { saveChatDebounced(); }

/* Who is a woman, who has a cycle, can she have children, how long and how painful —
   rolled ONCE for each character and kept for good, the same in every chat. */
export function genderOf(name) {
    try { const npc = engines.tbe.npcFor(name); if (npc && (npc.gender === 'f' || npc.gender === 'm')) return npc.gender; } catch (e) { /* no Bonds page */ }
    const ch = characters.find(c => c && c.name === name);
    if (ch) { const g = engines.tbe.guessGender([ch.description, ch.personality].filter(Boolean).join('\n')); if (g) return g; }
    return null;
}
export function rollTraits(name) {
    const sex = genderOf(name) || 'x';
    const r = { fert: d100(), len: d100(), period: d100(), pain: d100() };
    return {
        name, sex,
        cycle: sex === 'f',
        fertile: r.fert > 12,                                  // about one in eight cannot
        len: 25 + Math.floor((r.len - 1) / 100 * 9),            // 25–33 days
        period: 3 + Math.floor((r.period - 1) / 100 * 5),       // 3–7 days
        pain: r.pain <= 20 ? 0 : r.pain <= 62 ? 1 : r.pain <= 88 ? 2 : 3,
        rolls: r, at: Date.now()
    };
}
export function traitsOf(name) {
    const k = keyOf(name);
    if (!k) return null;
    let tr = settings.traits[k];
    if (!tr || typeof tr !== 'object') { tr = rollTraits(name); settings.traits[k] = tr; saveSettings(); }
    // a gender learned later (the Bonds page was made after the first roll) settles an unknown body
    if (tr.sex === 'x') { const g = genderOf(name); if (g) { tr.sex = g; tr.cycle = g === 'f'; saveSettings(); } }
    return tr;
}
export function charOf(name, create = true) {
    const s = chatState();
    if (!s) return null;
    const k = keyOf(name);
    if (!k) return null;
    if (!s.chars[k]) {
        if (!create) return null;
        const tr = traitsOf(name);
        s.chars[k] = {
            name, sat: 80, eng: 85, hyg: 90, own: {}, merged: true, ailments: [], slots: [],
            // somewhere in her cycle when the story meets her
            cycleStart: s.day - Math.floor(Math.random() * (tr && tr.len ? tr.len : 28)),
            preg: null, lastIntim: -99, log: [], sleptSince: true
        };
        saveChat();
    }
    const c = s.chars[k];
    if (!Array.isArray(c.ailments)) c.ailments = [];
    if (c.ailments.length > 1 && mergeAilments(c)) saveChat();   // the same ailment written twice in other words: one
    if (!Array.isArray(c.slots)) c.slots = [];
    if (!Array.isArray(c.log)) c.log = [];
    if (!Array.isArray(c.fx)) c.fx = [];
    // food and water were two scales before: one "Satiety" now, as in RPG Vitals — the two averaged once
    if (!c.merged) { if (Number.isFinite(c.hyd)) c.sat = Math.round(((Number.isFinite(c.sat) ? c.sat : 80) + c.hyd) / 2); delete c.hyd; c.merged = true; }
    if (!Number.isFinite(c.hyg)) c.hyg = 90;
    if (!c.own || typeof c.own !== 'object') c.own = {};
    return c;
}
/* Which needs this character has — chosen per character, kept with the body for good (a vampire:
   no satiety, a need of its own called "Blood"). Satiety, strength and hygiene are on until switched off. */
export const OWN_RATE = { slow: 6, mid: 12, fast: 22 };   // a part of the day costs this much
export function needsOf(name) {
    const tr = traitsOf(name);
    if (!tr) return { sat: true, eng: true, hyg: true, own: [] };
    if (!tr.needs || typeof tr.needs !== 'object') tr.needs = {};
    const n = tr.needs;
    ['sat', 'eng', 'hyg'].forEach(k => { if (typeof n[k] !== 'boolean') n[k] = true; });
    if (!Array.isArray(n.own)) n.own = [];
    return n;
}
// one of the amounts from the settings (0–100), the default when it is not a number
export function amt(k) { const v = Number(settings[k]); return Number.isFinite(v) ? clamp(v, 0, 100) : defaultSettings[k]; }
export function ownVal(c, o) { const v = c.own[o.id]; return Number.isFinite(v) ? v : 80; }
export function logIt(c, text) { c.log.push({ day: chatState().day, text }); c.log = c.log.slice(-8); }


export function pregSpeed() { const v = +settings.pregSpeed; return v === 7 || v === 30 ? v : 1; }

export function userName() { try { return getContext().name1 || 'User'; } catch (e) { return 'User'; } }

export const CONDOM_RE = /презерватив|кондом|condom|rubber/i;

export const PARTS = ['morning', 'day', 'evening', 'night'];

export function same(a, b) {
    const x = keyOf(a), y = keyOf(b);
    if (!x || !y) return false;
    try { if (window.RPG && window.RPG.match && window.RPG.match.same(x, y)) return true; } catch (e) { /* no matcher */ }
    return x === y || (x.length >= 4 && y.includes(x)) || (y.length >= 4 && x.includes(y));
}
/* The story names a thing or an ailment in its own words: "a cookie" for the "Cookie" in her pocket,
   "a bar of chocolate" for the "Chocolate bar", "bruised ribs" for "A bruised rib". Two names are the
   same when every word of the shorter one begins like a word of the other (Russian endings change the
   tail of a word, not its start). "Sore throat" and "Sore back" stay two things. */
export const NAME_STOP = new Set(['the', 'of', 'and', 'with', 'from', 'for', 'a', 'an', 'in', 'on', 'в', 'во', 'на', 'и', 'с', 'со', 'от', 'из', 'для', 'у', 'по', 'после', 'под']);
export function nameWords(x) { return String(x || '').toLowerCase().replace(/ё/g, 'е').replace(/\(.*?\)/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !NAME_STOP.has(w)); }
export function sameStart(a, b) {
    const n = Math.min(a.length, b.length), need = Math.max(3, Math.min(5, n - 1));
    let i = 0; while (i < n && a[i] === b[i]) i++;
    return i >= need;
}
export function alike(a, b) {
    if (same(a, b)) return true;
    const x = nameWords(a), y = nameWords(b);
    if (!x.length || !y.length) return false;
    const [sh, lo] = x.length <= y.length ? [x, y] : [y, x];
    return sh.every(w => lo.some(v => sameStart(w, v)));
}
/* A thing that left a pocket (taken back, removed, eaten, handed over) stays gone. The Status Bar reads
   the last ten messages, and an older line ("she slipped a cookie into her pocket", "you gave her the
   croissant") could be reported again after the thing had left — and it came back. For as many replies
   as that window holds, the same thing is not taken in again from the story; the buttons still can. */
export const GONE_TURNS = 10;

export function mergeAilments(c) {
    const out = [];
    let changed = false;
    c.ailments.forEach(a => {
        const was = a && a.name ? out.find(x => alike(x.name, a.name)) : null;
        if (!was) { out.push(a); return; }
        changed = true;   // the first (oldest) keeps its own days: a duplicate never lengthens it
    });
    if (changed) c.ailments = out;
    return changed;
}

export function presentNames() {
    const out = new Set();
    (getContext().chat || []).slice(-10).forEach(m => { if (m && !m.is_user && !m.is_system && m.name) out.add(m.name); });
    return [...out];
}

export const PLAYER_KEY = '__player';
export const BIRTH_KEY = 'rpg_body_birth';
export const STAGES = [[90, 'new'], [365, 'inf'], [1095, 'tod'], [4745, 'kid'], [6570, 'teen'], [Infinity, 'adult']];

export const busyKids = new Set();

export function sceneNow() {
    try { const sc = window.RPG && window.RPG.scene && window.RPG.scene.available && window.RPG.scene.get ? window.RPG.scene.get() : null; return sc || null; } catch (e) { return null; }
}

/* ---------------- a world card is not a body ---------------- */
export function isWorldName(name) {
    const n = String(name || '').trim();
    const main = n.split(/\s[-–—:|]\s|[(\[]/)[0].trim();
    if (/&/.test(main)) return true;
    if (/\b(academy|school|manor|atelier|service|guild|kingdom|empire|world|city|town|village|tavern|inn|hotel|rpg|simulator|adventure|story)\b/i.test(main)) return true;
    if (/(?<![\p{L}])(академи[яи]|школ[аы]|гильди[яи]|королевств[оа]|импери[яи]|мир|город|деревн[яи]|таверн[аы]|приключени[ея]|симулятор)(?![\p{L}])/iu.test(main)) return true;
    return main.split(/\s+/).length >= 4;
}
// who the tab can show for this block: the character, or — on a world card — the people inside it
export function cast() {
    const out = new Set();
    try { Object.values((engines.tbe.state() || {}).npcs || {}).forEach(n => { if (n && n.name && !isWorldName(n.name)) out.add(n.name); }); } catch (e) { /* no Bonds */ }
    const s = chatState();
    if (s) Object.values(s.chars).forEach(c => { if (c && c.name && !isWorldName(c.name)) out.add(c.name); });
    presentNames().forEach(n => { if (!isWorldName(n)) out.add(n); });
    return [...out];
}

/* ---------------- the pane ---------------- */
export const pick = {};   // block -> whose body it shows (a world card)
export const moreOpen = new Set();   // whose body settings are open — they stay open while you change them

export function partWord(p) {
    const W = { en: { morning: 'morning', day: 'day', evening: 'evening', night: 'night' }, ru: { morning: 'утро', day: 'день', evening: 'вечер', night: 'ночь' } };
    return (W[lang()] || W.en)[p] || p;
}
