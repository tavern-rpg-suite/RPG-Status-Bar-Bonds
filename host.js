import { getContext } from '../../../extensions.js';
import { eventSource, event_types, saveChatDebounced } from '../../../../script.js';
import { resolveLang, translate } from './locales/i18n.js';
import { SB } from './sb/index.js';
import { TBE } from './bonds/index.js';
import { BODY } from './body/index.js';
import { installSbbPicks, pickClose } from './shared/picks.js';

/* ============================================================
   HOST LAYER
   Neither engine is modified below the UI line: SB is the RPG Status Bar,
   TBE is the Tavern Bonds Engine, each still running its own settings key,
   its own state, its own prompts and its own events. This layer only does
   three things:
     1. builds ONE block inside the message with two tabs,
     2. builds ONE settings drawer with two tabs,
     3. draws the relationship page into the second tab of the block.
   ============================================================ */

const HOST_TABS = ['status', 'bonds', 'body'];
let activeInlineTab = 'status';          // remembered across redraws, per session

function hostLang() {
    // The two engines each have their own language switch. The block follows the
    // Status Bar's, because the block is the Status Bar's object.
    return resolveLang(SB.settings().language);
}
function hostT(key) {
    return translate('host', hostLang(), key);
}

function hostEscape(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function sbOn() { return !!SB.settings().enabled; }
function bondsOn() { return !!TBE.settings().enabled; }
function bodyOn() { try { return BODY.on(); } catch (e) { return false; } }
const bodyTicked = new Set();

/* ------------------------------------------------------------
   SWIPES AND REGENERATION
   Swiping, regenerating or continuing the last reply fires MESSAGE_RECEIVED again for the same
   message. The values from just before that reply (this character's stats, the Character tab's
   state, and what crossed into the player's backpack) are kept in the chat (rpg_sb_turn), so a new
   variant is counted from them instead of on top of the old variant. Each variant's result is kept
   in its own swipe (message.extra is per swipe in SillyTavern): swiping back shows it again without a
   new request. Deleting the last reply takes its consequences with it.
   ------------------------------------------------------------ */
const TURN = { ref: null, pending: false };
function turnMesKey(msg) {
    const m = String(msg && msg.mes || '');
    let h = 0; for (let i = 0; i < m.length; i++) h = (h * 31 + m.charCodeAt(i)) | 0;
    return `${typeof msg.swipe_id === 'number' ? msg.swipe_id : 0}:${m.length}:${h}`;
}
function turnRec() { const md = getContext().chatMetadata; return md && md.rpg_sb_turn && typeof md.rpg_sb_turn === 'object' ? md.rpg_sb_turn : null; }
function turnRefOk(rec) {
    const chat = getContext().chat || [];
    if (!TURN.ref) { const m = chat[rec.id]; if (m && !m.is_user && !m.is_system && m.name === rec.name) TURN.ref = m; }
    return TURN.ref;
}
// What changed from `from` to `to`, laid over `cur`: a swipe moves only what the reply changed, and
// keeps what was done by hand meanwhile (an edit in GM mode, an item handed over).
// Numbers move by the difference; lists of things with an id gain and lose those things; the rest takes `to`.
function rebase(cur, from, to) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const copy = x => (x && typeof x === 'object') ? JSON.parse(JSON.stringify(x)) : x;
    if (same(from, to)) return cur;
    if (typeof cur === 'number' && typeof from === 'number' && typeof to === 'number') return cur + (to - from);
    const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
    const idOf = x => isObj(x) ? (x.id != null ? 'i:' + x.id : (x.name != null ? 'n:' + x.name : null)) : null;
    if (Array.isArray(cur) && Array.isArray(from) && Array.isArray(to) && [...from, ...to].every(x => idOf(x) != null)) {
        const F = new Map(from.map(x => [idOf(x), x])), T = new Map(to.map(x => [idOf(x), x]));
        let out = cur.filter(x => { const k = idOf(x); return !(k != null && F.has(k) && !T.has(k)); });
        out = out.map(x => { const k = idOf(x); return (k != null && F.has(k) && T.has(k)) ? rebase(x, F.get(k), T.get(k)) : x; });
        for (const [k, x] of T) if (!F.has(k) && !out.some(y => idOf(y) === k)) out.push(copy(x));
        return out;
    }
    if (isObj(cur) && isObj(from) && isObj(to)) {
        if (cur.id != null && from.id != null && cur.id !== from.id) return cur;   // a different thing there now: not the reply's to change
        const out = { ...cur };
        for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
            if (!(k in to)) { delete out[k]; continue; }
            if (!(k in from) || !(k in cur)) { if (!(k in from) || !same(from[k], to[k])) out[k] = copy(to[k]); continue; }
            if (!same(from[k], to[k])) out[k] = rebase(cur[k], from[k], to[k]);
        }
        return out;
    }
    return copy(to);
}
function turnSnap(name) { return { sb: SB.snapProfile(name), body: BODY.snapState() }; }
function clampTurn(snap) {
    const c = v => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    if (snap.sb && Array.isArray(snap.sb.stats)) snap.sb.stats.forEach(st => { if (typeof st.value === 'number') st.value = c(st.value); });
    if (snap.sb) snap.sb.msgCount = Math.max(0, Number(snap.sb.msgCount) || 0);
    const chars = snap.body && snap.body.chars;
    if (chars && typeof chars === 'object') Object.values(chars).forEach(ch => {
        if (!ch || typeof ch !== 'object') return;
        ['sat', 'eng', 'hyg'].forEach(k => { if (typeof ch[k] === 'number') ch[k] = c(ch[k]); });
        if (ch.own && typeof ch.own === 'object') Object.keys(ch.own).forEach(k => { if (typeof ch.own[k] === 'number') ch.own[k] = c(ch.own[k]); });
    });
    return snap;
}
// move from the variant now counted to `target` (the values before the reply, or another variant's result),
// keeping what was changed by hand meanwhile
function moveTurn(rec, target) {
    const cur = turnSnap(rec.name);
    const from = rec.applied || cur;
    const next = clampTurn({ sb: rebase(cur.sb, from.sb, target.sb), body: rebase(cur.body, from.body, target.body) });
    if (next.sb) SB.restoreProfile(rec.name, next.sb);
    if (next.body) BODY.restoreState(next.body);
    rec.applied = JSON.parse(JSON.stringify({ sb: target.sb, body: target.body }));
}
function turnDropKept(msg) {
    if (!msg) return;
    if (msg.extra) delete msg.extra.rpg_turn_after;
    if (Array.isArray(msg.swipe_info)) msg.swipe_info.forEach(si => { if (si && si.extra) delete si.extra.rpg_turn_after; });
}
// back to before the reply: the values, the Character tab, the backpack, and the clock may tick again
function turnRewind(rec) {
    try { BODY.journalUndo(rec.journal || []); } catch (e) { console.warn('[Character] backpack rewind', e); }
    rec.journal = [];
    try { if (rec.before) moveTurn(rec, rec.before); } catch (e) { console.warn('[RPG Status Bar] rewind', e); }
    bodyTicked.delete(`${getContext().chatId}#${rec.id}`);
    try { BODY.journalStart(rec.id, rec.journal); } catch (e) { /* no Character tab */ }
}
function turnApplyKept(rec, kept) {
    turnRewind(rec);
    try { moveTurn(rec, kept); } catch (e) { console.warn('[RPG Status Bar] swipe back', e); }
    try { rec.journal = BODY.journalRedo(kept.journal || []); BODY.journalStart(rec.id, rec.journal); } catch (e) { /* no backpack */ }
    bodyTicked.add(`${getContext().chatId}#${rec.id}`);
    saveChatDebounced();
}
function turnKeep(id, key) {
    const rec = turnRec(); const msg = getContext().chat[id];
    if (!rec || rec.id !== id || !msg || turnMesKey(msg) !== key) return;
    const after = { key, sb: SB.snapProfile(rec.name), body: BODY.snapState(), journal: JSON.parse(JSON.stringify(rec.journal || [])) };
    rec.applied = JSON.parse(JSON.stringify({ sb: after.sb, body: after.body }));
    if (!msg.extra) msg.extra = {};
    msg.extra.rpg_turn_after = after;
    const si = Array.isArray(msg.swipe_info) ? msg.swipe_info[msg.swipe_id] : null;
    if (si && typeof si === 'object') { if (!si.extra) si.extra = {}; si.extra.rpg_turn_after = JSON.parse(JSON.stringify(after)); }
    saveChatDebounced();
}
function turnOnReceived(id) {
    const md = getContext().chatMetadata; const chat = getContext().chat || [];
    const msg = chat[id];
    if (!md || !msg || msg.is_user || msg.is_system) return { skip: false, key: null };
    const key = turnMesKey(msg);
    const rec = turnRec();
    TURN.pending = false;
    if (rec && rec.id === id && turnRefOk(rec) === msg) {
        const kept = msg.extra && msg.extra.rpg_turn_after;
        if (kept && kept.key === key) return { skip: true, key };   // this variant was already counted
        turnRewind(rec);                                              // a new variant / regeneration / continuation
        rec.applied = null;                                           // being counted: until kept, the whole state is this variant's
        return { skip: false, key };
    }
    if (rec && id < rec.id && turnRefOk(rec) && chat.includes(TURN.ref)) return { skip: false, key: null };   // an older reply: as before
    if (TURN.ref && TURN.ref !== msg) turnDropKept(TURN.ref);        // the previous reply can no longer be swiped
    md.rpg_sb_turn = { id, name: msg.name, before: turnSnap(msg.name), applied: null, journal: [] };
    TURN.ref = msg;
    try { BODY.journalStart(id, md.rpg_sb_turn.journal); } catch (e) { /* no Character tab */ }
    return { skip: false, key };
}
function turnOnSwiped(id) {
    const rec = turnRec(); const msg = (getContext().chat || [])[id];
    if (!rec || rec.id !== id || !msg || turnRefOk(rec) !== msg) return null;
    const generating = !Array.isArray(msg.swipes) || msg.swipe_id >= msg.swipes.length;
    if (generating) { turnRewind(rec); TURN.pending = true; saveChatDebounced(); return 'generating'; }
    const kept = msg.extra && msg.extra.rpg_turn_after;
    if (kept && kept.key === turnMesKey(msg)) { turnApplyKept(rec, kept); return 'kept'; }
    turnRewind(rec);
    rec.applied = null;
    return { fresh: true, key: turnMesKey(msg) };
}
// a generation stopped or failed after the rewind: the variant on screen is an old one, put its result back
function turnSettle() {
    if (!TURN.pending) return;
    TURN.pending = false;
    const rec = turnRec(); const msg = rec ? (getContext().chat || [])[rec.id] : null;
    if (!rec || !msg || turnRefOk(rec) !== msg) return;
    const kept = msg.extra && msg.extra.rpg_turn_after;
    if (kept && kept.key === turnMesKey(msg)) turnApplyKept(rec, kept);
}
// the ↻ button on the newest reply: back to before it (the clock's tick is its own, so it ticks again)
window.__rpgsbTurnRedo = (id) => {
    const rec = turnRec(); const msg = (getContext().chat || [])[id];
    if (!rec || rec.id !== id || !msg || turnRefOk(rec) !== msg) return;
    turnRewind(rec);
    rec.applied = null;
    try { const k0 = `${getContext().chatId}#${id}`; if (!bodyTicked.has(k0)) { bodyTicked.add(k0); BODY.onReply(msg.name); } } catch (e) { /* no Character tab */ }
    rec.applied = turnSnap(rec.name);
    saveChatDebounced();
};
window.__rpgsbTurnKept = (id) => { const msg = (getContext().chat || [])[id]; if (msg) turnKeep(id, turnMesKey(msg)); };
function turnOnDeleted(len) {
    const md = getContext().chatMetadata; const rec = turnRec();
    if (!md || !rec) return;
    const chat = getContext().chat || [];
    const ref = TURN.ref;
    const at = ref ? chat.indexOf(ref) : -1;
    if (at >= 0) { rec.id = at; return; }                       // an earlier message went: the reply only moved up
    if (!ref && !(typeof len === 'number' && len <= rec.id)) return;   // can't tell which went: keep it
    turnRewind(rec);
    delete md.rpg_sb_turn; TURN.ref = null; TURN.pending = false;
    try { BODY.journalStart(-1, []); } catch (e) { /* no Character tab */ }
    saveChatDebounced();
}

/* ------------------------------------------------------------
   THE SHELL
   Created once per message-and-character, then only its panes are repainted.
   It sits next to .mes_text exactly where the Status Bar always put it, for
   exactly the same reason: SillyTavern owns .mes_text and rebuilds it.
   ------------------------------------------------------------ */
function findShell(messageElement, charName) {
    return Array.from(messageElement.querySelectorAll('.rpg-inline-container'))
        .find(c => c.getAttribute('data-char') === charName) || null;
}

function ensureShell(messageId, charName) {
    const messageElement = document.querySelector(`.mes[mesid="${messageId}"]`);
    if (!messageElement) return null;

    let container = findShell(messageElement, charName);
    if (container) { syncTabs(container); return container; }

    const mesText = messageElement.querySelector('.mes_text');
    if (!mesText) return null;   // message body not built yet; avoid a detached container

    container = document.createElement('div');
    container.className = 'rpg-inline-container';
    container.setAttribute('data-char', charName);
    container.setAttribute('data-mesid', String(messageId));
    container.innerHTML = `
        <div class="rpg-inline-header" title="${hostEscape(hostT('toggle'))}">
            <div class="rpg-header-left">
                <i class="fa-solid fa-heart-pulse"></i> <span class="rpg-header-title">${hostEscape(charName)}</span>
            </div>
            <div class="rpg-header-right">
                <span class="rpg-mini-summary"></span>
                <i class="fa-solid fa-chevron-down rpg-chevron"></i>
            </div>
        </div>
        <div class="rpg-accordion-wrapper">
            <div class="rpg-inline-body">
                <div class="rpg-inline-body-inner">
                    <div class="rpg-tabs">
                        <span class="rpg-tab" data-tab="status"><i class="fa-solid fa-heart-pulse"></i> ${hostEscape(hostT('tab_status'))}</span>
                        <span class="rpg-tab" data-tab="bonds"><i class="fa-solid fa-ribbon"></i> ${hostEscape(hostT('tab_bonds'))}</span>
                        <span class="rpg-tab" data-tab="body"><i class="fa-solid fa-person"></i> ${hostEscape(hostT('tab_body'))}</span>
                    </div>
                    <div class="rpg-pane rpg-pane-status"></div>
                    <div class="rpg-pane rpg-pane-bonds"></div>
                    <div class="rpg-pane rpg-pane-body"></div>
                </div>
            </div>
        </div>`;
    mesText.insertAdjacentElement('afterend', container);

    const header = container.querySelector('.rpg-inline-header');
    const wrapper = container.querySelector('.rpg-accordion-wrapper');
    header.addEventListener('click', () => {
        pickClose(false);
        header.classList.toggle('expanded');
        wrapper.classList.toggle('expanded');
        // the status bars of a folded block are written in now, when it opens
        if (wrapper.classList.contains('expanded') && typeof container.__sbPaint === 'function') container.__sbPaint();
        paintIfNeeded(container);
        try { BODY.paintIfNeeded(container); } catch (e) { console.error('[Character] paint failed:', e); }
    });

    container.querySelectorAll('.rpg-tab').forEach(tab => {
        tab.addEventListener('click', (e) => {
            e.stopPropagation();
            pickClose(false);
            activeInlineTab = tab.getAttribute('data-tab');
            document.querySelectorAll('.rpg-inline-container').forEach(c => {
                syncTabs(c);
                if (c.querySelector('.rpg-accordion-wrapper.expanded') && typeof c.__sbPaint === 'function') c.__sbPaint();
                paintIfNeeded(c);
                try { BODY.paintIfNeeded(c); } catch (e) { /* drawn next time */ }
            });
        });
    });

    syncTabs(container);
    paintIfNeeded(container);
    return container;
}

// Which tabs exist at all depends on which engines are on: a module that is switched
// off must not leave an empty tab behind, and one running alone must not show a tab bar.
function paneHasContent(container, key) {
    // The relationship tab is offered whenever the engine has a page for this character,
    // WITHOUT painting it first — painting every block in the chat just to decide whether
    // a tab should exist is what made long chats crawl.
    if (key === 'bonds') return bondsOn() && !!TBE.npcFor(container.getAttribute('data-char') || '');
    if (key === 'body') { try { return BODY.hasPane(container.getAttribute('data-char') || ''); } catch (e) { return false; } }
    const pane = container.querySelector('.rpg-pane-status');
    if (!pane) return false;
    if (pane.getAttribute('data-empty') === '1') return false;
    if (pane.getAttribute('data-has') === '1') return true;     // bars waiting to be written when it opens
    return pane.innerHTML.trim().length > 0;
}

function syncTabs(container) {
    const avail = HOST_TABS.filter(k => (k === 'status' ? sbOn() : k === 'bonds' ? bondsOn() : bodyOn()) && paneHasContent(container, k));
    // Nothing to say yet — an empty frame under a message is worse than no frame.
    container.style.display = avail.length ? '' : 'none';
    if (!avail.length) return;
    const active = avail.includes(activeInlineTab) ? activeInlineTab : avail[0];
    container.querySelectorAll('.rpg-tab').forEach(tab => {
        const k = tab.getAttribute('data-tab');
        tab.style.display = avail.includes(k) ? '' : 'none';
        tab.classList.toggle('active', k === active);
    });
    const bar = container.querySelector('.rpg-tabs');
    if (bar) bar.style.display = avail.length > 1 ? '' : 'none';
    container.querySelectorAll('.rpg-pane').forEach(p => {
        const k = p.classList.contains('rpg-pane-status') ? 'status' : p.classList.contains('rpg-pane-body') ? 'body' : 'bonds';
        p.classList.toggle('active', k === active);
    });
}

/* ------------------------------------------------------------
   THE RELATIONSHIP PANE
   The page itself is the engine's own npcPageHtml — every section, the ceiling
   pins, the milestones, "what comes next", the memories, the views, the die and
   the GM strip. Nothing is rebuilt here and nothing is left out; only the paper
   skin is swapped for the block's dark one, in CSS.
   ------------------------------------------------------------ */
// Is this block's relationship tab actually on screen? A collapsed block, or one showing
// the status tab, is not worth a single line of HTML.
function bondsPaneVisible(container) {
    const wrap = container.querySelector('.rpg-accordion-wrapper');
    const pane = container.querySelector('.rpg-pane-bonds');
    return !!(wrap && wrap.classList.contains('expanded') && pane && pane.classList.contains('active'));
}

function paintBondsPane(container, force) {
    const pane = container.querySelector('.rpg-pane-bonds');
    if (!pane) return;
    // Not on screen: remember that it is out of date and stop. It is redrawn the moment
    // the player opens it, so what they see is always current — it is simply not built
    // for two hundred messages nobody is looking at.
    if (!force && !bondsPaneVisible(container)) { pane.setAttribute('data-stale', '1'); return; }

    const charName = container.getAttribute('data-char') || '';
    if (!bondsOn()) {
        pane.setAttribute('data-empty', '1');
        pane.innerHTML = `<div class="rpg-bonds-note">${hostEscape(hostT('bonds_off'))}</div>`;
        return;
    }
    const npc = TBE.npcFor(charName);
    if (!npc) {
        pane.setAttribute('data-empty', '1');
        pane.innerHTML = `<div class="rpg-bonds-note">${hostEscape(hostT('bonds_none'))}</div>`;
        return;
    }
    pane.removeAttribute('data-empty');
    pane.removeAttribute('data-stale');
    pane.innerHTML = TBE.npcPageHtml(npc);
    bindBondsPane(pane, npc);
}

// Draw it if it is on screen and either never drawn or out of date.
function paintIfNeeded(container) {
    const pane = container.querySelector('.rpg-pane-bonds');
    if (!pane || !bondsPaneVisible(container)) return;
    if (pane.getAttribute('data-stale') === '1' || !pane.innerHTML.trim()) paintBondsPane(container, true);
}

// The album's own bindPageEvents is bound to #tbe-body and stays bound to it. This is
// the same set of actions for the inline copy, calling the same engine functions.
function bindBondsPane(pane, npc) {
    const redraw = () => { TBE.saveState(true); TBE.updateInjections(); TBE.renderAlbum(); };

    pane.querySelectorAll('.tbe-gender-opt').forEach(el => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            npc.gender = el.getAttribute('data-g') === 'm' ? 'm' : 'f';
            redraw();
        });
    });

    pane.querySelectorAll('.tbe-chip').forEach(el => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            TBE.toggleMilestone(npc, el.getAttribute('data-ms'));
            redraw();
        });
    });
    // ↻ read the card again — for everyone, not only in GM mode
    const rescan = pane.querySelector('.tbe-rescan');
    if (rescan) rescan.addEventListener('click', async (e) => { e.stopPropagation(); await TBE.rescanProfile(npc); });

    if (!TBE.settings().gmMode) return;

    pane.querySelectorAll('.tbe-bar.tbe-editable').forEach(el => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            const rect = el.getBoundingClientRect();
            const pct = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
            const [group, key] = String(el.getAttribute('data-key')).split(':');
            if (group === 'disp') npc.disp[key] = pct;
            else if (group === 'pulse') npc.pulse[key] = pct;
            else return;
            redraw();
        });
    });
    const sel = pane.querySelector('.tbe-gm-stage');
    if (sel) sel.addEventListener('change', (e) => { e.stopPropagation(); npc.stage = sel.value; redraw(); });
    // the archetype picker in the message's own page: it was drawn there but did nothing
    const arch = pane.querySelector('.tbe-arch-sel');
    if (arch) arch.addEventListener('change', (e) => { e.stopPropagation(); TBE.setArch(npc, String(arch.value || '')); });
    const pin = pane.querySelector('.tbe-arch-pin');
    if (pin) { pin.addEventListener('click', (e) => e.stopPropagation()); pin.addEventListener('change', (e) => { e.stopPropagation(); TBE.pinArch(npc, pin.checked); }); }
    const reroll = pane.querySelector('.tbe-reroll');
    if (reroll) reroll.addEventListener('click', async (e) => { e.stopPropagation(); await TBE.rerollProfile(npc); });
    const forget = pane.querySelector('.tbe-forget');
    if (forget) forget.addEventListener('click', (e) => { e.stopPropagation(); TBE.forgetNpc(npc); });
}

// Called by the engine whenever anything about a relationship changed. Debounced:
// a single turn can redraw the album half a dozen times, and every redraw here is a
// pass over every block on screen.
let bondsRefreshTimer = null;
function refreshBondsPanes() {
    document.querySelectorAll('.rpg-inline-container').forEach(c => {
        const pane = c.querySelector('.rpg-pane-bonds');
        if (pane) pane.setAttribute('data-stale', '1');
        syncTabs(c);
        if (bondsPaneVisible(c)) paintBondsPane(c, true);   // at most the one block that is open
    });
}
window.RPGSB_BONDS_REFRESH = function () {
    clearTimeout(bondsRefreshTimer);
    bondsRefreshTimer = setTimeout(() => { try { refreshBondsPanes(); } catch (e) { console.error('[RPG Suite] relationship repaint failed:', e); } }, 120);
};

// The Status Bar asks the host for its container instead of building one.
window.RPGSB_SHELL = ensureShell;
window.RPGSB_SYNC = syncTabs;
// the Character tab switched on or off: the tab rows follow, and blocks appear where there were none
window.RPGSB_SYNC_ALL = function () { document.querySelectorAll('.rpg-inline-container').forEach(c => { syncTabs(c); try { BODY.paintIfNeeded(c); } catch (e) { /* later */ } }); scheduleMount(); };
window.RPGSB_HOST_LANG_SYNC = function () {
    const TAB_META = {
        status: { icon: 'fa-heart-pulse', key: 'tab_status' },
        bonds: { icon: 'fa-ribbon', key: 'tab_bonds' },
        body: { icon: 'fa-person', key: 'tab_body' },
    };
    document.querySelectorAll('.rpg-settings-tab[data-tab], .rpg-inline-container .rpg-tab[data-tab]').forEach(el => {
        const meta = TAB_META[el.getAttribute('data-tab')];
        if (meta) el.innerHTML = `<i class="fa-solid ${meta.icon}"></i> ${hostEscape(hostT(meta.key))}`;
    });
    document.querySelectorAll('.rpg-inline-header').forEach(el => el.setAttribute('title', hostT('toggle')));
    try {
        if (!BODY.settings().language) { BODY.mountSettings(); BODY.refresh(); }
    } catch (e) { /* Character tab unavailable */ }
};

/* ------------------------------------------------------------
   MOUNTING
   The Status Bar mounts a block for every message it has a snapshot for. That is
   not enough on its own any more: with the Status Bar off and relationships on,
   nothing would ever create a block. So the host also mounts one on the character
   messages of the current chat.
   ------------------------------------------------------------ */
function mountAll() {
    if (!sbOn() && !bondsOn() && !bodyOn()) return;
    const chat = getContext().chat;
    if (!chat || !chat.length) return;
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => {
        const id = parseInt(el.getAttribute('mesid'), 10);
        if (isNaN(id)) return;
        const msg = chat[id];
        if (!msg || msg.is_user || msg.is_system || !msg.name) return;
        ensureShell(id, msg.name);
    });
}

let mountTimer = null;
function scheduleMount() { clearTimeout(mountTimer); mountTimer = setTimeout(() => { try { mountAll(); } catch (e) { console.error('[RPG Suite] mount failed:', e); } }, 160); }

/* ------------------------------------------------------------
   THE SETTINGS DRAWER — one drawer, two tabs
   ------------------------------------------------------------ */
function settingsDrawerHtml() {
    return `
<div class="extension_settings rpg-status-settings">
    <div class="inline-drawer">
        <div class="rpg-drawer-toggle inline-drawer-header" style="cursor: pointer;">
            <b><i class="fa-solid fa-heart-pulse"></i> RPG Status Bar + Bonds</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" id="rpg-drawer-content" style="display: none; padding-top: 10px;">
            <div class="rpg-settings-tabs">
                <div class="rpg-settings-tab active" data-tab="status"><i class="fa-solid fa-heart-pulse"></i> ${hostEscape(hostT('tab_status'))}</div>
                <div class="rpg-settings-tab" data-tab="bonds"><i class="fa-solid fa-ribbon"></i> ${hostEscape(hostT('tab_bonds'))}</div>
                <div class="rpg-settings-tab" data-tab="body"><i class="fa-solid fa-person"></i> ${hostEscape(hostT('tab_body'))}</div>
            </div>
            <div id="rpg-tab-pane-status" class="rpg-settings-pane active"></div>
            <div id="rpg-tab-pane-bonds" class="rpg-settings-pane"></div>
            <div id="rpg-tab-pane-body" class="rpg-settings-pane"></div>
        </div>
    </div>
</div>`;
}

function mountDrawer() {
    $('.rpg-status-settings').remove();
    $('.tbe-settings').remove();                      // any leftover from the standalone build
    $('#extensions_settings').append(settingsDrawerHtml());

    $('.rpg-status-settings .rpg-drawer-toggle').on('click', function () {
        pickClose(false);
        $('#rpg-drawer-content').slideToggle();
        $(this).find('.inline-drawer-icon').toggleClass('down up');
    });

    $('.rpg-settings-tab').on('click', function () {
        pickClose(false);
        const k = $(this).data('tab');
        $('.rpg-settings-tab').removeClass('active');
        $(this).addClass('active');
        $('.rpg-settings-pane').removeClass('active');
        $('#rpg-tab-pane-' + k).addClass('active');
    });

    SB.mountSettings();
    TBE.setupUI();
    try { BODY.mountSettings(); } catch (e) { console.error('[Character] settings failed:', e); }
}

/* ============================================================
   WIRING — both original init blocks, merged, in their original order.
   ============================================================ */

export function initHost() {
    jQuery(() => {
    console.log('[RPG Suite] RPG Status Bar + Tavern Bonds Engine (merged) loaded');

    // --- Status Bar boot (unchanged order) ---
    try {
        SB.loadSettings();
        SB.pruneOldStates();
    } catch (e) { console.error('[RPG Status Bar] settings load failed:', e); }

    // --- Bonds boot (unchanged order) ---
    try {
        TBE.loadSettings();
        TBE.pruneOldStates();
        TBE.freshState();
    } catch (e) { console.error('[Bonds] settings load failed:', e); }

    try { BODY.init(); } catch (e) { console.error('[Character] settings load failed:', e); }

    // one drawer, three tabs — fills every pane
    try { installSbbPicks(); } catch (e) { console.error('[RPG Suite] picks install failed:', e); }
    try { mountDrawer(); } catch (e) { console.error('[RPG Suite] settings panel failed:', e); }

    try {
        SB.updateContextInjection();
        SB.observeChat();
    } catch (e) { console.error('[RPG Status Bar] init failed:', e); }

    try {
        if (getContext().chatId) TBE.loadState();
        TBE.renderMainUI();
    } catch (e) { console.error('[Bonds] init failed:', e); }

    scheduleMount();

    eventSource.on(event_types.CHAT_CHANGED, (chatIdArg) => {
        pickClose(false);
        // Bonds: release the old chat's pages immediately — an in-flight save must never
        // land in the chat we just opened.
        try {
            TBE.releaseChat(chatIdArg);
            setTimeout(() => {
                try { TBE.loadState(TBE.pendingChatId() || getContext().chatId); TBE.renderMainUI(); } catch (e) { console.error('[Bonds] chat switch failed:', e); }
                scheduleMount();
            }, 100);
        } catch (e) { console.error('[Bonds] chat switch failed:', e); }

        setTimeout(() => { try { BODY.onChat(); } catch (e) { console.warn('[Character] chat switch', e); } }, 150);

        // Status Bar
        try {
            SB.resetCast();                  // force a rebuild of the character list for the new chat
            SB.refreshCastIfChanged(true);
            SB.observeChat();                // #chat can be re-created by ST; re-arm the observer
            SB.restoreStatusesOnLoad();
        } catch (e) { console.error('[RPG Status Bar] chat switch failed:', e); }

        scheduleMount();
    });

    // Adding or removing a group member does not fire CHAT_CHANGED; these events do.
    ['GROUP_UPDATED', 'GROUP_MEMBER_DRAFTED', 'CHARACTER_EDITED', 'CHARACTER_DELETED', 'CHARACTER_DUPLICATED']
        .forEach(k => { if (event_types[k]) eventSource.on(event_types[k], () => SB.refreshCastIfChanged(false)); });

    // Events that rebuild message bodies. MORE_MESSAGES_LOADED covers the lazy printing of
    // older messages on scroll, which is not otherwise announced.
    ['MORE_MESSAGES_LOADED', 'MESSAGE_UPDATED', 'MESSAGE_DELETED', 'USER_MESSAGE_RENDERED', 'GENERATION_ENDED', 'CHAT_LOADED']
        .forEach(k => { if (event_types[k]) eventSource.on(event_types[k], () => { SB.scheduleReconcile(); scheduleMount(); }); });

    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (messageId) => {
        const msg = getContext().chat[messageId];
        if (msg && !msg.is_user && !msg.is_system) {
            if (sbOn() && msg.extra?.rpg_status?.[msg.name]) {
                SB.renderInlineStatus(messageId, msg.name, msg.extra.rpg_status[msg.name]);
            } else {
                ensureShell(messageId, msg.name);
                // the newest reply with no reading: it offers to be read (unless it is being read right now)
                if (sbOn() && Number(messageId) === SB.newestCharMessageId()) setTimeout(() => { try { SB.renderUnread(Number(messageId), msg.name); } catch (e) { /* next time */ } }, 120);
            }
        }
        SB.scheduleReconcile();
        scheduleMount();
    });

    eventSource.on(event_types.MESSAGE_EDITED, (messageId) => {
        if (!sbOn()) return;
        const msg = getContext().chat[messageId];
        if (msg && !msg.is_user && !msg.is_system && msg.extra?.rpg_status?.[msg.name]) {
            SB.renderInlineStatus(messageId, msg.name, msg.extra.rpg_status[msg.name]);
        }
    });

    // ST awaits its event handlers, so the Bonds check is resolved and injected before
    // the prompt is built. The classifier is wrapped in a 9s timeout so a dead endpoint
    // costs a delay, never a lost turn.
    eventSource.on(event_types.MESSAGE_SENT, async () => { await TBE.onPlayerMessage(); });

    // who is in the scene changes with each reply and with the Scene Card: the status note follows
    window.addEventListener('rpg:scene-updated', () => { try { SB.updateContextInjection(); } catch (e) { /* next reply */ } });
    // one reply counted: the Bonds bookkeeping, the Character tab's clock, the prose read and the status
    function countReply(messageId, key) {
        try { SB.updateContextInjection(); } catch (e) { console.warn('[RPG Status Bar] note', e); }
        // Bonds first: it is what registers whoever just spoke, so the relationship
        // tab has a page to draw by the time the block is mounted.
        try { TBE.onCharacterReply(); } catch (e) { console.error('[Bonds] reply failed:', e); }
        // the Character tab's clock: one more reply (the Scene Card's own clock, when there, moves it instead)
        // (once per message: a swipe or a regeneration fires this again for the same one)
        try { const m0 = getContext().chat[messageId]; const k0 = `${getContext().chatId}#${messageId}`; if (m0 && !m0.is_user && !m0.is_system && !bodyTicked.has(k0)) { bodyTicked.add(k0); BODY.onReply(m0.name); } } catch (e) { console.error('[Character] reply failed:', e); }
        // the clock's tick is this variant's; what the status reading finds adds to it when kept
        try { const r0 = turnRec(); if (key && r0 && r0.id === messageId) r0.applied = turnSnap(r0.name); } catch (e) { /* kept later */ }
        // Opt-in, and always after the bookkeeping above: it reads the prose that
        // was just generated rather than deciding anything about it.
        TBE.readCharProse(messageId).catch(e => console.error('[Bonds] prose read failed:', e));
        const msg = getContext().chat[messageId];
        if (msg && !msg.is_user && !msg.is_system) {
            setTimeout(async () => {
                try { await SB.processCharacterStatus(messageId, msg.name, false); } catch (e) { console.error('[RPG Status Bar] status failed:', e); }
                if (key && (!sbOn() || (msg.extra && msg.extra.rpg_status && msg.extra.rpg_status[msg.name]))) turnKeep(messageId, key);
                ensureShell(messageId, msg.name);
                window.RPGSB_BONDS_REFRESH();
            }, 50);
        }
    }
    eventSource.on(event_types.MESSAGE_RECEIVED, async (messageId) => {
        const how = turnOnReceived(messageId);
        if (how.skip) return;
        countReply(messageId, how.key);
    });

    eventSource.on(event_types.MESSAGE_SWIPED, async (messageId) => {
        const how = turnOnSwiped(messageId);
        if (how === 'generating') return;              // nothing to count yet: the new text comes with MESSAGE_RECEIVED
        if (how && how.fresh) { countReply(messageId, how.key); return; }   // an older variant never counted here
        // Deliberately NOT onCharacterReply: the turn was already processed and
        // re-running it would tick the pulse twice. Only the prose is re-read, and
        // readCharProse reverts the previous swipe's credit before doing so.
        TBE.readCharProse(messageId).catch(e => console.error('[Bonds] prose read failed:', e));
        const msg = getContext().chat[messageId];
        if (msg && !msg.is_user && !msg.is_system) {
            setTimeout(async () => {
                try { await SB.processCharacterStatus(messageId, msg.name, false); } catch (e) { console.error('[RPG Status Bar] status failed:', e); }
                ensureShell(messageId, msg.name);
                window.RPGSB_BONDS_REFRESH();
            }, 50);
        }
    });
    if (event_types.MESSAGE_DELETED) eventSource.on(event_types.MESSAGE_DELETED, (len) => turnOnDeleted(len));
    ['GENERATION_STOPPED', 'GENERATION_ENDED'].forEach(k => { if (event_types[k]) eventSource.on(event_types[k], () => turnSettle()); });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        TURN.ref = null; TURN.pending = false;
        try { const r = turnRec(); if (r) { if (!Array.isArray(r.journal)) r.journal = []; BODY.journalStart(r.id, r.journal); } else BODY.journalStart(-1, []); } catch (e) { /* no Character tab */ }
    });
    });
}
