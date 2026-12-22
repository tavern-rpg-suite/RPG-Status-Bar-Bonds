import { getContext } from '../../../../extensions.js';
import { I18N, langOptionsHtml } from '../locales/i18n.js';
import { engines } from '../shared/engines.js';
import { enhanceNumberInputs } from '../shared/picks.js';
import {
    defaultSettings, ARCHETYPES, ARCH_ORDER, DISPS, ACTS, STAGE_ORDER, GATES,
    CONFLICT_STYLE, MILESTONES, ROSTER_MAX, BTN_BOX,
} from './constants.js';
import {
    settings, rt, lang, t, escapeHtml, clamp, num, clone, aiName, nameKey,
    dispCap, gform, ownsChat, pinArch, saveSettings, loadState, registerChatCards, saveState,
} from './state.js';
import { hasKey, borrowedFrom, cardFor, chatCards, pinOf, buildProfile, ensureNpc } from './api.js';
import { isWin, conflictStyleKey, heatBand, pushEvent, nextStages, toggleMilestone, checkStage } from './mechanics.js';
import { stageName, capFirst, moodWord, traitPhrases, dispPhrases, updateInjections } from './turns.js';

// ============================================================
// UI — "The Album": one page per person, kept in a cloth-bound book.
// The ceiling notch on every bar is the whole design thesis made visible: you can
// see, at a glance, how far this particular woman is ever going to go.
// ============================================================
export function stageStamp(npc) {
    const stage = npc.stage;
    const cls = ['dating', 'girlfriend', 'partner', 'wife', 'stable'].includes(stage) ? 'warm'
        : (['fwb', 'crush'].includes(stage) ? 'hot' : 'cool');
    return `<span class="tbe-stamp tbe-stamp-${cls}">${escapeHtml(stageName(npc))}</span>`;
}

export function barRow(label, value, cap, key, editable) {
    const v = clamp(Math.round(value), 0, 100);
    const c = cap == null ? null : clamp(Math.round(cap), 0, 100);
    const notch = c == null ? '' : `<i class="tbe-cap" style="left:${c}%" title="${escapeHtml(t('ceiling'))}: ${c}"></i>`;
    return `<div class="tbe-row">
        <span class="tbe-row-label">${escapeHtml(label)}</span>
        <span class="tbe-bar${editable ? ' tbe-editable' : ''}" data-key="${escapeHtml(key || '')}">
            <i class="tbe-fill" style="width:${v}%"></i>${notch}
        </span>
        <span class="tbe-row-val">${v}</span>
    </div>`;
}

// The last roll deserves to look like a roll. A list of numbers told the player what
// happened; a die tells them it happened to them. Older entries stay in state and
// surface in GM mode, so nothing is actually lost.
export function checkCard(e) {
    const cls = e.res === 'crit_success' ? 'crit' : e.res === 'crit_fail' ? 'crit-fail'
        : isWin(e.res) ? 'win' : 'lose';
    const nat = (e.roll === 20 || e.roll === 1) ? ' tbe-die-nat' : '';
    return `<div class="tbe-check tbe-check-${cls}">
        <span class="tbe-die${nat}"><b>${e.roll}</b></span>
        <span class="tbe-check-info">
            <span class="tbe-check-act">${escapeHtml(t('act_' + e.act))}</span>
            <span class="tbe-check-dc">${escapeHtml(t('p_vs'))} ${e.dc}${e.body ? ` <i class="tbe-body-mod" title="${escapeHtml(engines.body.t('dice_title'))}">🎲${e.body > 0 ? '+' : ''}${e.body}</i>` : ''}</span>
            <span class="tbe-check-res">${escapeHtml(t('res_' + e.res))}</span>
        </span>
    </div>`;
}

export function logRow(e) {
    const cls = isWin(e.res) ? (e.res === 'crit_success' ? 'crit' : 'win') : (e.res === 'crit_fail' ? 'crit-fail' : 'lose');
    return `<div class="tbe-log-row">
        <span class="tbe-log-act">${escapeHtml(t('act_' + e.act))}</span>
        <span class="tbe-log-roll">${e.roll} / ${e.dc}</span>
        <span class="tbe-seal tbe-seal-${cls}">${escapeHtml(t('res_' + e.res))}</span>
    </div>`;
}

export function npcPageHtml(npc) {
    const caps = dispCap(npc.traits);
    // Three, same as the prompt gets: the phrases are sorted by how far the trait sits
    // from the middle, so a fourth adds a row of height for the weakest signal on the page.
    const words = traitPhrases(npc, 3);
    const archName = I18N.en.bonds['arch_' + npc.archetype] ? gform(t('arch_' + npc.archetype), npc.gender) : '';
    let html = `<div class="tbe-page" data-key="${escapeHtml(npc.key)}">
        <div class="tbe-page-head">
            <span class="tbe-page-name">${escapeHtml(npc.name)}</span>
            ${stageStamp(npc)}
        </div>
        ${archName ? `<div class="tbe-arch"><span class="tbe-arch-label">${escapeHtml(t('arch_label'))}</span><b>${escapeHtml(archName)}</b><button type="button" class="tbe-rescan" title="${escapeHtml(t('rescan_t'))}" aria-label="${escapeHtml(t('rescan_t'))}"><i class="fa-solid fa-rotate-right"></i></button></div>` : ''}
        <div class="tbe-traits">${words.length
        ? words.map(w => `<span class="tbe-trait"><i class="tbe-seal-dot"></i>${escapeHtml(w)}</span>`).join('')
        : `<span class="tbe-trait tbe-trait-wait"><i class="tbe-seal-dot"></i>${escapeHtml(t('no_profile'))}</span>`}</div>
        <div class="tbe-gender" title="${escapeHtml(t('gm_gender_card'))}">
            <span class="tbe-gender-label">${escapeHtml(t('gm_gender'))}</span>
            <button class="tbe-gender-opt${npc.gender !== 'm' ? ' on' : ''}" data-g="f">${escapeHtml(t('g_f'))}</button>
            <button class="tbe-gender-opt${npc.gender === 'm' ? ' on' : ''}" data-g="m">${escapeHtml(t('g_m'))}</button>
        </div>`;

    /* Archetype picker, GM mode only — same place and the same shape as the gender
       control right above it. Shown only when editing, because for normal play the
       archetype is something the model reads off the card, not a dial. */
    if (settings.gmMode) {
        const opts = ARCH_ORDER.map(a =>
            `<option value="${a}"${npc.archetype === a ? ' selected' : ''}>${escapeHtml(gform(t('arch_' + a), npc.gender))}</option>`
        ).join('');
        html += `<div class="tbe-archpick" title="${escapeHtml(t('gm_arch_card'))}">
            <span class="tbe-gender-label">${escapeHtml(t('gm_arch'))}</span>
            <select class="tbe-arch-sel">${opts}</select>
            <label class="tbe-archpin" title="${escapeHtml(t('gm_arch_pin_t'))}"><input type="checkbox" class="tbe-arch-pin"${pinOf(npc.name) ? ' checked' : ''}> 📌 ${escapeHtml(t('gm_arch_pin'))}</label>
        </div>`;
    }

    if (npc.conflict) {
        const style = CONFLICT_STYLE[lang()][npc.conflict.style] || '';
        html += `<div class="tbe-conflict"><i class="fa-solid fa-fire"></i> ${escapeHtml(npc.conflict.topic)} — ${escapeHtml(style)}</div>`;
    }

    html += `<div class="tbe-sect">${escapeHtml(t('disp'))}</div><div class="tbe-grid">`;
    for (const k of DISPS) html += barRow(t(k), npc.disp[k], caps[k], 'disp:' + k, settings.gmMode);
    html += `</div>`;

    html += `<div class="tbe-sect">${escapeHtml(t('pulse'))}</div><div class="tbe-grid">`;
    html += barRow(t('mood'), npc.pulse.mood, null, 'pulse:mood', settings.gmMode);
    html += barRow(t('arousal'), npc.pulse.arousal, null, 'pulse:arousal', settings.gmMode);
    html += barRow(t('excitement'), npc.pulse.excitement, null, 'pulse:excitement', settings.gmMode);
    html += `</div>`;

    if (npc.events.length) {
        html += `<div class="tbe-sect">${escapeHtml(gform(t('p_remembers'), npc.gender))}</div><div class="tbe-events">`;
        for (const e of npc.events.slice().reverse()) {
            html += `<div class="tbe-event"><i class="tbe-seal-dot"></i>${escapeHtml(e)}</div>`;
        }
        html += `</div>`;
    }

    html += `<div class="tbe-sect">${escapeHtml(t('milestones'))}</div>
        <div class="tbe-ms" title="${escapeHtml(t('ms_hint'))}">`;
    for (const m of MILESTONES) {
        const gate = GATES.find(g => g.milestone === m);
        const tip = gate ? t('ms_unlocks', { stage: gform(t('stage_' + gate.to), npc.gender) }) : '';
        const far = gate && !gate.from.includes(npc.stage);
        const asked = npc.awaiting === m && !npc.milestones[m];
        html += `<span class="tbe-chip${npc.milestones[m] ? ' done' : ''}${far ? ' far' : ''}${asked ? ' asked' : ''}" data-ms="${m}" title="${escapeHtml(asked ? t('ms_asked') : tip)}">${escapeHtml(t('ms_' + m))}</span>`;
    }
    html += `</div>`;

    const next = nextStages(npc);
    if (next.length) {
        html += `<div class="tbe-sect">${escapeHtml(t('next_stage'))}</div><div class="tbe-next">`;
        for (const g of next) {
            const bits = g.missing.map(m => `${escapeHtml(t(m.key))} ${m.have}/${m.need}`);
            if (g.milestone) bits.push(`${escapeHtml(t('ms_' + g.milestone))} — ${escapeHtml(t('gate_locked'))}`);
            const ready = !bits.length;
            html += `<div class="tbe-next-row${ready ? ' ready' : ''}">
                <span class="tbe-next-to">${escapeHtml(gform(t('stage_' + g.to), npc.gender))}</span>
                <span class="tbe-next-need">${ready ? '<i class="fa-solid fa-check"></i>' : escapeHtml(t('gate_need')) + ': ' + bits.join(', ')}</span>
            </div>`;
        }
        html += `</div>`;
    }

    if (npc.good.length || npc.bad.length) {
        html += `<div class="tbe-sect">${escapeHtml(t('mem_g'))} / ${escapeHtml(t('mem_b'))}</div><div class="tbe-events">`;
        for (const e of npc.good.slice().reverse()) html += `<div class="tbe-event tbe-good"><i class="tbe-seal-dot"></i>${escapeHtml(e)}</div>`;
        for (const e of npc.bad.slice().reverse()) html += `<div class="tbe-event tbe-bad"><i class="tbe-seal-dot"></i>${escapeHtml(e)}</div>`;
        html += `</div>`;
    }

    const others = Object.keys(npc.views || {}).filter(k => rt.state.npcs[k]);
    if (others.length) {
        html += `<div class="tbe-sect">${escapeHtml(t('views'))}</div>`;
        for (const k of others.sort((a, b) => npc.views[a] - npc.views[b])) {
            html += barRow(rt.state.npcs[k].name, num(npc.views[k], 0) / 2 + 50, null, 'view:' + k, false);
        }
    }

    if (npc.log.length) {
        html += `<div class="tbe-sect">${escapeHtml(t('log'))}</div>`;
        html += checkCard(npc.log[npc.log.length - 1]);
        if (settings.gmMode && npc.log.length > 1) {
            html += `<div class="tbe-log">`;
            for (const e of npc.log.slice(-4, -1).reverse()) html += logRow(e);
            html += `</div>`;
        }
    }

    if (settings.gmMode) {
        html += `<div class="tbe-gm">
            <div class="tbe-gm-hint">${escapeHtml(t('gm_hint'))}</div>
            <label>${escapeHtml(t('gm_stage'))}
                <select class="tbe-gm-stage text_pole">
                    ${STAGE_ORDER.concat(['fwb', 'stable']).map(x => `<option value="${x}"${x === npc.stage ? ' selected' : ''}>${escapeHtml(gform(t('stage_' + x), npc.gender))}</option>`).join('')}
                </select>
            </label>
            <div class="tbe-gm-btns">
                <button class="tbe-btn tbe-reroll">${escapeHtml(t('btn_reroll'))}</button>
                <button class="tbe-btn tbe-danger tbe-forget">${escapeHtml(t('btn_forget'))}</button>
            </div>
        </div>`;
    }
    html += `</div>`;
    return html;
}


// ============================================================
// THE ROSTER — adding someone by hand
// Auto-detection reads the group member list, the chat card and whoever actually
// speaks. That covers most chats and misses some: a character who has not said a
// word yet, a card whose display name differs from the name in the prose, a group
// the engine joined halfway through. Rather than make the detection cleverer and
// wronger, this is the manual door — the same door, opened by the player.
//
// Everything written here goes into THIS chat's state and nowhere else. The chat
// guard is checked before a single key is touched, because writing a page into a
// state object that belongs to a chat we already left is the one mistake here that
// silently corrupts someone else's story.
// ============================================================


// Every CARD the engine could offer, grouped by where it came from. Cards only:
// a page has to be attached to something the story can be matched against, and a
// name typed into a box is attached to nothing.
export function rosterCandidates() {
    const ctx = getContext();
    const here = chatCards().filter(c => aiName(c.name));
    const all = [];
    try {
        for (const c of (ctx.characters || [])) {
            if (!aiName(c && c.name)) continue;
            if (all.some(x => x.avatar === c.avatar)) continue;
            all.push(c);
        }
    } catch (e) { }
    all.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return { here, all, isGroup: !!ctx.groupId };
}

// The one place a page is created by hand. Returns a short reason string on refusal
// so the caller can say what happened instead of failing silently.
export function rosterAdd(rawName) {
    const chatId = getContext().chatId;
    if (!chatId) return 'nochat';
    // The state in memory must be the state belonging to the chat on screen. Without
    // this a page added right after switching chats lands in the previous one.
    if (!rt.stateReady || rt.currentChatId !== chatId) loadState(chatId);
    if (!ownsChat(chatId)) return 'nochat';

    const nm = aiName(rawName);
    if (!nm) return 'bad';
    const key = nameKey(nm);
    if (!key) return 'bad';
    // Cards only. Everything downstream — reading a character, surviving a rename,
    // matching the classifier's target — hangs off the card, so a page without one
    // is a page that cannot be kept honest.
    if (!cardFor(nm)) return 'nocard';
    if (rt.state.npcs[key]) return 'dupe';
    if (Object.keys(rt.state.npcs).length >= ROSTER_MAX) return 'full';

    const npc = ensureNpc(nm);
    if (!npc) return 'bad';
    // Asking for someone back overrides having torn them out earlier.
    if (rt.state.dismissed) delete rt.state.dismissed[key];
    // Pinned: added deliberately, so the six-page trim must drop something else first.
    npc.pinned = true;
    npc.lastSeenTurn = rt.state.turn;
    saveState(true);
    renderAlbum();
    updateInjections();
    return null;
}


export function rosterHtml() {
    const { here, all, isGroup } = rosterCandidates();
    const have = (c) => !!(rt.state && rt.state.npcs && rt.state.npcs[nameKey(c.name)]);
    const q = rt.rosterQuery.trim().toLowerCase();
    const row = (c) => `<span class="tbe-pick${have(c) ? ' tbe-pick-have' : ''}" data-name="${escapeHtml(c.name)}"${have(c) ? ` title="${escapeHtml(t('roster_here'))}"` : ''}>${escapeHtml(c.name)}${have(c) ? ' <i class="fa-solid fa-check"></i>' : ''}</span>`;
    const block = (label, cards, extra) => cards.length
        ? `<div class="tbe-pick-group"><h5>${escapeHtml(label)}</h5>${extra || ''}<div class="tbe-pick-row${extra ? ' tbe-pick-scroll' : ''}">${cards.map(row).join('')}</div></div>` : '';

    const hereAvatars = here.map(c => c.avatar);
    const rest = (q ? all.filter(c => String(c.name).toLowerCase().includes(q)) : all)
        .filter(c => !hereAvatars.includes(c.avatar));
    const full = Object.keys(rt.state && rt.state.npcs ? rt.state.npcs : {}).length >= ROSTER_MAX;

    return `<div class="tbe-roster">
        <h4>${escapeHtml(t('roster_title'))}</h4>
        <p class="tbe-roster-note">${escapeHtml(t('roster_note'))}</p>
        ${full ? `<div class="tbe-warn">${escapeHtml(t('roster_full'))}</div>` : ''}
        ${block(isGroup ? t('roster_group') : t('roster_card'), here)}
        ${all.length > here.length
            ? block(t('roster_all'), rest.length ? rest : [],
                `<input type="text" id="tbe-pick-search" class="text_pole" placeholder="${escapeHtml(t('roster_search'))}" value="${escapeHtml(rt.rosterQuery)}">`)
              || `<div class="tbe-pick-group"><h5>${escapeHtml(t('roster_all'))}</h5><input type="text" id="tbe-pick-search" class="text_pole" placeholder="${escapeHtml(t('roster_search'))}" value="${escapeHtml(rt.rosterQuery)}"><div class="tbe-pick-empty">—</div></div>`
            : ''}
        ${!all.length ? `<div class="tbe-pick-empty">${escapeHtml(t('roster_none'))}</div>` : ''}
    </div>`;
}

export function rosterFeedback(reason, name) {
    if (!reason) { toastr.success(t('roster_added', { name })); return; }
    if (reason === 'dupe') toastr.info(t('roster_dupe', { name }));
    else if (reason === 'full') toastr.warning(t('roster_full'));
    else if (reason === 'nochat') toastr.warning(t('roster_nochat'));
    else if (reason === 'nocard') toastr.warning(t('roster_nocard', { name }));
}

export function bindRosterEvents() {
    $('#tbe-body .tbe-pick').off('click.tbe').on('click.tbe', function () {
        const nm = $(this).attr('data-name') || '';
        if ($(this).hasClass('tbe-pick-have')) { toastr.info(t('roster_dupe', { name: nm })); return; }
        rosterFeedback(rosterAdd(nm), nm);
        renderAlbum();
    });
    $('#tbe-pick-search').off('input.tbe').on('input.tbe', function () {
        rt.rosterQuery = this.value || '';
        const pos = this.selectionStart;
        renderAlbum();
        const el = document.getElementById('tbe-pick-search');
        if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) { } }
    });
}

export function renderAlbum() {
    // MERGED: the relationship page is also drawn inline inside every message, so any
    // change that redraws the album has to redraw those panes too.
    try { if (typeof window.RPGSB_BONDS_REFRESH === 'function') window.RPGSB_BONDS_REFRESH(); } catch (e) { }
    const $modal = $('#tbe-album');
    if (!$modal.length) return;
    const keys = Object.keys(rt.state && rt.state.npcs ? rt.state.npcs : {});
    const addTab = `<span class="tbe-tab tbe-tab-add" title="${escapeHtml(t('roster_add'))}"><i class="fa-solid fa-plus"></i></span>`;

    if (!keys.length) {
        // An empty album used to be a dead end that only said "go talk to someone".
        // The plus is the way out of it, so it belongs here more than anywhere.
        $('#tbe-tabs').html(addTab);
        $('#tbe-body').html(rt.rosterOpen ? rosterHtml()
            : `<div class="tbe-empty"><h4>${escapeHtml(t('empty_h'))}</h4><p>${escapeHtml(t('empty_p'))}</p>
               <button class="tbe-btn" id="tbe-open-roster"><i class="fa-solid fa-plus"></i> ${escapeHtml(t('roster_add'))}</button></div>`);
        bindTabEvents();
        if (rt.rosterOpen) bindRosterEvents();
        return;
    }
    keys.sort((a, b) => num(rt.state.npcs[b].lastSeenTurn, -99) - num(rt.state.npcs[a].lastSeenTurn, -99));
    if (!rt.state.npcs[rt.state.active]) rt.state.active = keys[0];

    $('#tbe-tabs').html(keys.map(k =>
        `<span class="tbe-tab${!rt.rosterOpen && k === rt.state.active ? ' active' : ''}" data-key="${escapeHtml(k)}">${escapeHtml(rt.state.npcs[k].name)}</span>`
    ).join('') + addTab);

    if (rt.rosterOpen) {
        $('#tbe-tabs .tbe-tab-add').addClass('active');
        $('#tbe-body').html(rosterHtml());
        bindTabEvents();
        bindRosterEvents();
        return;
    }
    $('#tbe-body').html(npcPageHtml(rt.state.npcs[rt.state.active]));
    bindTabEvents();
    bindPageEvents();
}

// Tab clicks are bound separately from the page body: the roster replaces the body
// but the tab row stays, so the two cannot share one binding pass any more.
export function bindTabEvents() {
    $('#tbe-tabs .tbe-tab-add').off('click.tbe').on('click.tbe', () => { rt.rosterOpen = !rt.rosterOpen; rt.rosterQuery = ''; renderAlbum(); });
    $('#tbe-open-roster').off('click.tbe').on('click.tbe', () => { rt.rosterOpen = true; rt.rosterQuery = ''; renderAlbum(); });
    $('#tbe-tabs .tbe-tab[data-key]').off('click.tbe').on('click.tbe', function () {
        rt.rosterOpen = false;
        rt.state.active = $(this).attr('data-key');
        saveState(); renderAlbum(); updateInjections();
    });
}

export function bindPageEvents() {
    // Tab clicks now live in bindTabEvents. Left here, this selector also caught the
    // "+" tab, which carries no key — one click and the active page became undefined.
    const npc = rt.state.npcs[rt.state.active];
    if (!npc) return;

    $('#tbe-body .tbe-gender-opt').off('click.tbe').on('click.tbe', function () {
        npc.gender = $(this).data('g') === 'm' ? 'm' : 'f';
        saveState(true); renderAlbum(); updateInjections();
    });

    /* Setting the archetype by hand does what the model's answer does: it takes the
       archetype's trait profile as the new baseline. Otherwise the label would say
       "Schemer" over a pragmatist's numbers, and everything downstream — checks,
       ceilings, the phrases on the card — would still behave like a pragmatist.

       The disposition, the stage, the milestones and the history are NOT touched:
       those are what happened between these two, and they do not belong to a type. */
    $('#tbe-body .tbe-arch-sel').off('change.tbe').on('change.tbe', function () {
        const a = String($(this).val() || '');
        if (!ARCHETYPES[a]) return;
        npc.archetype = a;
        npc.traits = clone(ARCHETYPES[a]);
        if (pinOf(npc.name)) pinArch(npc, true);          // a pinned one follows the change
        saveState(true); renderAlbum(); updateInjections();
        toastr.success(t('gm_arch_set', { name: npc.name, arch: gform(t('arch_' + a), npc.gender) }));
    });

    $('#tbe-body .tbe-rescan').off('click.tbe').on('click.tbe', async function (e) { e.stopPropagation(); await rescanProfile(npc); });
    $('#tbe-body .tbe-arch-pin').off('change.tbe').on('change.tbe', function () {
        pinArch(npc, this.checked);
        toastr.success(t(this.checked ? 'gm_arch_pinned' : 'gm_arch_unpinned', { name: npc.name }));
    });

    $('#tbe-body .tbe-chip').off('click.tbe').on('click.tbe', function () {
        toggleMilestone(npc, $(this).data('ms'));
        saveState(true); renderAlbum(); updateInjections();
    });

    if (!settings.gmMode) return;

    $('#tbe-body .tbe-bar.tbe-editable').off('click.tbe').on('click.tbe', function (e) {
        const rect = this.getBoundingClientRect();
        const pct = clamp(Math.round(((e.clientX - rect.left) / rect.width) * 100), 0, 100);
        const [group, key] = String($(this).data('key')).split(':');
        if (group === 'disp') npc.disp[key] = pct; else npc.pulse[key] = pct;
        saveState(true); renderAlbum(); updateInjections();
    });
    $('#tbe-body .tbe-gm-stage').off('change.tbe').on('change.tbe', function () {
        npc.stage = $(this).val();
        saveState(true); renderAlbum(); updateInjections();
    });
    $('#tbe-body .tbe-reroll').off('click.tbe').on('click.tbe', async () => {
        npc.profiled = false;
        await buildProfile(npc);
        toastr.info(t('toast_reset'));
        renderAlbum();
    });
    $('#tbe-body .tbe-forget').off('click.tbe').on('click.tbe', () => {
        // Remembered, or the auto-registration would put the page straight back on
        // the next chat load and the button would look broken.
        if (!rt.state.dismissed) rt.state.dismissed = {};
        rt.state.dismissed[npc.key] = true;
        delete rt.state.npcs[npc.key];
        rt.state.active = Object.keys(rt.state.npcs)[0] || null;
        saveState(true); renderAlbum(); updateInjections();
    });
}

export function makeDraggable(el, handle) {
    let x = 0, y = 0;
    handle.onmousedown = (e) => {
        e.preventDefault();
        // The album is anchored bottom-right to sit above its button; once dragged it
        // switches to top-left, or the two anchors would fight each other.
        const r = el.getBoundingClientRect();
        el.style.bottom = el.style.right = 'auto';
        el.style.top = r.top + 'px';
        el.style.left = r.left + 'px';
        x = e.clientX; y = e.clientY;
        document.onmousemove = (ev) => {
            ev.preventDefault();
            const dx = x - ev.clientX, dy = y - ev.clientY;
            x = ev.clientX; y = ev.clientY;
            el.style.top = (el.offsetTop - dy) + 'px';
            el.style.left = (el.offsetLeft - dx) + 'px';
        };
        document.onmouseup = () => { document.onmousemove = null; document.onmouseup = null; };
    };
}

export function hasChat() {
    try { return !!getContext().chatId; } catch (e) { return false; }
}

// Suite convention: every module drops its button into ONE shared row. Whoever loads
// first creates it, the rest append. A flex row cannot overlap itself, however many
// modules are installed — which is the whole point.
//
// The container's styles are inline on purpose: in a stylesheet they would depend on
// whose CSS loaded, and disabling one module would shift the row for everybody else.


export function ensureButton() {
    let box = $('#' + BTN_BOX);
    if (!box.length) {
        box = $(`<div id="${BTN_BOX}" style="position:fixed; bottom:20px; right:20px; display:flex; gap:15px; z-index:3000;"></div>`);
        $('body').append(box);
    }
    if (!$('#tbe-btn').length) {
        // Same class and the same inline geometry as every other button in the suite,
        // because the row is a flex row of siblings and one button 6px smaller than the
        // rest is what made it read as bolted on. The shared class carries shape and
        // shadow only — every module paints its own colour through its own id, so ours
        // is set unconditionally. Made conditional, it renders as a transparent hole.
        const b = $(`<div class="rpg-floating-btn" id="tbe-btn" title="${escapeHtml(t('btn_bonds'))}" style="position:static; width:50px; height:50px; margin:0; display:flex; box-sizing:border-box;"><i class="fa-solid fa-ribbon"></i></div>`);
        box.append(b);
        b.off('click.tbe').on('click.tbe', () => { $('#tbe-album').toggleClass('visible'); renderAlbum(); });
    }
    // Hidden, never removed: pulling it out would renumber the row for the neighbours
    // every time a chat closes.
    $('#tbe-btn').toggle(!!settings.enabled && hasChat());
}

export function renderMainUI() {
    // MERGED: the page is drawn inside every message now, so the floating book and its
    // button are not built at all. Everything that draws them — ensureButton, the modal
    // markup, makeDraggable, the roster and its tabs — is left exactly as it was above
    // and below this function; this was the only place that called it, so switching the
    // book back on is a matter of restoring this one body.
    // Only ever touch our own things. The container belongs to the whole suite, and
    // removing it here would take every other module's button down with it.
    $('#tbe-album').remove();
    $('#tbe-btn').remove();
    if (!settings.enabled) return;
    renderAlbum();
}


// ============================================================
// SETTINGS PANEL — MERGED
// Identical controls, identical bindings, identical order. The only change is that
// they are written into the "Relationship" tab of the shared drawer instead of
// opening a drawer of their own.
// ============================================================
export function settingsHtml() {
    // open groups in frames, an emoji each, as RPG Map and Character Lens have them
    const sub = (title, body) => `<div class="rpg-sub"><div class="rpg-subhead">${title}</div>${body}</div>`;
    const chk = (id, key) => `<label class="checkbox_label"><input type="checkbox" id="${id}"> <span>${t(key)}</span></label>`;
    const num = (id, key, attrs, unit = '') => `<div class="rpg-srow"><label for="${id}">${t(key).replace(/:\s*$/, '')}${unit ? `, ${unit}` : ''}</label><input type="number" id="${id}" class="text_pole" ${attrs}></div>`;
    const hint = key => `<div class="rpg-hint">${t(key)}</div>`;
    return `
            <div class="rpg-top">
                ${chk('tbe-enabled', 'set_enable')}
                <select id="tbe-lang" class="text_pole" title="${escapeHtml(t('set_lang'))}" aria-label="${escapeHtml(t('set_lang'))}">
                    ${langOptionsHtml(settings.language)}
                </select>
            </div>
            ${sub(`🔌 ${t('sec_conn')}`, `
                <input type="text" id="tbe-base" class="text_pole" placeholder="${t('set_url')}" aria-label="${escapeHtml(t('set_url'))}">
                <input type="password" id="tbe-key" class="text_pole" placeholder="${t('set_key')}" aria-label="${escapeHtml(t('set_key'))}">
                <input type="text" id="tbe-model" class="text_pole" placeholder="${t('set_model')}" aria-label="${escapeHtml(t('set_model'))}">
                <div class="tbe-hint">${t('hint_keys')}</div>
                <div id="tbe-borrow" class="tbe-note" style="display:none;"><i class="fa-solid fa-link"></i> <span></span></div>
                <div id="tbe-nokey-warn" class="tbe-warn" style="display:none;"><i class="fa-solid fa-triangle-exclamation"></i> ${t('warn_nokey')}</div>`)}
            ${sub(`🎲 ${t('sec_checks')}`, `
                ${chk('tbe-classify', 'set_classify')}
                ${chk('tbe-autoprofile', 'set_autoprofile')}
                ${chk('tbe-intimacy', 'set_intimacy')}
                ${chk('tbe-demotion', 'set_demotion')}
                ${num('tbe-difficulty', 'set_difficulty', 'min="25" max="300"', '%')}
                ${num('tbe-pace', 'set_pace', 'min="25" max="400"', '%')}
                ${hint('hint_pace')}
                <div class="rpg-srow"><label for="tbe-defgender">${t('set_defgender')}</label>
                    <select id="tbe-defgender" class="text_pole">
                        <option value="f">${t('g_f')}</option>
                        <option value="m">${t('g_m')}</option>
                    </select></div>`)}
            ${sub(`💌 ${t('sec_init')}`, `
                ${chk('tbe-initiative', 'set_initiative')}
                <div class="rpg-in">
                    ${num('tbe-initrate', 'set_initrate', 'min="0" max="300"', '%')}
                    ${num('tbe-initf', 'set_initf', 'min="0" max="200"', '%')}
                    ${num('tbe-initm', 'set_initm', 'min="0" max="200"', '%')}
                    ${hint('hint_initgender')}
                </div>`)}
            ${sub(`🌹 ${t('sec_court')}`, `
                ${chk('tbe-courtship', 'set_courtship')}
                ${hint('hint_courtship')}
                <div class="rpg-in">${num('tbe-courtrate', 'set_courtrate', 'min="100" max="400"', '%')}</div>`)}
            ${sub(`✍️ ${t('sec_prose')}`, `
                ${chk('tbe-prose', 'set_prose')}
                ${chk('tbe-charprose', 'set_charprose')}
                <div class="rpg-in">${num('tbe-charprosew', 'set_charprosew', 'min="0" max="100"', '%')}</div>
                ${hint('hint_charprose')}`)}
            ${sub(`👥 ${t('sec_roster')}`, `
                ${chk('tbe-autoroster', 'set_autoroster')}
                ${hint('hint_autoroster')}
                ${chk('tbe-solo', 'set_solo')}
                ${hint('hint_solo')}`)}
            ${sub(`🪄 ${t('sec_prompt')}`, `
                ${num('tbe-events', 'set_events', 'min="0" max="10"')}
                ${num('tbe-depth', 'set_depth', 'min="0" max="12"')}
                ${chk('tbe-inchat', 'set_inchat')}`)}
            ${sub(`🛠️ ${t('sec_gm')}`, `
                ${chk('tbe-gm', 'set_gm')}
                ${chk('tbe-debug', 'set_debug')}`)}
`;
}

export function setupUI() {
    const $pane = $('#rpg-tab-pane-bonds');
    if (!$pane.length) return;
    $pane.html(settingsHtml());

    const bindCheck = (sel, key, after) => {
        $(sel).prop('checked', !!settings[key]).on('change', function () {
            settings[key] = this.checked; saveSettings();
            if (after) after();
        });
    };
    const bindText = (sel, key) => {
        $(sel).val(settings[key]).on('change', function () { settings[key] = $(this).val(); saveSettings(); });
    };
    const bindNum = (sel, key, lo, hi) => {
        $(sel).val(settings[key]).on('change', function () {
            settings[key] = clamp(parseInt($(this).val(), 10) || defaultSettings[key], lo, hi);
            $(this).val(settings[key]); saveSettings(); updateInjections();
        });
    };

    bindCheck('#tbe-enabled', 'enabled', () => { renderMainUI(); loadState(); updateInjections(); });
    bindCheck('#tbe-classify', 'classify');
    bindCheck('#tbe-autoprofile', 'autoProfile');
    bindCheck('#tbe-prose', 'proseGuard', updateInjections);
    bindCheck('#tbe-solo', 'pauseWhenSolo', updateInjections);
    bindCheck('#tbe-autoroster', 'autoRoster', () => { registerChatCards(); saveState(); renderAlbum(); });
    bindCheck('#tbe-intimacy', 'intimacy');
    bindCheck('#tbe-initiative', 'initiative');
    bindCheck('#tbe-demotion', 'demotion');
    bindCheck('#tbe-courtship', 'courtship', updateInjections);
    bindCheck('#tbe-charprose', 'charProse');
    bindCheck('#tbe-gm', 'gmMode', renderAlbum);
    bindCheck('#tbe-debug', 'debug');
    // Silence is the worst failure mode here: with no key the module loads, shows a
    // button, injects a profile, and never rolls anything. Say so, in the panel.
    const SRC_LABELS = {
        en: { tavern_rpg_engine: 'Tavern RPG Engine', rpg_status_bar: 'Status Bar', rpg_phone: 'Phone', rpg_diary: 'Diary', rpg_map_engine: 'Map', rpg_map: 'Map', rpg_dungeons: 'Rabbit Hole', rpg_codex: 'Codex', tavern_doors: 'Tavern Doors' },
        ru: { tavern_rpg_engine: 'Tavern RPG Engine', rpg_status_bar: 'Панель статуса', rpg_phone: 'Телефон', rpg_diary: 'Дневник', rpg_map_engine: 'Карта', rpg_map: 'Карта', rpg_dungeons: 'Кроличья нора', rpg_codex: 'Книга', tavern_doors: 'Двери' },
    };
    const refreshKeyWarning = () => {
        const from = borrowedFrom();
        const tbl = SRC_LABELS[lang()] || SRC_LABELS.en;
        $('#tbe-nokey-warn').toggle(!hasKey());
        $('#tbe-borrow').toggle(!!from).find('span').text(t('note_borrow', { src: tbl[from] || from }));
    };
    bindText('#tbe-base', 'baseUrl');
    $('#tbe-key').val(settings.apiKey).on('change', function () {
        settings.apiKey = $(this).val(); saveSettings(); refreshKeyWarning();
    });
    bindText('#tbe-model', 'model');
    bindNum('#tbe-initrate', 'initiativeRate', 0, 300);
    bindNum('#tbe-courtrate', 'courtshipRate', 100, 400);
    bindNum('#tbe-charprosew', 'charProseWeight', 0, 100);
    bindNum('#tbe-initf', 'initFemale', 0, 200);
    bindNum('#tbe-initm', 'initMale', 0, 200);
    bindNum('#tbe-difficulty', 'difficulty', 25, 300);
    bindNum('#tbe-pace', 'pace', 25, 400);
    bindNum('#tbe-depth', 'injectDepth', 0, 12);
    // the depth only means something in the chat: at the top of the prompt SillyTavern ignores it
    const depthLock = () => $('#tbe-depth').css('opacity', settings.inChat ? '' : '0.55').attr('title', settings.inChat ? '' : t('set_depth_off'));
    bindCheck('#tbe-inchat', 'inChat', () => { depthLock(); updateInjections(); });
    depthLock();
    bindNum('#tbe-events', 'promptEvents', 0, 10);
    $('#tbe-defgender').val(settings.defaultGender === 'm' ? 'm' : 'f').on('change', function () {
        settings.defaultGender = $(this).val() === 'm' ? 'm' : 'f'; saveSettings();
    });

    refreshKeyWarning();

    $('#tbe-lang').val(settings.language || 'en').on('change', function () {
        settings.language = $(this).val(); saveSettings();
        setupUI();
        renderMainUI(); updateInjections();
    });
    enhanceNumberInputs($pane[0]);
}

/* ---- what the Bonds closure hands to the host ---- */
// Two actions live only inside the album's own click handlers; they are lifted into
// named functions here so the inline copy calls exactly the same code, unchanged.
// "Read the card again": asked once, then the archetype and the character's scores come from the card anew.
// What happened between you two (disposition, stage, history) is not touched.
export async function rescanProfile(npc) {
    if (!npc) return;
    const ctx = getContext();
    let yes = false;
    try {
        // the popup takes markup: the name goes in escaped
        if (typeof ctx.callGenericPopup === 'function' && ctx.POPUP_TYPE) yes = !!(await ctx.callGenericPopup(t('rescan_q', { name: escapeHtml(npc.name) }), ctx.POPUP_TYPE.CONFIRM));
        else yes = window.confirm(t('rescan_q', { name: npc.name }));
    } catch (e) { yes = false; }
    if (!yes) return;
    npc.profiled = false;
    toastr.info(t('rescan_wait', { name: npc.name }));
    await buildProfile(npc, { force: true });
    renderAlbum();
    try { window.RPGSB_BONDS_REFRESH && window.RPGSB_BONDS_REFRESH(); } catch (e) { /* no blocks */ }
}
export async function rerollProfile(npc) {
    npc.profiled = false;
    await buildProfile(npc);
    toastr.info(t('toast_reset'));
    renderAlbum();
}
export function forgetNpc(npc) {
    // Remembered, or the auto-registration would put the page straight back on
    // the next chat load and the button would look broken.
    if (!rt.state.dismissed) rt.state.dismissed = {};
    rt.state.dismissed[npc.key] = true;
    delete rt.state.npcs[npc.key];
    rt.state.active = Object.keys(rt.state.npcs)[0] || null;
    saveState(true); renderAlbum(); updateInjections();
}
