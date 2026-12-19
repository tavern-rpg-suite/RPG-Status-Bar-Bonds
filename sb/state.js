import { getContext, extension_settings } from '../../../../extensions.js';
import { saveSettingsDebounced, characters } from '../../../../../script.js';
import { selected_group, groups } from '../../../../group-chats.js';
import { I18N, getSection, translate } from '../locales/i18n.js';

export const MODULE_NAME = 'rpg_status_bar';
export const PROMPT_KEY = 'rpg_status_injection';
export const PROMPT_KEY_LIVE = 'rpg_status_live';   // MERGED: depth-0 state directive, mirrors the Bonds verdict slot

export const settings = {};
export const sbState = {
    currentlyEditingChar: null,
    editingSet: '',   // id of the ⭐ set open in the stat editor ('' = a character is open)
    reconcileTimer: null,
    chatObserver: null,
    lastCastKey: '',
};
export const sbHooks = {
    apiKey: null,
    updateContextInjection: null,
    renderDynamicStats: null,
};

export function escapeHtml(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// The model sometimes returns junk instead of a string (-1, bare numbers, "null").
// String(x || fallback) lets it through because -1 is truthy. A real name/summary has letters.
export function aiName(x, fallback = null, maxLen = 60) {
    const s = String(x == null ? '' : x).trim();
    if (s.length < 2 || !/\p{L}/u.test(s)) return fallback;
    if (/^(null|undefined|n\/?a|none|нет|-?\d+)$/i.test(s)) return fallback;
    return s.slice(0, maxLen);
}

export function langObj() { return getSection('sb', settings.language); }
export function t(key, vars) { return translate('sb', settings.language, key, vars); }
export function colorOptions() { return langObj().colors || I18N.en.sb.colors; }
export function statPresets() { return langObj().presets || I18N.en.sb.presets; }

export const defaultSettings = {
    enabled: false,
    language: 'en',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    model: 'google/gemma-4-31b-it',
    temperature: 0.8,
    updateFrequency: 5,
    injectDepth: 0,
    inChat: false,               // off: the status goes to the top of the prompt, as always; on: into the chat at the depth (a local model then re-reads only the end)
    injectContext: true,
    influenceReply: true,   // MERGED: the live-state directive at depth 0
    sceneOnly: true,        // the model hears only of those in the scene, not of the whole group
    sceneReplies: 6,        // "in the scene": on the Scene Card's list, or spoke in the last N replies
    strictJson: true,
    perChatProfiles: false,
    myPresets: [],          // ⭐ the user's own stat sets: [{ id, name, stats }] (config only, values start full)
    myPresetDefault: '',    // id of the set new characters start with
    // myPresetAuto: the "New characters start with" checkbox (set on load, see migrateMyPreset)
    profiles: {}
};

// ⭐ My set: a clean copy of a stat list — the setup only, every bar starts full
export function cleanStats(stats) {
    return (Array.isArray(stats) ? stats : []).filter(x => x && typeof x === 'object').map(x => {
        const o = { name: String(x.name || ''), desc: String(x.desc || ''), color: String(x.color || 'blue'), value: 100, dynamicColor: !!x.dynamicColor };
        if (x.link) o.link = String(x.link);
        return o;
    });
}
export const MY_PRESETS_MAX = 30;
export const SET_OPT = '⭐set:', NEW_SET_OPT = '⭐new';
export function myPresets() {
    if (!Array.isArray(settings.myPresets)) settings.myPresets = [];
    return settings.myPresets.filter(x => x && x.id && Array.isArray(x.stats));
}
export function myPresetById(id) { return id ? myPresets().find(x => x.id === id) || null : null; }
export function myPresetStats(id) { const m = myPresetById(id); const st = m ? cleanStats(m.stats).filter(x => x.name.trim()) : []; return st.length ? st : null; }
export function cleanSetName(x) { return String(x || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40); }
// a set made by the one-set build ({ myPreset, myPresetAuto }) becomes the first named set
export function migrateMyPreset() {
    if (!Array.isArray(settings.myPresets)) settings.myPresets = [];
    if (Array.isArray(settings.myPreset) && settings.myPreset.length) {
        const id = 'm' + Date.now().toString(36);
        settings.myPresets.push({ id, name: t('preset_mine').replace(/^⭐\s*/, ''), stats: cleanStats(settings.myPreset) });
        if (!settings.myPresetDefault) settings.myPresetDefault = id;
    }
    delete settings.myPreset;
    if (typeof settings.myPresetAuto !== 'boolean') settings.myPresetAuto = !!settings.myPresetDefault;
    if (!myPresetById(settings.myPresetDefault)) settings.myPresetDefault = (myPresets()[0] || {}).id || '';
}
export function newProfile() {
    const p = makeDefaultProfile();
    const mine = settings.myPresetAuto ? myPresetStats(settings.myPresetDefault) : null;
    if (mine) p.stats = mine;
    return p;
}

export function makeDefaultProfile() {
    return {
        msgCount: 0,
        stats: [
            { name: t('stat_health'), desc: t('stat_health_desc'), color: "red", value: 100, dynamicColor: true },
            { name: t('stat_energy'), desc: t('stat_energy_desc'), color: "blue", value: 100, dynamicColor: true }
        ],
        summary: t('condition_stable')
    };
}

export function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    const loaded = Object.assign({}, defaultSettings, extension_settings[MODULE_NAME]);
    Object.keys(settings).forEach(k => delete settings[k]);
    Object.assign(settings, loaded);
    if (!settings.profiles) settings.profiles = {};
    if (!settings.chatStamps) settings.chatStamps = {};
    migrateMyPreset();
    // heal NaN/garbage saved from empty number inputs by older builds
    if (!Number.isFinite(settings.updateFrequency)) settings.updateFrequency = defaultSettings.updateFrequency;
    if (!Number.isFinite(settings.injectDepth)) settings.injectDepth = defaultSettings.injectDepth;
}

// With "per-chat" on, keys like `chatId::Name` used to pile up forever, bloating settings.json.
// Per-chat VALUES untouched for 60 days are dropped; the character's global template (plain
// `Name` key, i.e. the stat config) is never pruned, so nothing needs re-setting-up.
export const STATE_TTL_MS = 60 * 24 * 60 * 60 * 1000; // 60 days
export function pruneOldStates() {
    const now = Date.now();
    let changed = false;
    const liveChats = new Set();
    for (const key of Object.keys(settings.profiles)) {
        const i = key.indexOf('::');
        if (i < 0) continue;                      // global template — keep forever
        const chatId = key.slice(0, i);
        if (!settings.chatStamps[chatId]) { settings.chatStamps[chatId] = now; changed = true; liveChats.add(chatId); continue; } // migrate
        if (now - settings.chatStamps[chatId] > STATE_TTL_MS) { delete settings.profiles[key]; changed = true; }
        else liveChats.add(chatId);
    }
    for (const id of Object.keys(settings.chatStamps)) {
        if (!liveChats.has(id)) { delete settings.chatStamps[id]; changed = true; }
    }
    if (changed) saveSettings();
}

export function saveSettings() {
    extension_settings[MODULE_NAME] = settings;
    if (typeof saveSettingsDebounced === 'function') {
        saveSettingsDebounced();
    }
}

// When "per-chat" is on, a character's live state is stored per chat, seeded
// from the character's global template (config carries over, values are fresh).
export function profileKey(charName) {
    const chatId = getContext().chatId;
    if (settings.perChatProfiles && chatId) {
        if (!settings.chatStamps) settings.chatStamps = {};
        settings.chatStamps[chatId] = Date.now();   // touch: keeps this chat's values from being pruned
        return `${chatId}::${charName}`;
    }
    return charName;
}

export function getProfile(charName) {
    const key = profileKey(charName);
    if (!settings.profiles[key]) {
        const globalTpl = (key !== charName && settings.profiles[charName]) ? settings.profiles[charName] : null;
        settings.profiles[key] = globalTpl ? JSON.parse(JSON.stringify(globalTpl)) : newProfile();
        settings.profiles[key].msgCount = 0; // fresh counter for a new chat
    }
    let p = settings.profiles[key];
    if (p.msgCount === undefined) p.msgCount = 0;
    if (!p.stats || !Array.isArray(p.stats)) p.stats = makeDefaultProfile().stats;
    if (!p.summary) p.summary = t('condition_stable');
    return p;
}

export function resetCharacter(charName) {
    const key = profileKey(charName);
    if (settings.perChatProfiles && key !== charName && settings.profiles[charName]) {
        // per-chat: reseed from the character's global template baseline
        settings.profiles[key] = JSON.parse(JSON.stringify(settings.profiles[charName]));
        settings.profiles[key].msgCount = 0;
    } else {
        // global (or no template): restore full values and clear the summary
        const p = getProfile(charName);
        p.stats.forEach(s => { s.value = 100; });
        p.summary = t('condition_stable');
        p.msgCount = 0;
    }
    saveSettings();
    sbHooks.renderDynamicStats();
    sbHooks.updateContextInjection();
    toastr.success(t('toast_reset', { char: escapeHtml(charName) }));
}


/* ============================================================
   RPG VITALS LINK
   A stat can mirror the PLAYER's live value from the RPG Vitals
   extension (window.RPG.vitals): zero AI calls, never out of sync,
   and it stops the same HP being computed twice by two extensions.
   Vitals loads after this extension, so the bridge is checked at
   read time, never cached.
   ============================================================ */
export const LINK_KEYS = ['hp', 'hunger', 'mana', 'fatigue'];
export function vitApi() {
    const v = (typeof window !== 'undefined') && window.RPG && window.RPG.vitals;
    return (v && v.available) ? v : null;
}
export function linkedValue(link) {
    const v = vitApi();
    if (!v) return null;
    try {
        if (link === 'hp') { const h = v.getHp(); return (h && h.max > 0) ? Math.round(h.hp / h.max * 100) : null; }
        if (link === 'hunger') { const n = v.getHunger(); return isFinite(n) ? Math.round(n) : null; }
        if (link === 'mana') { const n = v.getMana(); return isFinite(n) ? Math.round(n) : null; }
        if (link === 'fatigue') { const n = v.getFatigue(); return isFinite(n) ? Math.round(n) : null; }
    } catch (e) { /* vitals mid-switch — keep the old value */ }
    return null;
}
// refresh every linked stat of a profile from Vitals; returns true if anything moved
export function refreshLinkedStats(profile) {
    let changed = false;
    (profile.stats || []).forEach(st => {
        if (!st.link) return;
        const nv = linkedValue(st.link);
        if (nv !== null && nv !== st.value) { st.value = Math.max(0, Math.min(100, nv)); changed = true; }
    });
    return changed;
}

export function getActiveCharacters() {
    let activeChars = [];
    const context = getContext();

    if (selected_group) {
        const group = groups.find(g => g.id === selected_group);
        if (group && group.members && Array.isArray(group.members)) {
            group.members.forEach(memberIdentifier => {
                let char = characters.find(c => c.avatar === memberIdentifier);
                if (!char && !isNaN(memberIdentifier)) char = characters[parseInt(memberIdentifier)];
                if (!char) char = characters.find(c => c.name === memberIdentifier);
                if (char) activeChars.push(char);
            });
        }
    } else if (context.characterId !== undefined && characters[context.characterId]) {
        activeChars.push(characters[context.characterId]);
    }

    return activeChars;
}
