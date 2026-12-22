import { getContext } from '../../../../extensions.js';
import { saveChatDebounced, setExtensionPrompt, extension_prompt_roles, characters } from '../../../../../script.js';
import { selected_group, groups } from '../../../../group-chats.js';
import { engines } from '../shared/engines.js';
import {
    PROMPT_KEY, PROMPT_KEY_LIVE, settings, sbState, sbHooks,
    escapeHtml, aiName, t, colorOptions, saveSettings, getProfile, profileKey, resetCharacter,
    refreshLinkedStats, getActiveCharacters,
} from './state.js';
import { apiKey, apiModel, calculateNewStats } from './api.js';

// === RENDER (CSS GRID ANIMATION) ===
// Resolve the container by walking the nodes rather than with an attribute selector:
// character names may contain quotes or apostrophes, which would make the selector invalid.
export function findStatusContainer(messageElement, charName) {
    return Array.from(messageElement.querySelectorAll('.rpg-inline-container'))
        .find(c => c.getAttribute('data-char') === charName) || null;
}

export function renderInlineStatus(messageId, charName, statsData, isLoading = false, isError = false) {
    // MERGED: the block is now a two-tab shell built by the host layer. Everything below
    // still produces exactly the same bars, deltas, summary and button — it is only
    // written into the "Status" pane instead of replacing the whole container.
    const container = (typeof window.RPGSB_SHELL === 'function')
        ? window.RPGSB_SHELL(messageId, charName)
        : null;
    if (!container) return;
    const pane = container.querySelector('.rpg-pane-status');
    if (!pane) return;

    const setHeader = (icon, mini, critical) => {
        const header = container.querySelector('.rpg-inline-header');
        if (!header) return;
        header.classList.toggle('rpg-header-critical', !!critical);
        const ico = header.querySelector('.rpg-header-left i');
        if (ico) ico.className = 'fa-solid ' + icon;
        const ttl = header.querySelector('.rpg-header-title');
        if (ttl) ttl.textContent = t('inline_status', { char: charName });
        const ms = header.querySelector('.rpg-mini-summary');
        if (ms) ms.textContent = mini;
    };

    if (isLoading) {
        setHeader('fa-spinner fa-spin', t('inline_analyzing'), false);
        pane.innerHTML = `<div class="rpg-loading-text rpg-loading-dots">${escapeHtml(t('inline_analyzing'))}</div>`;
        return;
    }

    if (isError) {
        setHeader('fa-triangle-exclamation', '', true);
        pane.innerHTML = `
            <div style="color:#ff6b6b; font-size:0.85rem; margin-bottom: 10px;">${escapeHtml(statsData)}</div>
            <button class="rpg-force-update" data-id="${messageId}" data-char="${escapeHtml(charName)}"><i class="fa-solid fa-rotate-right"></i> ${t('inline_retry')}</button>
        `;
    }
    else if (statsData && statsData.stats) {
        let barsHtml = '';
        let anyCritical = false;
        statsData.stats.forEach(stat => {
            let val = Math.max(0, Math.min(100, stat.value));

            // only a colour from the list: a chat or character file could carry anything in this field
            let colorClass = `rpg-color-${Object.prototype.hasOwnProperty.call(colorOptions(), stat.color) ? stat.color : 'blue'}`;
            if (stat.dynamicColor) {
                colorClass = val > 60 ? 'rpg-color-green' : (val >= 30 ? 'rpg-color-gold' : 'rpg-color-red');
            }

            const isCritical = val <= 15;
            if (isCritical) anyCritical = true;

            const d = stat.delta || 0;
            let deltaHtml = '';
            if (d > 0) deltaHtml = ` <span class="rpg-delta up">▲${d}</span>`;
            else if (d < 0) deltaHtml = ` <span class="rpg-delta down">▼${Math.abs(d)}</span>`;

            barsHtml += `
                <div class="rpg-stat-row${isCritical ? ' rpg-critical' : ''}">
                    <div class="rpg-stat-labels"><span>${escapeHtml(stat.name)}${isCritical ? ' <i class="fa-solid fa-triangle-exclamation rpg-crit-icon"></i>' : ''}</span><span>${val}/100${deltaHtml}</span></div>
                    <div class="rpg-stat-bar-bg"><div class="rpg-stat-bar-fill ${colorClass}" style="width: ${val}%"></div></div>
                </div>`;
        });

        let shortSummary = statsData.summary || t('inline_no_changes');
        if (shortSummary.length > 35) shortSummary = shortSummary.substring(0, 35) + '...';

        setHeader(anyCritical ? 'fa-triangle-exclamation' : 'fa-heart-pulse', shortSummary, anyCritical);

        const html = `
            ${barsHtml}
            <div class="rpg-body-footer">
                <div class="rpg-status-summary">${escapeHtml(statsData.summary)}</div>
                <button class="rpg-force-update" data-id="${messageId}" data-char="${escapeHtml(charName)}" title="${t('inline_recalc_title')}">
                    <i class="fa-solid fa-rotate-right"></i> ${t('inline_recalc')}
                </button>
            </div>
        `;
        /* A folded block shows only its header line (the name and the short summary are set
           above). The bars are written into the page when the block is opened — a long chat
           kept every block's bars in the page, folded or not. */
        const wrap = container.querySelector('.rpg-accordion-wrapper');
        if (wrap && !wrap.classList.contains('expanded')) {
            pane.innerHTML = '';
            pane.setAttribute('data-has', '1');
            container.__sbPaint = () => { container.__sbPaint = null; pane.removeAttribute('data-has'); pane.innerHTML = html; bindUpdate(); };
            if (typeof window.RPGSB_SYNC === 'function') window.RPGSB_SYNC(container);
            return;
        }
        container.__sbPaint = null;
        pane.removeAttribute('data-has');
        pane.innerHTML = html;
    }
    if (isLoading || isError || !(statsData && statsData.stats)) { container.__sbPaint = null; pane.removeAttribute('data-has'); }

    bindUpdate();
    function bindUpdate() {
        const updateBtn = pane.querySelector('.rpg-force-update');
        if (updateBtn) {
            updateBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                updateBtn.classList.add('rpg-force-spinning');
                await processCharacterStatus(messageId, charName, true);
            });
        }
    }

    // MERGED: the pane now has content, so the tab row may need to appear.
    if (typeof window.RPGSB_SYNC === 'function') window.RPGSB_SYNC(container);
}

/* A reply with no reading yet (its reading was dropped, or the chat was reopened before it came): the newest
   one says so and offers to be read — there used to be no button at all, the block showed only its other tabs. */
export const statusBusy = new Set();     // `${chatId}#${messageId}#${name}` being read right now
export function renderUnread(messageId, charName) {
    const msg = (getContext().chat || [])[messageId];
    if (!msg || msg.is_user || msg.is_system || msg.extra?.rpg_status?.[charName]) return;
    if (statusBusy.has(`${getContext().chatId}#${messageId}#${charName}`)) return;     // it is being read: the spinner says so
    const container = (typeof window.RPGSB_SHELL === 'function') ? window.RPGSB_SHELL(messageId, charName) : null;
    const pane = container && container.querySelector('.rpg-pane-status');
    if (!pane) return;
    const header = container.querySelector('.rpg-inline-header');
    if (header) {
        header.classList.remove('rpg-header-critical');
        const ico = header.querySelector('.rpg-header-left i'); if (ico) ico.className = 'fa-solid fa-heart-pulse';
        const ttl = header.querySelector('.rpg-header-title'); if (ttl) ttl.textContent = t('inline_status', { char: charName });
        const ms = header.querySelector('.rpg-mini-summary'); if (ms) ms.textContent = t('inline_unread');
    }
    container.__sbPaint = null; pane.removeAttribute('data-has');
    pane.innerHTML = `<div class="rpg-body-footer"><div class="rpg-status-summary">${escapeHtml(t('inline_unread'))}</div>
        <button class="rpg-force-update" data-id="${messageId}" data-char="${escapeHtml(charName)}"><i class="fa-solid fa-rotate-right"></i> ${escapeHtml(t('inline_read'))}</button></div>`;
    const btn = pane.querySelector('.rpg-force-update');
    btn.addEventListener('click', async (e) => { e.stopPropagation(); btn.classList.add('rpg-force-spinning'); await processCharacterStatus(messageId, charName, true); });
    if (typeof window.RPGSB_SYNC === 'function') window.RPGSB_SYNC(container);
}
// the reading is late: the spinner gives way to a word and a button; the answer is still awaited and put in
export function renderSlow(messageId, charName) {
    const container = (typeof window.RPGSB_SHELL === 'function') ? window.RPGSB_SHELL(messageId, charName) : null;
    const pane = container && container.querySelector('.rpg-pane-status');
    if (!pane) return;
    const header = container.querySelector('.rpg-inline-header');
    if (header) {
        const ico = header.querySelector('.rpg-header-left i'); if (ico) ico.className = 'fa-solid fa-hourglass-half';
        const ms = header.querySelector('.rpg-mini-summary'); if (ms) ms.textContent = t('inline_analyzing');
    }
    container.__sbPaint = null; pane.removeAttribute('data-has');
    pane.innerHTML = `<div class="rpg-body-footer"><div class="rpg-status-summary rpg-loading-dots">${escapeHtml(t('inline_slow'))}</div>
        <button class="rpg-force-update" data-id="${messageId}" data-char="${escapeHtml(charName)}"><i class="fa-solid fa-rotate-right"></i> ${escapeHtml(t('inline_read_again'))}</button></div>`;
    const btn = pane.querySelector('.rpg-force-update');
    btn.addEventListener('click', async (e) => { e.stopPropagation(); btn.classList.add('rpg-force-spinning'); await processCharacterStatus(messageId, charName, true); });
    if (typeof window.RPGSB_SYNC === 'function') window.RPGSB_SYNC(container);
}
/* Readings of one reply that overlap (a late one, and «Read again» pressed meanwhile): the first answer to
   come is put in, the later ones are dropped — two answers would count what was eaten or found twice. */
export const statusRuns = new Map();     // busyKey → { n: readings in flight, applied: one was put in }
export function newestCharMessageId() {
    const chat = getContext().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) { const m = chat[i]; if (m && !m.is_user && !m.is_system) return i; }
    return -1;
}
// a reading that will not be used: what this reply had before comes back, or it says it is unread
export function settleDropped(messageId, charName) {
    const msg = (getContext().chat || [])[messageId];
    if (msg && msg.extra?.rpg_status?.[charName]) renderInlineStatus(messageId, charName, msg.extra.rpg_status[charName]);
    else renderUnread(messageId, charName);
}

export async function processCharacterStatus(messageId, charName, forceUpdate = false, again = 0) {
    if (!settings.enabled) return;

    const context = getContext();
    const chat = context.chat;
    const msg = chat[messageId];
    if (!msg || msg.is_user || msg.is_system) return;

    const profile = getProfile(charName);

    if (!forceUpdate && msg.extra?.rpg_status?.[charName]) {
        renderInlineStatus(messageId, charName, msg.extra.rpg_status[charName]);
        return;
    }

    let needsApiCall = forceUpdate || again > 0;
    if (!needsApiCall) {
        profile.msgCount += 1;
        if (profile.msgCount >= settings.updateFrequency) {
            needsApiCall = true;
            profile.msgCount = 0;
        }
    }

    if (!needsApiCall) {
        refreshLinkedStats(profile);           // even without an AI call, linked bars stay live
        const currentData = { stats: JSON.parse(JSON.stringify(profile.stats)), summary: profile.summary };
        if (!msg.extra) msg.extra = {};
        if (!msg.extra.rpg_status) msg.extra.rpg_status = {};
        msg.extra.rpg_status[charName] = currentData;
        saveChatDebounced();
        renderInlineStatus(messageId, charName, currentData);
        return;
    }

    // ↻ on the newest reply reads it again from scratch: what that reply changed (the Character tab, the
    // pockets, the backpack, these values) is taken back first, so the new reading replaces it, not adds to it
    if (forceUpdate && !again && typeof window.__rpgsbTurnRedo === 'function') { try { window.__rpgsbTurnRedo(messageId); } catch (e) { console.warn('[RPG Status Bar] redo', e); } }
    renderInlineStatus(messageId, charName, null, true, false);
    const busyKey = `${context.chatId}#${messageId}#${charName}`;
    statusBusy.add(busyKey);
    let run = statusRuns.get(busyKey);
    if (!run) { run = { n: 0, applied: false }; statusRuns.set(busyKey, run); }
    run.n++;
    let left = false;
    const leave = () => { if (left) return; left = true; if (--run.n <= 0) { statusRuns.delete(busyKey); statusBusy.delete(busyKey); } };
    // a swipe or a regeneration while the model thinks: the answer is about a text no longer on screen
    const myText = msg.mes, mySwipe = msg.swipe_id;
    const myChat = context.chatId;   // message ids overlap between chats: a result arriving after a
                                     // switch used to paint the OLD chat's status onto the NEW chat's
                                     // message with the same number, and save into the wrong chat file

    try {
        const startIdx = Math.max(0, messageId - 10);
        const historySlice = chat.slice(startIdx, messageId + 1).filter(m => !m.is_system);
        // the Character tab reads only what is new since the last update: the line marks where that starts
        let bodyOn = false;
        try { bodyOn = engines.body.on(); } catch (e) { bodyOn = false; }
        let newFrom = forceUpdate ? messageId : Math.max(startIdx, messageId - Math.max(1, settings.updateFrequency) + 1);
        // your own message right before the reply is new too: "we ate and slept", written by you, used to sit
        // above the mark, so the Character tab never heard of it
        while (newFrom - 1 >= startIdx && chat[newFrom - 1] && chat[newFrom - 1].is_user) newFrom--;
        const historyText = historySlice.map(m => `${bodyOn && chat.indexOf(m) === newFrom ? '=== NEW ===\n' : ''}${m.name}: ${m.mes}`).join('\n\n');

        const result = await calculateNewStats(historyText, charName, () => { if (!run.applied && getContext().chatId === myChat) renderSlow(messageId, charName); });
        if (getContext().chatId !== myChat) return;   // chat changed while the AI was thinking
        if (run.applied) return;                      // another reading of this reply came first and was put in
        if (getContext().chat[messageId] !== msg || (msg.swipe_id ?? 0) !== (mySwipe ?? 0)) { leave(); if (!statusRuns.has(busyKey)) settleDropped(messageId, charName); return; }   // swiped meanwhile
        // The same reply, but its text changed meanwhile — edited, or rewritten by another extension (Dual-Model
        // Thoughts' auto rewrite lands right while this reads): the reading is of a text no longer there. It used
        // to be dropped without a word, and the reply was never read at all; now the new text is read.
        if (msg.mes !== myText) {
            leave();
            if (statusRuns.has(busyKey)) return;      // a newer reading is already on its way
            if (again < 2) return processCharacterStatus(messageId, charName, forceUpdate, again + 1);
            settleDropped(messageId, charName); return;
        }
        run.applied = true;

        const deltas = {};
        if (result.stats) {
            profile.stats.forEach((stat) => {
                if (stat.link) return;                    // Vitals owns this one
                if (result.stats[stat.name] !== undefined) {
                    // the model can answer with strings, -5 or 150 — a stat is always a clamped number
                    const nv = Number(result.stats[stat.name]);
                    if (!isFinite(nv)) return;
                    const oldVal = Number(stat.value) || 0;
                    stat.value = Math.max(0, Math.min(100, Math.round(nv)));
                    deltas[stat.name] = stat.value - oldVal;
                }
            });
        }
        try { if (bodyOn && result && result.body) engines.body.fromStatus(charName, result.body, messageId); } catch (e) { console.warn('[Character] status read failed', e); }
        const cleanSummary = aiName(result.summary, null, 400);   // junk ("-1") must not become the state line
        if (cleanSummary) profile.summary = cleanSummary;
        refreshLinkedStats(profile);           // stamp the snapshot with Vitals' current numbers
        saveSettings();

        const snapshotData = { stats: JSON.parse(JSON.stringify(profile.stats)), summary: profile.summary };
        snapshotData.stats.forEach(s => { s.delta = deltas[s.name] || 0; });
        if (!msg.extra) msg.extra = {};
        if (!msg.extra.rpg_status) msg.extra.rpg_status = {};
        msg.extra.rpg_status[charName] = snapshotData;
        saveChatDebounced();

        renderInlineStatus(messageId, charName, snapshotData);
        updateContextInjection();
        if (forceUpdate && typeof window.__rpgsbTurnKept === 'function') { try { window.__rpgsbTurnKept(messageId); } catch (e) { /* kept later */ } }

    } catch (e) {
        console.error(`Status Update Failed for ${charName}:`, e);
        // another reading of this reply is still on its way, or already put in: its result stays on screen
        if (!run.applied && run.n <= 1 && getContext().chatId === myChat) renderInlineStatus(messageId, charName, e.message, false, true);
    } finally { leave(); }
}

export function bandWord(val, dynamicColor) {
    // The same three thresholds the bar colouring already uses, said in words. A model
    // writes far better from "low" than from "41/100", exactly as the Bonds engine does.
    const v = Math.max(0, Math.min(100, Number(val) || 0));
    if (v > 60) return t('band_high');
    if (v >= 30) return t('band_mid');
    return t('band_low');
}

// MERGED — THE STATUS VERDICT
// The original block above is a quiet note at the author's chosen depth. This is the
// other half, borrowed from the Bonds engine's verdict slot: a short plain-language
// line at depth 0, stating what is ALREADY true, plus one rule telling the model to
// write from it. No table, no numbers for the model to negotiate with.
/* Who the model hears about: in a group, everyone in it sits in the chat's cast — the ones at home
   in the country house as much as the ones on the train. "In the scene" is decided by code, no call: not muted
   in the group, and on the Scene Card's list of who is present, or a speaker of the last N replies
   (the last two always count — the card may lag a reply behind). Nobody found: everyone, as before. */
export function sceneCharacters() {
    const all = getActiveCharacters();
    if (settings.sceneOnly === false || all.length <= 1) return all;
    let muted = [];
    try { const g = selected_group ? groups.find(x => x.id === selected_group) : null; muted = g && Array.isArray(g.disabled_members) ? g.disabled_members : []; } catch (e) { muted = []; }
    const awake = all.filter(c => !muted.includes(c.avatar));
    const first = n => String(n || '').trim().toLowerCase().split(/\s+/)[0];
    const here = new Set();
    const chat = getContext().chat || [];
    const bots = chat.filter(m => m && !m.is_user && !m.is_system && m.name);
    bots.slice(-Math.max(2, parseInt(settings.sceneReplies, 10) || 6)).forEach(m => here.add(first(m.name)));
    let listed = null;
    try {
        const sc = window.RPG && window.RPG.scene && window.RPG.scene.available && window.RPG.scene.get ? window.RPG.scene.get() : null;
        if (sc && Array.isArray(sc.characters) && sc.characters.length) listed = sc.characters.map(c => first(c && (c.name || c)));
    } catch (e) { listed = null; }
    if (listed) { here.clear(); listed.forEach(n => here.add(n)); bots.slice(-2).forEach(m => here.add(first(m.name))); }
    const out = awake.filter(c => here.has(first(c.name)));
    return out.length ? out : awake;
}

export function buildStatusDirective() {
    const lines = [];
    sceneCharacters().forEach(char => {
        const p = settings.profiles[profileKey(char.name)];
        if (!p || !Array.isArray(p.stats) || !p.stats.length) return;
        refreshLinkedStats(p);
        const bits = p.stats.map(st => `${st.name} ${Math.max(0, Math.min(100, Number(st.value) || 0))}/100 (${bandWord(st.value, st.dynamicColor)})`);
        let line = `${char.name}: ${bits.join(', ')}.`;
        if (p.summary) line += ` ${t('inj_cond')}: ${p.summary}`;
        lines.push(line);
    });
    if (!lines.length) return '';
    return `[${t('inj_head')}]\n${lines.join('\n')}\n[${t('inj_rule')}]`;
}

// where the status goes: the top of the prompt (as always), or the chat at its depth
export function injPos() { return settings.inChat ? 1 : 2; }
export function updateContextInjection() {
    if (!settings.enabled || !settings.injectContext) {
        setExtensionPrompt(PROMPT_KEY, '', 0, 0, false);
        setExtensionPrompt(PROMPT_KEY_LIVE, '', 0, 0, false);
        return;
    }

    let injectionText = "\n[System Notes - Character States]\n";
    const activeChars = sceneCharacters();
    // the reply directive below already carries each character's condition: said once, not twice
    const inDirective = new Set();
    if (settings.influenceReply) activeChars.forEach(c => { const p = settings.profiles[profileKey(c.name)]; if (p && Array.isArray(p.stats) && p.stats.length) inDirective.add(c.name); });
    let noted = 0;

    activeChars.forEach(char => {
        const p = settings.profiles[profileKey(char.name)];
        if (!p || inDirective.has(char.name)) return;
        noted++;
        refreshLinkedStats(p);
        const linked = (p.stats || []).filter(st => st.link).map(st => `${st.name} ${st.value}/100`).join(', ');
        injectionText += `${char.name}: ${p.summary}${linked ? ` (${linked})` : ''}\n`;
    });

    setExtensionPrompt(PROMPT_KEY, noted ? injectionText : '', injPos(), settings.injectDepth, false, extension_prompt_roles.SYSTEM);

    let directive = '';
    if (settings.influenceReply) {
        try { directive = buildStatusDirective(); }
        catch (e) { console.error('[RPG Status Bar] directive failed:', e); directive = ''; }
    }
    setExtensionPrompt(PROMPT_KEY_LIVE, directive, injPos(), 0, false, extension_prompt_roles.SYSTEM);
}
