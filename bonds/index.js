import { engines } from '../shared/engines.js';
import { TRAITS, ARCHETYPES, ACTS } from './constants.js';
import {
    settings, rt, tbeHooks, clamp, num, clone, nameKey, gform, t,
    freshState, pinArch, sanitizeNpc, loadSettings, pruneOldStates, loadState, saveState,
} from './state.js';
import { chatCards, guessGender, pinOf, ensureNpc } from './api.js';
import { applyDelta, resolveCheck, toggleMilestone } from './mechanics.js';
import {
    traitPhrases, dispPhrases, stageName, moodWord, promptNpcs,
    readCharProse, updateInjections, onPlayerMessage, onCharacterReply,
} from './turns.js';
import {
    npcPageHtml, renderAlbum, renderMainUI, ensureButton, setupUI,
    rescanProfile, rerollProfile, forgetNpc,
} from './ui.js';

tbeHooks.chatCards = chatCards;
tbeHooks.ensureNpc = ensureNpc;
tbeHooks.promptNpcs = promptNpcs;
tbeHooks.updateInjections = updateInjections;
tbeHooks.renderAlbum = renderAlbum;

// ============================================================
// CROSS-EXTENSION BRIDGE — lets the RPG Engine (or anything else) read the
// relationship without importing it. Safe no-op for anyone who does not use it.
// ============================================================
window.BONDS = window.BONDS || {};
window.BONDS.relations = {
    available: true,
    isEnabled: () => !!settings.enabled,
    list: () => Object.values(rt.state && rt.state.npcs ? rt.state.npcs : {}).map(n => ({
        name: n.name, stage: n.stage, disp: clone(n.disp), pulse: clone(n.pulse),
        traits: clone(n.traits), conflict: !!n.conflict
    })),
    get: (name) => {
        const n = rt.state && rt.state.npcs ? rt.state.npcs[nameKey(name)] : null;
        return n ? { name: n.name, stage: n.stage, disp: clone(n.disp), pulse: clone(n.pulse), traits: clone(n.traits), conflict: !!n.conflict } : null;
    },
    /* The relationship in words, for the diary's People page (read-only), and one level 0–100 for its
       memory: the mean of trust, comfort, respect and affection (attraction is not "how close").
       Found by the name or by the first word of it ("Oliver Grant" → "Grant"'s page and back). */
    describe: (name) => {
        if (!rt.state || !rt.state.npcs || !name) return null;
        const k = nameKey(name), f = k.split(/[\s(]+/)[0];
        const n = rt.state.npcs[k] || Object.values(rt.state.npcs).find(x => { const xk = nameKey(x.name); return xk.split(/[\s(]+/)[0] === f || k.split(/[\s(]+/).includes(xk); });
        if (!n) return null;
        const d = n.disp || {};
        const level = Math.round(['trust', 'comfort', 'respect', 'affection'].reduce((a, x) => a + clamp(num(d[x], 0), 0, 100), 0) / 4);
        return { name: n.name, stage: stageName(n), toward: dispPhrases(n, 3), now: moodWord(n), level, conflict: !!n.conflict, seen: num(n.seen, 0) };
    },
    // Other modules can nudge the mood (a gift, a won duel) without touching traits.
    nudge: (name, delta) => {
        const n = rt.state && rt.state.npcs ? rt.state.npcs[nameKey(name)] : null;
        if (!n) return false;
        applyDelta(n, delta || {});
        saveState(true); updateInjections(); renderAlbum();
        return true;
    },
    // Story milestones that no dice roll can produce — a wedding, an adoption —
    // are set from outside and then unlock their gate normally.
    milestone: (name, key) => {
        const n = rt.state && rt.state.npcs ? rt.state.npcs[nameKey(name)] : null;
        if (!n || !key) return false;
        if (!n.milestones[key]) toggleMilestone(n, key);
        saveState(true); updateInjections(); renderAlbum();
        return true;
    },
    check: (name, act, ctx) => {
        const n = rt.state && rt.state.npcs ? rt.state.npcs[nameKey(name)] : null;
        if (!n || !ACTS[act]) return null;
        const out = resolveCheck(n, act, ctx || {});
        if (out) rt.state.verdict = Object.assign({ key: n.key }, out);
        saveState(true); updateInjections(); renderAlbum();
        return out;
    }
};


export const TBE = (() => {
const TBE_API = {
    settings: () => settings,
    state: () => rt.state,
    npcFor: (name) => { try { return (rt.state && rt.state.npcs) ? (rt.state.npcs[nameKey(name)] || null) : null; } catch (e) { return null; } },
    npcPageHtml, toggleMilestone, rerollProfile, rescanProfile, forgetNpc, readCharProse,
    // the archetype set by hand (GM), and kept for a character in every chat
    setArch: (npc, a) => {
        if (!npc || !ARCHETYPES[a]) return false;
        npc.archetype = a; npc.traits = clone(ARCHETYPES[a]);
        if (pinOf(npc.name)) pinArch(npc, true);
        saveState(true); updateInjections(); renderAlbum();
        toastr.success(t('gm_arch_set', { name: npc.name, arch: gform(t('arch_' + a), npc.gender) }));
        return true;
    },
    pinArch: (npc, on) => { if (!npc) return; pinArch(npc, !!on); toastr.success(t(on ? 'gm_arch_pinned' : 'gm_arch_unpinned', { name: npc.name })); },
    saveState, updateInjections, renderAlbum, renderMainUI, ensureButton,
    loadSettings, pruneOldStates, loadState, setupUI,
    freshState: () => { rt.state = freshState(); },
    releaseChat: (chatIdArg) => { rt.stateReady = false; rt.currentChatId = null; rt.pendingChatId = chatIdArg || null; rt.state = freshState(); },
    pendingChatId: () => rt.pendingChatId,
    onPlayerMessage, onCharacterReply, guessGender,
    // the eight traits and their words (the Character tab's children inherit them)
    traitKeys: () => TRAITS.slice(),
    traitWords: (traits, gender, limit = 3) => { try { return traitPhrases({ traits, gender }, limit); } catch (e) { return []; } },
    // one relationship page in and out of a character file (the Status Bar's export carries it)
    exportNpc: (name) => { const n = rt.state && rt.state.npcs ? rt.state.npcs[nameKey(name)] : null; return n ? clone(n) : null; },
    importNpc: (name, data) => {
        if (!rt.state || !data || typeof data !== 'object') return false;
        const n = sanitizeNpc(Object.assign(clone(data), { name: String(name), key: nameKey(name) }));
        if (!n) return false;
        rt.state.npcs[n.key] = n;
        if (rt.state.dismissed) delete rt.state.dismissed[n.key];
        if (!rt.state.active) rt.state.active = n.key;
        saveState(true); updateInjections(); renderAlbum();
        if (window.RPGSB_BONDS_REFRESH) window.RPGSB_BONDS_REFRESH();
        return true;
    }
};
return TBE_API;
})();

engines.tbe = TBE;
