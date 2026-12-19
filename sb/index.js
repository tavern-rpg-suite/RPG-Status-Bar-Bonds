import { engines } from '../shared/engines.js';
import { modelAnswerText } from '../shared/json.js';
import {
    settings, sbState, sbHooks, loadSettings, pruneOldStates, saveSettings,
    profileKey, getProfile, refreshLinkedStats,
} from './state.js';
import { apiKey, apiUrl, apiModel } from './api.js';
import {
    updateContextInjection, processCharacterStatus, renderInlineStatus,
    renderUnread, newestCharMessageId,
} from './render.js';
import {
    renderDynamicStats, mountSettings, scheduleReconcile,
    observeChat, refreshCastIfChanged, restoreStatusesOnLoad,
} from './settings.js';

sbHooks.apiKey = apiKey;
sbHooks.updateContextInjection = updateContextInjection;
sbHooks.renderDynamicStats = renderDynamicStats;

export const SB = (() => {
const SB_API = {
    settings: () => settings,
    loadSettings, pruneOldStates, mountSettings,
    updateContextInjection, observeChat, restoreStatusesOnLoad,
    scheduleReconcile, refreshCastIfChanged, processCharacterStatus, renderInlineStatus, renderUnread, newestCharMessageId,
    resetCast: () => { sbState.lastCastKey = ''; },
    // read only, for the joint moves of RPG Vitals: a character's Trust (or Respect / Affection), 0–100, or null — nothing is created
    trustOf: (name) => {
        if (!settings.enabled || !name) return null;
        const p = settings.profiles && settings.profiles[profileKey(name)];
        if (!p || !Array.isArray(p.stats)) return null;
        const find = re => p.stats.find(x => x && re.test(String(x.name || '')) && Number.isFinite(Number(x.value)));
        const st = find(/trust|доверие/i) || find(/respect|уважени|affection|привязан/i);
        return st ? Math.max(0, Math.min(100, Number(st.value))) : null;
    },
    // swipes: one character's values before a reply, and back
    snapProfile: (name) => { if (!settings.enabled || !name) return null; const p = getProfile(name); return JSON.parse(JSON.stringify({ stats: p.stats, summary: p.summary, msgCount: p.msgCount })); },
    restoreProfile: (name, snap) => {
        if (!snap || !Array.isArray(snap.stats)) return;
        const p = getProfile(name);
        p.stats = JSON.parse(JSON.stringify(snap.stats)); p.summary = snap.summary; p.msgCount = Number(snap.msgCount) || 0;
        refreshLinkedStats(p); saveSettings(); updateContextInjection();
    },
    // plain text through the Status Bar's own connection (the Character tab's newborn note uses it)
    hasKey: () => !!apiKey(),
    aiText: async (system, user, maxTokens = 400) => {
        if (!apiKey()) throw new Error('no-key');
        const resp = await fetch(apiUrl().replace(/\/$/, '') + '/chat/completions', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${apiKey().trim()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: apiModel(), messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.8, max_tokens: maxTokens })
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.json();
        return modelAnswerText(data);
    }
};
return SB_API;
})();

engines.sb = SB;
