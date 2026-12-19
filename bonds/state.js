import { getContext, extension_settings } from '../../../../extensions.js';
import { saveChatDebounced, saveSettingsDebounced, saveSettings as stSaveSettings } from '../../../../../script.js';
import { resolveLang, translate } from '../locales/i18n.js';
import {
    MODULE_NAME, defaultSettings, STATE_TTL_MS, ROSTER_MAX,
    TRAITS, ARCHETYPES, DISPS, VIEW_WORDS, STAGE_ORDER,
} from './constants.js';

export const settings = {};
export const rt = {
    state: null,
    currentChatId: null,
    pendingChatId: null,
    stateReady: false,
    classifyBusy: false,
    classifyFails: 0,
    classifyWarned: false,
    classifySkipUntil: 0,
    proseBusy: false,
    rosterOpen: false,
    rosterQuery: '',
};
export const tbeHooks = {
    chatCards: null,
    ensureNpc: null,
    promptNpcs: null,
    updateInjections: null,
    renderAlbum: null,
};



export function t(key, vars) { return translate('bonds', resolveLang(settings.language), key, vars); }

// ============================================================
// SMALL UTILITIES
// ============================================================
export function escapeHtml(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
export function num(x, fb = 0) { return Number.isFinite(+x) ? +x : fb; }
export function d20() { return Math.floor(Math.random() * 20) + 1; }
export function genId() { return Math.random().toString(36).slice(2, 11); }
export function clone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return o; } }
export function userName() { try { return getContext().name1 || '{{user}}'; } catch (e) { return '{{user}}'; } }
// The model sometimes returns junk instead of a name (-1, "null", bare numbers).
export function aiName(x, fallback = null, maxLen = 48) {
    const s = String(x == null ? '' : x).trim();
    if (s.length < 2 || !/\p{L}/u.test(s)) return fallback;
    if (/^(null|undefined|n\/?a|none|нет|-?\d+)$/i.test(s)) return fallback;
    return s.slice(0, maxLen);
}
// Names arrive from three places (card, group roster, classifier) with different
// casing and punctuation, so they are matched through one normalised key.
export function nameKey(n) {
    return String(n || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// ============================================================
// TRAITS — the permanent ceiling. Generated once, never edited by the story.
// ============================================================

export function dispCap(tr) {
    return {
        trust: clamp(52 + tr.stability * 0.3 + tr.curiosity * 0.12, 35, 100),
        comfort: clamp(48 + (100 - tr.shyness) * 0.35 + tr.patience * 0.14, 35, 100),
        attraction: clamp(58 + tr.confidence * 0.2 + tr.impulse * 0.18, 40, 100),
        respect: clamp(46 + tr.confidence * 0.26 + tr.patience * 0.26, 35, 100),
        affection: clamp(52 + tr.stability * 0.16 + tr.curiosity * 0.2 + (100 - tr.propriety) * 0.1, 40, 100)
    };
}


export function oform(str, gender) {
    const female = gender !== 'm';
    return String(str || '').replace(/\[([^\[\]|]*)\|([^\[\]|]*)\]/g, (_, m, f) => (female ? f : m));
}

export function viewPhrases(npc, present, limit = 2) {
    const bands = VIEW_WORDS[lang()];
    const out = [];
    for (const other of present) {
        if (other.key === npc.key) continue;
        const v = num(npc.views && npc.views[other.key], 0);
        for (const [lo, hi, w] of bands) {
            if (v > lo && v <= hi) {
                out.push(oform(gform(w.split('{other}').join(other.name), npc.gender), other.gender));
                break;
            }
        }
        if (out.length >= limit) break;
    }
    return out;
}

const MOOD_WORDS = {
    en: [[0, 20, 'wretched'], [20, 38, 'low'], [38, 62, 'level'], [62, 82, 'in good spirits'], [82, 101, 'radiant']],
    ru: [[0, 20, 'разбит{|а}'], [20, 38, 'подавлен{|а}'], [38, 62, 'ровно'], [62, 82, 'в духе'], [82, 101, 'сияет']]
};

// Russian needs a masculine and a feminine form of almost every adjective, so
// every gendered string is written once as "ровн{ый|ая}" and resolved here.
// English mostly needs pronouns, which go through the same markers.
export function gform(str, gender) {
    const female = gender !== 'm';
    return String(str || '')
        .replace(/\{user\}/g, userName())
        .replace(/\{([^{}|]*)\|([^{}|]*)\}/g, (_, m, f) => (female ? f : m))
        .replace(/\{his\}/g, female ? 'her' : 'his')
        .replace(/\{he\}/g, female ? 'she' : 'he')
        .replace(/\{He\}/g, female ? 'She' : 'He')
        .replace(/\{him\}/g, female ? 'her' : 'him')
        .replace(/\{self\}/g, female ? 'herself' : 'himself');
}

export function freshState() {
    return { npcs: {}, active: null, turn: 0, lastReplyTurn: -1, verdict: null, soloPaused: false, dismissed: {}, proseLog: {}, version: 1 };
}

export function pinArch(npc, on) {
    if (!settings.pinnedArch || typeof settings.pinnedArch !== 'object') settings.pinnedArch = {};
    const k = nameKey(npc.name); if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') return;
    if (on) settings.pinnedArch[k] = { archetype: npc.archetype, traits: clone(npc.traits), gender: npc.gender };
    else delete settings.pinnedArch[k];
    saveSettings();
}
export function freshNpc(name, traits, archetype) {
    const tr = traits || clone(ARCHETYPES.pragmatist);
    return {
        key: nameKey(name), name: name,
        gender: (settings.defaultGender === 'm' ? 'm' : 'f'),
        archetype: archetype || 'pragmatist',
        traits: tr,
        disp: { trust: 10, comfort: 12, attraction: 8, respect: 15, affection: 5 },
        pulse: { mood: 55, arousal: 5, excitement: 20 },
        stage: 'stranger',
        milestones: {},
        events: [],
        good: [],
        bad: [],
        views: {},
        log: [],
        maxTier: 0,
        conflict: null,
        failStreak: 0,
        grace: 0,
        cooldown: 0,
        lastAct: null,
        lastActTurn: -99,
        pendingInit: null,
        profiled: false,
        lastSeenTurn: -99,
        seen: 0
    };
}

export function sanitizeNpc(n) {
    if (!n || typeof n !== 'object') return null;
    if (!n.name) return null;
    n.key = n.key || nameKey(n.name);
    if (n.gender !== 'm' && n.gender !== 'f') n.gender = settings.defaultGender === 'm' ? 'm' : 'f';
    n.traits = Object.assign(clone(ARCHETYPES.pragmatist), n.traits || {});
    for (const k of TRAITS) n.traits[k] = clamp(num(n.traits[k], 50), 0, 100);
    n.disp = Object.assign({ trust: 10, comfort: 12, attraction: 8, respect: 15, affection: 5 }, n.disp || {});
    for (const k of DISPS) n.disp[k] = clamp(num(n.disp[k], 10), 0, 100);
    n.pulse = Object.assign({ mood: 55, arousal: 5, excitement: 20 }, n.pulse || {});
    for (const k of ['mood', 'arousal', 'excitement']) n.pulse[k] = clamp(num(n.pulse[k], 50), 0, 100);
    if (!STAGE_ORDER.includes(n.stage) && n.stage !== 'fwb' && n.stage !== 'stable') n.stage = 'stranger';
    if (!Array.isArray(n.log)) n.log = [];
    if (!Array.isArray(n.events)) n.events = [];
    if (!Array.isArray(n.good)) n.good = [];
    if (!Array.isArray(n.bad)) n.bad = [];
    if (!n.views || typeof n.views !== 'object') n.views = {};
    for (const k of Object.keys(n.views)) {
        const v = num(n.views[k], 0);
        if (!v) delete n.views[k]; else n.views[k] = clamp(v, -100, 100);
    }
    n.good = n.good.slice(-5);
    n.bad = n.bad.slice(-5);
    if (!n.milestones || typeof n.milestones !== 'object') n.milestones = {};
    n.log = n.log.slice(-12);
    n.events = n.events.slice(-10);
    n.maxTier = clamp(num(n.maxTier, 0), 0, 5);
    n.grace = clamp(num(n.grace, 0), 0, 3);
    n.failStreak = clamp(num(n.failStreak, 0), 0, 9);
    n.cooldown = clamp(num(n.cooldown, 0), 0, 9);
    n.pinned = !!n.pinned;
    n.avatar = (typeof n.avatar === 'string' && n.avatar) ? n.avatar : null;
    return n;
}

export function sanitizeState(s) {
    if (!s || typeof s !== 'object') return freshState();
    if (!s.npcs || typeof s.npcs !== 'object') s.npcs = {};
    for (const k of Object.keys(s.npcs)) {
        const n = sanitizeNpc(s.npcs[k]);
        if (!n) delete s.npcs[k]; else s.npcs[k] = n;
    }
    // Group chats stay small on purpose: four pages of context is the point where
    // the profile block stops being cheap. The least-seen page is dropped first.
    const keys = Object.keys(s.npcs);
    if (keys.length > 6) {
        // Least-seen goes first, but a page added by hand is never the thing to drop:
        // the player asked for it, and losing it silently on the next load is worse
        // than carrying one page more than the auto-detection would have kept.
        // Original rule: least-seen goes first. Pinned only breaks a tie, so a page
        // added by hand is not favoured over one the story actually earned.
        keys.sort((a, b) => (num(s.npcs[a].seen) - num(s.npcs[b].seen)) || (num(s.npcs[a].pinned ? 1 : 0) - num(s.npcs[b].pinned ? 1 : 0)));
        for (const k of keys.slice(0, keys.length - 6)) delete s.npcs[k];
    }
    s.turn = num(s.turn, 0);
    s.soloPaused = !!s.soloPaused;
    if (!s.dismissed || typeof s.dismissed !== 'object') s.dismissed = {};
    if (!s.npcs[s.active]) s.active = Object.keys(s.npcs)[0] || null;
    return s;
}

export function ownsChat(id) { return !!(rt.stateReady && id && rt.currentChatId === id && getContext().chatId === id); }

export function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    const loaded = Object.assign({}, defaultSettings, extension_settings[MODULE_NAME]);
    Object.keys(settings).forEach(k => delete settings[k]);
    Object.assign(settings, loaded);
    if (!settings.chatStates) settings.chatStates = {};
    if (!settings.chatStamps) settings.chatStamps = {};
    for (const k of ['injectDepth', 'initiativeRate', 'difficulty']) {
        if (!Number.isFinite(settings[k])) settings[k] = defaultSettings[k];
    }
}

export function pruneOldStates() {
    const now = Date.now();
    let changed = false;
    for (const id of Object.keys(settings.chatStates)) {
        if (!settings.chatStamps[id]) { settings.chatStamps[id] = now; changed = true; continue; }
        if (now - settings.chatStamps[id] > STATE_TTL_MS) {
            delete settings.chatStates[id]; delete settings.chatStamps[id]; changed = true;
        }
    }
    for (const id of Object.keys(settings.chatStamps)) {
        if (!settings.chatStates[id]) { delete settings.chatStamps[id]; changed = true; }
    }
    if (changed) saveSettings();
}

export function saveSettings(immediate = true) {
    extension_settings[MODULE_NAME] = settings;
    if (immediate && typeof stSaveSettings === 'function') {
        try { const p = stSaveSettings(); if (p && typeof p.catch === 'function') p.catch(() => { }); return; }
        catch (e) { /* fall through to debounced */ }
    }
    if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
}

export function loadState(explicitId) {
    const context = getContext();
    const chatId = explicitId || rt.pendingChatId || context.chatId;
    if (!chatId) {
        rt.currentChatId = null; rt.pendingChatId = null; rt.stateReady = false;
        rt.state = freshState();
        return;
    }
    rt.currentChatId = chatId; rt.pendingChatId = null; rt.stateReady = true;
    settings.chatStamps[chatId] = Date.now();

    if (settings.chatStates[chatId]) {
        rt.state = sanitizeState(settings.chatStates[chatId]);
        settings.chatStates[chatId] = rt.state;
    } else {
        let restored = false;
        const chat = context.chat;
        if (chat && chat.length > 1) {
            for (let i = chat.length - 1; i >= 0; i--) {
                const cp = chat[i].extra && chat[i].extra.tbe_checkpoint;
                if (cp) {
                    rt.state = sanitizeState(clone(cp));
                    settings.chatStates[chatId] = rt.state;
                    saveSettings();
                    restored = true;
                    break;
                }
            }
        }
        if (!restored) { rt.state = freshState(); settings.chatStates[chatId] = rt.state; }
    }
    registerChatCards();
    tbeHooks.updateInjections();
    tbeHooks.renderAlbum();
}

// Everyone whose card is in this chat gets a page, on open, without waiting for them
// to speak. This is what "it does not always pick characters up" was: detection ran
// off the classifier's target and off whoever happened to talk, so a group member who
// had not said anything yet simply did not exist to the engine.
export function registerChatCards() {
    // OFF by default. The original detection — the classifier's target, plus whoever
    // actually speaks — is the tuned behaviour and stays the default. This only adds
    // a shortcut for group chats where a member has not spoken yet, and it changes
    // which page starts out active, which is why it is not switched on for anyone
    // who did not ask for it.
    if (!settings.autoRoster) return;
    try {
        for (const c of tbeHooks.chatCards()) {
            if (Object.keys(rt.state.npcs).length >= ROSTER_MAX) break;
            const nm = aiName(c.name);
            if (!nm) continue;
            // Torn out on purpose stays torn out. Re-adding it on every chat load
            // would make the button useless.
            if (rt.state.dismissed && rt.state.dismissed[nameKey(nm)]) continue;
            const npc = tbeHooks.ensureNpc(nm);
            // ensureNpc counts a sighting; opening a chat is not one.
            if (npc) npc.seen = Math.max(0, num(npc.seen, 1) - 1);
        }
    } catch (e) { console.warn('[Bonds] could not register the chat cards:', e); }
}

export function saveState(immediate = false) {
    if (!rt.stateReady || !rt.currentChatId) return;
    const context = getContext();
    if (context.chatId && context.chatId !== rt.currentChatId) return;
    settings.chatStates[rt.currentChatId] = rt.state;
    settings.chatStamps[rt.currentChatId] = Date.now();
    saveSettings(immediate);
    const chat = context.chat;
    if (chat && chat.length > 0) {
        const last = chat[chat.length - 1];
        if (!last.extra) last.extra = {};
        last.extra.tbe_checkpoint = clone(rt.state);
        saveChatDebounced();
    }
}


export function lang() { return settings.language === 'ru' ? 'ru' : 'en'; }
