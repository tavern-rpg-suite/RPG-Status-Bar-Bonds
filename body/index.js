import { getContext } from '../../../../extensions.js';
import { engines } from '../shared/engines.js';
import {
    PLAYER_KEY, settings, bodyHooks, t, loadSettings, on, chatState, saveChat,
    charOf, pregSpeed, userName, isWorldName, cast,
} from './state.js';
import {
    cycleInfo, useCondom, dcMod, takeFromPlayer, giveToPlayer,
    onIntimacy, onScene, onReply, fromStatus, statusAsk,
    snapState, restoreState, journalStart, journalUndo, journalRedo, ageDays,
} from './simulation.js';
import {
    ageStage, ageText, babyNights, checkTerm, startLabor, deliver, closeBirth, onChat, updateInjection,
} from './birth.js';
import {
    mountSettings, paint, paintIfNeeded, refresh, exportChar, importChar,
} from './ui.js';

bodyHooks.babyNights = babyNights;
bodyHooks.updateInjection = updateInjection;
bodyHooks.checkTerm = checkTerm;
bodyHooks.deliver = deliver;
bodyHooks.closeBirth = closeBirth;
bodyHooks.refresh = refresh;

export const BODY = (() => {
/* ---------------- wiring ---------------- */
function init() {
    loadSettings();
    window.addEventListener('rpg:scene-updated', () => setTimeout(onScene, 0));
    window.addEventListener('rpg:intimacy', e => onIntimacy(e && e.detail));
}

/* ---------------- the bridge: the RPG Engine's backpack hands things over through it ---------------- */
window.RPG = window.RPG || {};
// read only: the bonds others may look at (RPG Vitals' joint moves read Trust)
window.RPG.bonds = Object.assign(window.RPG.bonds || {}, {
    available: true,
    trust: (name) => { try { return engines.sb.trustOf(String(name || '')); } catch (e) { return null; } }
});
window.RPG.body = {
    available: true,
    isEnabled: () => on() && !!settings.slots,
    cast: () => (on() ? cast() : []),
    give: (name, item) => (on() && settings.slots && item ? takeFromPlayer(name, item) : false),
    slots: (name) => { const c = on() ? charOf(name, false) : null; return c ? c.slots.map(s => ({ id: s.id, name: s.name, desc: s.desc })) : []; },
    takeBack: (name, slotId) => (on() ? giveToPlayer(name, slotId) : false),
    // a night's condom, used once whoever asks first (RPG Vitals asks for the player's side)
    useCondom: (detail, name) => (detail ? useCondom(detail, name) : false),
    dcMod: (name) => dcMod(name),
    cycle: (name) => { const ci = on() ? cycleInfo(name) : null; return ci ? Object.assign({}, ci) : null; },
    // birth and children — RPG Vitals reads the speed, and hands over the player's own birth at term
    pregSpeed: () => pregSpeed(),
    labor: (o) => {
        if (!on() || !settings.birth || !o) return false;
        const s = chatState(); if (!s) return false;
        if (s.birth) return s.birth.key === PLAYER_KEY;    // already waiting (another birth waits first)
        return startLabor({ key: PLAYER_KEY, mother: o.mother || userName(), father: o.father || '', player: true, weeks: o.weeks });
    },
    // the player's pregnancy ended in the story while the birth was waiting: that was the birth
    born: () => { const s = on() ? chatState() : null; return s && s.birth && s.birth.key === PLAYER_KEY ? !!deliver({ played: true }) : false; },
    cancelLabor: () => { const s = on() ? chatState() : null; if (s && s.birth && s.birth.key === PLAYER_KEY) { s.birth = null; closeBirth(); saveChat(); updateInjection(); refresh(); } },
    laborPending: () => { const s = on() ? chatState() : null; return !!(s && s.birth && s.birth.key === PLAYER_KEY); },
    babyNights: (name) => babyNights(name),
    children: () => { const s = on() ? chatState() : null; return s ? s.children.map(ch => ({ id: ch.id, name: ch.name, sex: ch.sex, mother: ch.mother, father: ch.father, age: ageText(ageDays(ch, chatState())), stage: ageStage(ageDays(ch, chatState())), care: ch.care })) : []; }
};

return {
    exportChar, importChar,
    settings: () => settings, init, on, mountSettings, paint, paintIfNeeded, refresh, onReply, onScene,
    fromStatus, statusAsk, dcMod, updateInjection, isWorldName, t, onChat,
    snapState, restoreState, journalStart, journalUndo, journalRedo,
    hasPane: (charName) => on() && (!isWorldName(charName) || cast().length > 0)
};
})();

engines.body = BODY;
