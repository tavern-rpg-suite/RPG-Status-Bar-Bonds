import { getContext } from '../../../../extensions.js';
import { hasLocale, langOptionsHtml } from '../locales/i18n.js';
import { enhanceNumberInputs } from '../shared/picks.js';
import {
    NEED_PRESETS, defaultSettings, settings, rt,
    presetChosen, busyKids, pick, moreOpen,
    t, esc, clamp, d100, genId, keyOf, userName,
    cleanNeedPresets, applyNeedPreset, saveSettings, on, chatState, saveChat,
    genderOf, rollTraits, traitsOf, charOf, needsOf, amt, ownVal, pregSpeed,
    isWorldName, cast, partWord,
} from './state.js';
import {
    cycleInfo, gestDays, ageDays, pregInfo, syncDays, endPregnancy,
    inv, markGone, slotCap, takeFromPlayer, giveToPlayer, liveFx, stateBits, dcMod,
} from './simulation.js';
import {
    ageStage, ageText, kidsOf, babyNights, sexWord,
    chooseBirth, kidTraits, describeChild, createCard, careOptions, showBirth, updateInjection,
} from './birth.js';

export function meter(icon, label, val, cls, key = '') {
    const v = clamp(Math.round(val), 0, 100);
    const band = v < 25 ? 'low' : v < 55 ? 'mid' : 'high';
    const gm = settings.gm && key;
    return `<div class="rbd-need ${cls} ${band}${gm ? ' gm' : ''}"${gm ? ` data-k="${esc(key)}" title="${esc(t('gm_need_t'))}"` : ''}><span class="rbd-need-i" aria-hidden="true">${icon}</span><span class="rbd-need-l">${esc(label)}</span><span class="rbd-need-bar"><span style="width:${v}%"></span></span><span class="rbd-need-v">${v}</span></div>`;
}
// the clipping folded into a strip, in the mother's tab (or the father's, when the mother is the player)
export function birthStrip(name) {
    const s = chatState(); const b = s && s.birth;
    if (!settings.birth || !b || !(keyOf(name) === b.key || (b.player && keyOf(name) === keyOf(b.father)))) return '';
    if (b.stage === 'playing') return `<div class="rbd-quiet rbd-playing">👶 ${esc(t('np_playing'))}</div>`;
    return `<button type="button" class="rbd-strip rbd-paper rbd-torn-strip" aria-label="${esc(t('np_open'))}"><span class="rbd-strip-stamp">${esc(t('np_stamp'))}</span><span class="rbd-strip-t">${esc(t('np_head', { who: b.mother }))}</span><span class="rbd-strip-chev" aria-hidden="true">▾</span></button>`;
}
export function kidsHtml(name) {
    if (!settings.birth) return '';
    const list = kidsOf(name);
    if (!list.length) return '';
    const FROM = { m: '♀', f: '♂', n: '✦' };
    return `<div class="rbd-sect">👶 ${esc(t('children'))}</div><div class="rbd-kids">${list.map(ch => {
        const parents = [ch.mother, ch.father];
        const traits = kidTraits(ch);
        const busy = busyKids.has(ch.id);
        return `<div class="rbd-kid" data-kid="${esc(ch.id)}">
            <div class="rbd-kid-top"><span class="rbd-kid-sex" aria-hidden="true">${ch.sex === 'm' ? '👦' : '👧'}</span>
                <b class="rbd-kid-name">${esc(ch.name || t('no_name'))}</b>
                <button type="button" class="rbd-kid-btn rbd-kid-ren" title="${esc(t('rename'))}" aria-label="${esc(t('rename'))}">✎</button>
                <span class="rbd-kid-age">${esc(t('age_' + ageStage(ageDays(ch, chatState()))))} · ${esc(ageText(ageDays(ch, chatState())))}</span></div>
            <div class="rbd-kid-par">${esc(sexWord(ch.sex))} · ${esc(parents.filter(Boolean).join(' & '))}</div>
            <label class="rbd-kid-care">${esc(t('care'))} <select class="rbd-kid-carep">${careOptions(ch.care, parents)}</select><input type="text" class="rbd-kid-care-other text_pole" maxlength="60" placeholder="${esc(t('care_ph'))}" hidden></label>
            ${traits.length ? `<div class="rbd-kid-traits">${traits.map(x => `<span class="rbd-kid-tr from-${x.from}" title="🎲 ${esc(String(x.roll ?? '—'))} — ${esc(t('from_' + x.from))}"><i aria-hidden="true">${FROM[x.from]}</i> ${esc(x.word)}</span>`).join('')}</div>` : ''}
            ${busy ? `<div class="rbd-kid-desc busy">${esc(t('kid_busy'))}</div>` : ch.desc ? `<div class="rbd-kid-desc">${esc(ch.desc)}</div>` : ''}
            <div class="rpg-tools rbd-kid-tools">
                <button type="button" class="rpg-tool rbd-kid-d"${busy ? ' disabled' : ''}>✍ ${esc(ch.desc ? t('kid_redesc') : t('kid_desc'))}</button>
                <button type="button" class="rpg-tool rbd-kid-c"${ch.card ? ' disabled' : ''}>🃏 ${esc(ch.card ? t('kid_card_done') : t('kid_card'))}</button>
                <button type="button" class="rpg-tool rbd-kid-x">✕ ${esc(t('kid_del'))}</button>
            </div>
        </div>`;
    }).join('')}</div>`;
}
// in the character's body settings: which needs this one has, and needs of their own
export function needsEditHtml(name) {
    const nd = needsOf(name);
    const box = (k, icon) => `<label class="rbd-nd-chk"><input type="checkbox" class="rbd-nd" data-nd="${k}"${nd[k] ? ' checked' : ''}> ${icon} ${esc(t(k))}</label>`;
    const rateSel = (cur, cls) => `<select class="${cls}" aria-label="${esc(t('rate'))}" title="${esc(t('rate'))}">${['slow', 'mid', 'fast'].map(r => `<option value="${r}"${cur === r ? ' selected' : ''}>${esc(t('rate_' + r))}</option>`).join('')}</select>`;
    const mine = settings.needPresets || [];
    let chosen = presetChosen[keyOf(name)] || '';
    if (chosen.startsWith('u:') && !mine.some(p0 => 'u:' + p0.id === chosen)) chosen = '';
    const presetRow = `<div class="rbd-nd-preset">
            <select class="rbd-nd-psel" aria-label="${esc(t('np_pick'))}" title="${esc(t('np_pick_t'))}">
                <option value="">${esc(t('np_pick'))}</option>
                <optgroup label="${esc(t('np_built'))}">${NEED_PRESETS.map(p0 => `<option value="b:${p0.id}"${chosen === 'b:' + p0.id ? ' selected' : ''}>${esc(t('np_' + p0.id))}</option>`).join('')}</optgroup>
                ${mine.length ? `<optgroup label="${esc(t('np_mine'))}">${mine.map(p0 => `<option value="u:${esc(p0.id)}"${chosen === 'u:' + p0.id ? ' selected' : ''}>${esc(p0.name)}</option>`).join('')}</optgroup>` : ''}
            </select>
            <button type="button" class="rbd-nd-psave" title="${esc(t('np_save'))}" aria-label="${esc(t('np_save'))}">💾</button>
            <button type="button" class="rbd-nd-pdel" title="${esc(t('np_del'))}" aria-label="${esc(t('np_del'))}"${chosen.startsWith('u:') ? '' : ' disabled'}>🗑</button>
        </div>`;
    return `<fieldset class="rbd-nds"><legend>${esc(t('needs_h'))}</legend>
        ${presetRow}
        <div class="rbd-nd-row">${box('sat', '🍞')}${box('eng', '🌙')}${box('hyg', '🧼')}</div>
        ${nd.own.map(o => `<div class="rbd-nd-own" data-own="${esc(o.id)}"><span class="rbd-nd-ic">${esc(o.icon || '✦')}</span><b>${esc(o.name)}</b>${rateSel(o.rate || 'mid', 'rbd-nd-rate')}<button type="button" class="rbd-nd-x" title="${esc(t('need_del'))}" aria-label="${esc(t('need_del'))}">✕</button></div>`).join('')}
        <div class="rbd-nd-add"><input type="text" class="rbd-nd-icon" maxlength="4" placeholder="${esc(t('need_icon_ph'))}" aria-label="emoji"><input type="text" class="rbd-nd-name" maxlength="24" placeholder="${esc(t('need_name_ph'))}" aria-label="${esc(t('need_add'))}">${rateSel('mid', 'rbd-nd-newrate')}<button type="button" class="rbd-nd-plus" title="${esc(t('need_add'))}" aria-label="${esc(t('need_add'))}">＋</button></div>
    </fieldset>`;
}
export function paneHtml(name, blockChar) {
    const tr = traitsOf(name), c = charOf(name), s = chatState();
    if (!tr || !c || !s) return `<div class="rpg-bonds-note">${esc(t('nobody'))}</div>`;
    const world = isWorldName(blockChar);
    let h = '';
    if (world) {
        const list = cast();
        h += `<div class="rbd-who">${list.map(n => `<span class="rbd-chip${n === name ? ' on' : ''}" data-who="${esc(n)}">${esc(n)}</span>`).join('')}</div>`;
    }
    // the dice line: how the body moves her checks right now
    const mod = dcMod(name);
    const head = `<div class="rbd-head"><span class="rbd-day">☀ ${esc(t('day_n', { n: s.day }))}${s.part ? ` · ${esc(partWord(s.part))}` : ''}</span>${settings.dice ? `<span class="rbd-mod ${mod > 0 ? 'bad' : mod < 0 ? 'good' : ''}" title="${esc(t('dice_title'))}">🎲 ${esc(t('dice_mod'))} ${mod > 0 ? '+' : ''}${mod}</span>` : ''}</div>`;
    h += head;
    if (settings.needs) {
        const nd = needsOf(name);
        const ms = (nd.sat ? meter('🍞', t('sat'), c.sat, 'sat', 'sat') : '') + (nd.eng ? meter('🌙', t('eng'), c.eng, 'eng', 'eng') : '') + (nd.hyg ? meter('🧼', t('hyg'), c.hyg, 'hyg', 'hyg') : '')
            + nd.own.map(o => meter(o.icon || '✦', o.name, ownVal(c, o), 'own', 'own:' + o.id)).join('');
        if (ms) h += `<div class="rbd-needs">${ms}</div>`;
    }
    // the cycle
    if (settings.cycle && tr.sex === 'f') {
        const ci = cycleInfo(name);
        if (!ci) h += `<div class="rbd-cycle off">🌸 ${esc(t('no_cycle'))}</div>`;
        else if (ci.preg) {
            const txt = ci.known ? t('pregnant', { w: ci.weeks }) : ci.late >= 1 ? t('late', { n: ci.late }) : null;
            if (txt && ci.known) {
                // the weeks as a bar to term, the trimester, what it feels like, and when
                const pct = clamp(Math.round(ci.gd / ci.due * 100), 0, 100);
                h += `<div class="rbd-cycle preg rbd-preg"><span class="rbd-preg-t">🌸 <b>${esc(txt)}</b> · ${esc(t('trim' + ci.trim))}</span>
                    <span class="rbd-preg-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span>
                    <span class="rbd-preg-s">${ci.weeks >= 5 ? esc(t('sym' + ci.trim)) + ' · ' : ''}${esc(ci.term ? t('due_now') : t('due_in', { n: ci.dueIn }))}</span></div>`;
            } else if (txt) h += `<div class="rbd-cycle preg">🌸 <b>${esc(txt)}</b></div>`;
            else h += `<div class="rbd-cycle">🌸 <b>${esc(t('ph_luteal'))}</b></div>`;   // nothing to see yet
        } else {
            const ring = Math.round(ci.cd / ci.len * 100);
            h += `<div class="rbd-cycle ph-${ci.phase}"><span class="rbd-ring" style="--p:${ring}"><i>${ci.cd}</i></span><span class="rbd-cyc-t"><b>${esc(t('ph_' + ci.phase))}</b> · ${esc(t('cycle_day', { d: ci.cd, n: ci.len }))}${ci.phase === 'period' ? ` · ${esc(t('pain' + (ci.pain || 0)))}` : ''}</span></div>`;
        }
    }
    // today's states
    const sb = stateBits(c), fx = liveFx(c);
    if (sb.length || fx.length) {
        const ICON = { hangover: '🍺', sleepless: '😵', rush: '⚡', crash: '🫠', baby: '🍼' };
        h += `<div class="rbd-states">${sb.map(k => `<span class="rbd-state st-${k}">${ICON[k]} ${esc(t('st_' + k))}</span>`).join('')}${fx.map(f => `<span class="rbd-state rbd-fx ${f.kind === 'debuff' ? 'debuff' : 'buff'}" data-fx="${esc(f.id)}" title="${esc(f.name + (f.count > 1 ? ' ×' + f.count : '') + (f.desc ? ' — ' + f.desc : ''))}"><i class="rbd-fx-heart" aria-hidden="true">♥</i> ${esc(f.name)}${f.count > 1 ? `<span class="rbd-fx-n">×${f.count}</span>` : ''}<i class="rbd-fx-t" title="${esc(t('fx_left', { n: f.until - s.turn }))}">${esc(t('fx_left_s', { n: f.until - s.turn }))}</i><b class="rbd-x" title="${esc(t('remove'))}" role="button" tabindex="0">✕</b></span>`).join('')}</div>`;
    }
    // ailments
    if (settings.ailments) {
        h += `<div class="rbd-sect">${esc(t('ailments'))}</div>`;
        h += c.ailments.length
            ? `<div class="rbd-ails">${c.ailments.map(a => `<span class="rbd-ail" data-id="${esc(a.id)}">${a.from === 'dice' ? '🎲' : '🤒'} ${esc(a.name)}${Number.isFinite(a.days) ? ` <i>${esc(t('days', { n: a.days }))}</i>` : ''}<b class="rbd-x" title="${esc(t('remove'))}" role="button" tabindex="0">✕</b></span>`).join('')}</div>`
            : `<div class="rbd-quiet">${esc(t('none'))}</div>`;
    }
    // pockets
    if (settings.slots) {
        const cap = slotCap();
        let cells = '';
        for (let i = 0; i < cap; i++) {
            const sl = c.slots[i];
            cells += sl
                ? `<button type="button" class="rbd-slot full" data-id="${esc(sl.id)}" title="${esc(sl.name + (sl.desc ? ' — ' + sl.desc : ''))}"><span>${esc(sl.name)}</span></button>`
                : `<button type="button" class="rbd-slot" data-empty="1" title="${esc(t('give_me'))}"><span>＋</span></button>`;
        }
        h += `<div class="rbd-sect">${esc(t('pockets'))}</div><div class="rbd-slots">${cells}</div><div class="rbd-pop" hidden></div>`;
    }
    h += birthStrip(name) + kidsHtml(name);
    // the fixed traits, behind a fold
    const opt = (v, cur, lbl) => `<option value="${v}"${String(cur) === String(v) ? ' selected' : ''}>${esc(lbl)}</option>`;
    const ci2 = cycleInfo(name);
    h += `<details class="rbd-more"${moreOpen.has(keyOf(name)) ? ' open' : ''}><summary>⚙ ${esc(t('more'))}</summary>
        <label>${esc(t('sex'))} <select class="rbd-f" data-f="sex">${opt('f', tr.sex, t('sex_f'))}${opt('m', tr.sex, t('sex_m'))}${opt('x', tr.sex, t('sex_x'))}</select></label>
        ${tr.sex === 'f' ? `
        <label><input type="checkbox" class="rbd-f" data-f="cycle"${tr.cycle ? ' checked' : ''}> ${esc(t('has_cycle'))}</label>
        <label><input type="checkbox" class="rbd-f" data-f="fertile"${tr.fertile ? ' checked' : ''}> ${esc(t('fertile'))} <i>(${esc(t('fert_roll', { r: tr.rolls ? tr.rolls.fert : '—' }))})</i></label>
        <label>${esc(t('len'))} <input type="number" class="rbd-f" data-f="len" min="21" max="40" value="${tr.len}"></label>
        <label>${esc(t('period_len'))} <input type="number" class="rbd-f" data-f="period" min="2" max="9" value="${tr.period}"></label>
        <label>${esc(t('pain'))} <select class="rbd-f" data-f="pain">${[0, 1, 2, 3].map(p => opt(p, tr.pain, t('pain' + p))).join('')}</select></label>
        <label><input type="checkbox" class="rbd-f" data-f="pill"${tr.pill ? ' checked' : ''}> ${esc(t('pill'))}</label>
        ${c.preg ? `<button type="button" class="rbd-reroll rbd-pregend">${esc(t('preg_end'))}</button>` : ''}
        ${ci2 && !ci2.preg ? `<label>${esc(t('set_day'))} <input type="number" class="rbd-f" data-f="day" min="1" max="${ci2.len}" value="${ci2.cd}"></label>` : ''}` : ''}
        ${settings.needs ? needsEditHtml(name) : ''}
        <button type="button" class="rbd-reroll">🎲 ${esc(t('reroll'))}</button>
        ${c.log.length ? `<div class="rbd-log">${c.log.slice(-4).map(l => `<div>${esc(l.text)}</div>`).join('')}</div>` : ''}
    </details>`;
    return `<div class="rbd" data-who="${esc(name)}">${h}</div>`;
}

export function bindPane(pane, name, container) {
    const repaint = () => { saveChat(); updateInjection(); refresh(); };
    pane.querySelectorAll('.rbd-chip').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); pick[container.getAttribute('data-mesid')] = el.getAttribute('data-who'); paint(container, true); }));
    // GM mode: a click on a need's bar sets it there
    pane.querySelectorAll('.rbd-need.gm[data-k] .rbd-need-bar').forEach(el => el.addEventListener('click', e => {
        e.stopPropagation();
        const r = el.getBoundingClientRect();
        const pct = clamp(Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * 100), 0, 100);
        const k = el.closest('.rbd-need').getAttribute('data-k'); const c = charOf(name);
        if (!c || !k) return;
        if (k.startsWith('own:')) c.own[k.slice(4)] = pct; else if (k === 'sat' || k === 'eng' || k === 'hyg') c[k] = pct;
        repaint();
    }));
    const bindRm = (sel, attr, fn) => pane.querySelectorAll(sel).forEach(el => {
        const go = e => { e.stopPropagation(); fn(el); };
        el.addEventListener('click', go);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
    });
    bindRm('.rbd-fx .rbd-x', 'data-fx', el => {
        const c = charOf(name); const id = el.closest('.rbd-fx').getAttribute('data-fx');
        c.fx = (c.fx || []).filter(f => f.id !== id); repaint();
    });
    bindRm('.rbd-ail .rbd-x', 'data-id', el => {
        const c = charOf(name); const id = el.closest('.rbd-ail').getAttribute('data-id');
        c.ailments = c.ailments.filter(a => a.id !== id); repaint();
    });
    const pop = pane.querySelector('.rbd-pop');
    const showPop = (html, anchor) => { if (!pop) return; pop.innerHTML = html; pop.hidden = false; pop.style.setProperty('--x', `${anchor.offsetLeft}px`); };
    pane.querySelectorAll('.rbd-slot').forEach(el => el.addEventListener('click', e => {
        e.stopPropagation();
        if (pop && !pop.hidden && pop.dataset.for === (el.dataset.id || 'new')) { pop.hidden = true; return; }
        if (pop) pop.dataset.for = el.dataset.id || 'new';
        if (el.dataset.empty) {
            const v = inv();
            if (!v) return showPop(`<div class="rbd-pop-note">${esc(t('no_backpack'))}</div>`, el);
            const items = v.list() || [];
            if (!items.length) return showPop(`<div class="rbd-pop-note">${esc(t('backpack_empty'))}</div>`, el);
            showPop(`<div class="rbd-pop-h">${esc(t('give_me'))}</div>` + items.slice(0, 30).map(i => `<button type="button" class="rbd-pop-i" data-item="${esc(i.id)}">${esc(i.name)}</button>`).join(''), el);
            pop.querySelectorAll('.rbd-pop-i').forEach(b => b.addEventListener('click', ev => {
                ev.stopPropagation();
                // a full pocket is said before anything leaves the backpack, so nothing is lost
                if (charOf(name).slots.length >= slotCap()) { toastr.info(t('full', { name })); return; }
                const it = v.remove(b.getAttribute('data-item'));
                if (it) takeFromPlayer(name, it);
            }));
        } else {
            showPop(`<button type="button" class="rbd-pop-i" data-a="back">↩ ${esc(t('take_back'))}</button><button type="button" class="rbd-pop-i" data-a="drop">✕ ${esc(t('drop'))}</button>`, el);
            pop.querySelectorAll('.rbd-pop-i').forEach(b => b.addEventListener('click', ev => {
                ev.stopPropagation();
                if (b.dataset.a === 'back') giveToPlayer(name, el.dataset.id);
                else { const c = charOf(name); const sl0 = c.slots.find(sl => sl.id === el.dataset.id); if (sl0) markGone(c, sl0.name); c.slots = c.slots.filter(sl => sl.id !== el.dataset.id); repaint(); }
            }));
        }
    }));
    pane.querySelectorAll('.rbd-f').forEach(el => el.addEventListener('change', e => {
        e.stopPropagation();
        const tr = traitsOf(name), f = el.dataset.f;
        if (f === 'cycle' || f === 'fertile' || f === 'pill') tr[f] = el.checked;
        else if (f === 'sex') { const prevSex = tr.sex; tr.sex = el.value; tr.cycle = el.value === 'f' ? (prevSex !== 'f' ? true : tr.cycle !== false) : false; }
        else if (f === 'len') tr.len = clamp(parseInt(el.value, 10) || 28, 21, 40);
        else if (f === 'period') tr.period = clamp(parseInt(el.value, 10) || 5, 2, 9);
        else if (f === 'pain') tr.pain = clamp(parseInt(el.value, 10) || 0, 0, 3);
        else if (f === 'day') { const c = charOf(name), s = chatState(); c.cycleStart = s.day - (clamp(parseInt(el.value, 10) || 1, 1, 40) - 1); saveChat(); }
        saveSettings(); repaint();
    }));
    const more = pane.querySelector('.rbd-more');
    if (more) more.addEventListener('toggle', () => { if (more.open) moreOpen.add(keyOf(name)); else moreOpen.delete(keyOf(name)); });
    pane.querySelectorAll('.rbd-more, .rbd-more *').forEach(el => el.addEventListener('click', e => e.stopPropagation()));
    const pe = pane.querySelector('.rbd-pregend');
    if (pe) pe.addEventListener('click', e => { e.stopPropagation(); endPregnancy(charOf(name)); repaint(); });
    const rr = pane.querySelector('.rbd-reroll:not(.rbd-pregend)');
    if (rr) rr.addEventListener('click', e => { e.stopPropagation(); settings.traits[keyOf(name)] = rollTraits(name); saveSettings(); repaint(); });
    // the needs this character has
    pane.querySelectorAll('.rbd-nd').forEach(el => el.addEventListener('change', () => { needsOf(name)[el.dataset.nd] = el.checked; saveSettings(); repaint(); }));
    pane.querySelectorAll('.rbd-nd-own').forEach(row => {
        const id = row.dataset.own;
        row.querySelector('.rbd-nd-rate').addEventListener('change', e => { const o = needsOf(name).own.find(x => x.id === id); if (o) { o.rate = e.target.value; saveSettings(); } });
        row.querySelector('.rbd-nd-x').addEventListener('click', () => {
            const nd = needsOf(name); nd.own = nd.own.filter(x => x.id !== id);
            const c = charOf(name, false); if (c) delete c.own[id];
            saveSettings(); repaint();
        });
    });
    // presets: choose one to apply it; 💾 keeps the current set as your own; 🗑 deletes your own chosen one
    const psel = pane.querySelector('.rbd-nd-psel');
    if (psel) {
        const pdel = pane.querySelector('.rbd-nd-pdel');
        psel.addEventListener('click', e => e.stopPropagation());
        psel.addEventListener('change', () => {
            const v = String(psel.value || '');
            if (pdel) pdel.disabled = !v.startsWith('u:');
            presetChosen[keyOf(name)] = v;
            if (!v) return;
            const p0 = v.startsWith('b:') ? NEED_PRESETS.find(x => x.id === v.slice(2)) : (settings.needPresets || []).find(x => x.id === v.slice(2));
            if (!p0) return;
            applyNeedPreset(name, p0);
            toastr.success(t('np_applied', { name, preset: v.startsWith('b:') ? t('np_' + p0.id) : p0.name }));
            repaint();
        });
        pane.querySelector('.rbd-nd-psave').addEventListener('click', async e => {
            e.stopPropagation();
            const ctx = getContext();
            let nm = '';
            try {
                if (typeof ctx.callGenericPopup === 'function' && ctx.POPUP_TYPE) nm = await ctx.callGenericPopup(esc(t('np_save_q')), ctx.POPUP_TYPE.INPUT, '');
                else nm = window.prompt(t('np_save_q'), '');
            } catch (err) { nm = ''; }
            nm = String(nm || '').trim().slice(0, 40);
            if (!nm) return;
            const nd = needsOf(name);
            const list = settings.needPresets || (settings.needPresets = []);
            const same0 = list.find(x => keyOf(x.name) === keyOf(nm));
            const data = { name: nm, sat: !!nd.sat, eng: !!nd.eng, hyg: !!nd.hyg, own: nd.own.map(o => ({ name: o.name, icon: o.icon || '✦', rate: o.rate || 'mid' })) };
            let id0 = same0 ? same0.id : genId();
            if (same0) Object.assign(same0, data); else { if (list.length >= 30) list.shift(); list.push(Object.assign({ id: id0 }, data)); }
            settings.needPresets = cleanNeedPresets(list);
            presetChosen[keyOf(name)] = 'u:' + id0;
            saveSettings(); repaint();
            toastr.success(t('np_saved', { preset: nm }));
        });
        if (pdel) pdel.addEventListener('click', e => {
            e.stopPropagation();
            const v = String(psel.value || '');
            if (!v.startsWith('u:')) return;
            const p0 = (settings.needPresets || []).find(x => x.id === v.slice(2));
            settings.needPresets = (settings.needPresets || []).filter(x => x.id !== v.slice(2));
            delete presetChosen[keyOf(name)];
            saveSettings(); repaint();
            if (p0) toastr.info(t('np_deleted', { preset: p0.name }));
        });
    }
    const plus = pane.querySelector('.rbd-nd-plus');
    if (plus) {
        const add = () => {
            const nm = pane.querySelector('.rbd-nd-name').value.trim().slice(0, 24);
            if (!nm) { pane.querySelector('.rbd-nd-name').focus(); return; }
            const nd = needsOf(name);
            if (nd.own.some(x => keyOf(x.name) === keyOf(nm)) || nd.own.length >= 4) return;
            nd.own.push({ id: genId(), name: nm, icon: pane.querySelector('.rbd-nd-icon').value.trim().slice(0, 4) || '✦', rate: pane.querySelector('.rbd-nd-newrate').value });
            saveSettings(); repaint();
        };
        plus.addEventListener('click', add);
        pane.querySelector('.rbd-nd-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    }
    // the folded clipping opens again
    const strip = pane.querySelector('.rbd-strip');
    if (strip) strip.addEventListener('click', e => { e.stopPropagation(); showBirth(); });
    // the children
    pane.querySelectorAll('.rbd-kid').forEach(card => {
        const id = card.dataset.kid;
        const kid = () => (chatState().children || []).find(x => x.id === id);
        card.addEventListener('click', e => e.stopPropagation());
        const ren = card.querySelector('.rbd-kid-ren');
        ren.addEventListener('click', () => {
            const b = card.querySelector('.rbd-kid-name');
            const inp = document.createElement('input');
            inp.type = 'text'; inp.className = 'text_pole rbd-kid-name-in'; inp.maxLength = 40; inp.value = (kid() || {}).name || '';
            b.replaceWith(inp); inp.focus();
            let done = false;
            const commit = keep => { if (done) return; done = true; const k = kid(); if (k && keep) k.name = inp.value.trim().slice(0, 40); repaint(); };
            inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') commit(true); if (ev.key === 'Escape') commit(false); });
            inp.addEventListener('blur', () => commit(true));
        });
        const sel = card.querySelector('.rbd-kid-carep'), other = card.querySelector('.rbd-kid-care-other');
        sel.addEventListener('change', () => {
            if (sel.value === '__other') { other.hidden = false; other.focus(); return; }
            const k = kid(); if (k) { k.care = sel.value; repaint(); }
        });
        const saveOther = () => { const k = kid(); const v = other.value.trim().slice(0, 60); if (k && v) { k.care = v; repaint(); } };
        other.addEventListener('keydown', ev => { if (ev.key === 'Enter') saveOther(); });
        other.addEventListener('change', saveOther);
        card.querySelector('.rbd-kid-d').addEventListener('click', () => describeChild(id, false));
        card.querySelector('.rbd-kid-c').addEventListener('click', () => createCard(id));
        const del = card.querySelector('.rbd-kid-x');
        // two clicks, no browser dialog: the first asks, the second removes
        del.addEventListener('click', () => {
            if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = '✕ ' + t('kid_del_sure'); setTimeout(() => { if (del.isConnected) { del.dataset.sure = ''; del.textContent = '✕ ' + t('kid_del'); } }, 3000); return; }
            const s = chatState(); s.children = s.children.filter(x => x.id !== id); repaint();
        });
    });
}
// draw the pane of one block — only when it is on screen, like the relationship page
export function paneVisible(container) {
    const wrap = container.querySelector('.rpg-accordion-wrapper');
    const pane = container.querySelector('.rpg-pane-body');
    return !!(wrap && wrap.classList.contains('expanded') && pane && pane.classList.contains('active'));
}
export function paint(container, force) {
    const pane = container.querySelector('.rpg-pane-body');
    if (!pane) return;
    if (!force && !paneVisible(container)) { pane.setAttribute('data-stale', '1'); return; }
    const blockChar = container.getAttribute('data-char') || '';
    let name = blockChar;
    if (isWorldName(blockChar)) {
        const list = cast();
        name = pick[container.getAttribute('data-mesid')] && list.includes(pick[container.getAttribute('data-mesid')]) ? pick[container.getAttribute('data-mesid')] : list[0];
        if (!name) { pane.innerHTML = `<div class="rpg-bonds-note">${esc(t('nobody'))}</div>`; return; }
    }
    pane.removeAttribute('data-stale');
    pane.innerHTML = paneHtml(name, blockChar);
    enhanceNumberInputs(pane);
    bindPane(pane, name, container);
}
export function paintIfNeeded(container) {
    const pane = container.querySelector('.rpg-pane-body');
    if (!pane || !paneVisible(container)) return;
    if (pane.getAttribute('data-stale') === '1' || !pane.innerHTML.trim()) paint(container, true);
}
export function refresh() {
    clearTimeout(rt.refreshTimer);
    rt.refreshTimer = setTimeout(() => {
        document.querySelectorAll('.rpg-inline-container').forEach(c => {
            const pane = c.querySelector('.rpg-pane-body');
            if (pane) pane.setAttribute('data-stale', '1');
            if (paneVisible(c)) paint(c, true);
        });
    }, 80);
}

/* ---------------- settings pane: frames, an emoji each ---------------- */
export function settingsHtml() {
    const sub = (title, body) => `<div class="rpg-sub"><div class="rpg-subhead">${title}</div>${body}</div>`;
    const chk = (id, label) => `<label class="checkbox_label"><input type="checkbox" id="${id}"> <span>${esc(label)}</span></label>`;
    const num = (id, label, attrs) => `<div class="rpg-srow"><label for="${id}">${esc(label)}</label><input type="number" id="${id}" class="text_pole" ${attrs}></div>`;
    return `
        <div class="rpg-top">${chk('rbd-enabled', t('s_enable'))}
            <select id="rbd-lang" class="text_pole" title="${esc(t('s_lang'))}" aria-label="${esc(t('s_lang'))}">
                <option value="">${esc(t('s_lang_follow'))}</option>${langOptionsHtml(settings.language)}
            </select></div>
        <div class="rpg-hint">${esc(t('s_hint'))}</div>
        ${sub(`🍞 ${esc(t('s_needs_h'))}`, `${chk('rbd-needs', t('s_needs'))}<div class="rpg-in">${num('rbd-speed', t('s_speed'), 'min="25" max="300" step="5"')}${num('rbd-partevery', t('s_partEvery'), 'min="2" max="60"')}
            ${chk('rbd-gm', t('s_gm'))}${chk('rbd-offscreen', t('s_offscreen'))}
            <details class="rbd-amts"><summary>⚖️ ${esc(t('s_amts'))}</summary>
            ${num('rbd-a-sat', t('a_sat'), 'min="0" max="100"')}${num('rbd-a-eng', t('a_eng'), 'min="0" max="100"')}${num('rbd-a-engn', t('a_engn'), 'min="0" max="100"')}${num('rbd-a-hyg', t('a_hyg'), 'min="0" max="100"')}
            ${num('rbd-a-ate', t('a_ate'), 'min="0" max="100"')}${num('rbd-a-drank', t('a_drank'), 'min="0" max="100"')}${num('rbd-a-slept', t('a_slept'), 'min="0" max="100"')}
            ${num('rbd-a-dirty', t('a_dirty'), 'min="0" max="100"')}${num('rbd-a-wore', t('a_wore'), 'min="0" max="100"')}${num('rbd-a-drained', t('a_drained'), 'min="0" max="100"')}
            </details></div>`)}
        ${sub(`🌸 ${esc(t('s_cycle_h'))}`, `${chk('rbd-cycle', t('s_cycle'))}<div class="rpg-in">${chk('rbd-preg', t('s_preg'))}<div class="rpg-in">${chk('rbd-hide', t('s_hide'))}</div></div>`)}
        ${sub(`👶 ${esc(t('s_birth_h'))}`, `${chk('rbd-birth', t('s_birth'))}<div class="rpg-in">
            <div class="rpg-srow"><label for="rbd-pregspeed">${esc(t('s_pregspeed'))}</label><select id="rbd-pregspeed" class="text_pole"><option value="1">${esc(t('sp1'))}</option><option value="7">${esc(t('sp7'))}</option><option value="30">${esc(t('sp30'))}</option></select></div>
            ${chk('rbd-childdesc', t('s_childdesc'))}${chk('rbd-babynights', t('s_babynights'))}</div>`)}
        ${sub(`🤒 ${esc(t('s_ail_h'))}`, `${chk('rbd-ail', t('s_ail'))}<div class="rpg-in">${num('rbd-ailchance', t('s_ailChance'), 'min="0" max="50"')}</div>`)}
        ${sub(`🎒 ${esc(t('s_slots_h'))}`, `${chk('rbd-slots', t('s_slots'))}<div class="rpg-in">${num('rbd-slotcount', t('s_slotCount'), 'min="1" max="8"')}${chk('rbd-itemsself', t('s_items'))}</div>`)}
        ${sub(`🍺 ${esc(t('s_nights_h'))}`, `${chk('rbd-nights', t('s_nights'))}${chk('rbd-adren', t('s_adren'))}${chk('rbd-intimfx', t('s_intimfx'))}<div class="rpg-in">${num('rbd-fxmax', t('s_fxmax'), 'min="1" max="6"')}</div>`)}
        ${sub(`🎲 ${esc(t('s_dice_h'))}`, chk('rbd-dice', t('s_dice')))}
        ${sub(`🪄 ${esc(t('s_inj_h'))}`, `${chk('rbd-inject', t('s_inj'))}<div class="rpg-in">${num('rbd-depth', t('s_depth'), 'min="0" max="20"')}</div>`)}`;
}
export function mountSettings() {
    const $pane = $('#rpg-tab-pane-body');
    if (!$pane.length) return;
    $pane.html(settingsHtml());
    const after = () => { saveSettings(); updateInjection(); refresh(); if (window.RPGSB_SYNC_ALL) window.RPGSB_SYNC_ALL(); };
    const bindC = (id, k) => $('#' + id).prop('checked', !!settings[k]).on('change', function () { settings[k] = this.checked; after(); });
    const bindN = (id, k, lo, hi) => $('#' + id).val(settings[k]).on('change', function () { settings[k] = clamp(parseInt(this.value, 10) || defaultSettings[k], lo, hi); this.value = settings[k]; after(); });
    $('#rbd-lang').val(settings.language || '').on('change', function () { settings.language = hasLocale(this.value) ? this.value : ''; saveSettings(); mountSettings(); updateInjection(); refresh(); });
    bindC('rbd-enabled', 'enabled'); bindC('rbd-needs', 'needs'); bindC('rbd-cycle', 'cycle'); bindC('rbd-preg', 'pregnancy'); bindC('rbd-hide', 'hidePregnancy');
    bindC('rbd-ail', 'ailments'); bindC('rbd-slots', 'slots'); bindC('rbd-dice', 'dice'); bindC('rbd-inject', 'inject');
    bindC('rbd-itemsself', 'itemsSelf'); bindC('rbd-nights', 'nights'); bindC('rbd-adren', 'adrenaline'); bindC('rbd-intimfx', 'intimFx');
    bindC('rbd-birth', 'birth'); bindC('rbd-childdesc', 'childDesc'); bindC('rbd-babynights', 'babyNights');
    $('#rbd-pregspeed').val(String(pregSpeed())).on('change', function () {
        // what has passed stays counted at the old speed; RPG Vitals counts the player's own up to today too
        syncDays();
        try { window.dispatchEvent(new CustomEvent('rpg:preg-speed', { detail: { from: pregSpeed() } })); } catch (e) { /* nobody listens */ }
        settings.pregSpeed = [1, 7, 30].includes(+this.value) ? +this.value : 1; saveChat(); after();
    });
    bindC('rbd-gm', 'gm'); bindC('rbd-offscreen', 'offscreen'); bindN('rbd-fxmax', 'fxMax', 1, 6);
    [['sat', 'amtSat'], ['eng', 'amtEng'], ['engn', 'amtEngNight'], ['hyg', 'amtHyg'], ['ate', 'amtAte'], ['drank', 'amtDrank'], ['slept', 'amtSlept'], ['dirty', 'amtDirty'], ['wore', 'amtWore'], ['drained', 'amtDrained']]
        .forEach(([id, k]) => $('#rbd-a-' + id).val(amt(k)).on('change', function () { const v = parseInt(this.value, 10); settings[k] = Number.isFinite(v) ? clamp(v, 0, 100) : defaultSettings[k]; this.value = settings[k]; after(); }));
    bindN('rbd-speed', 'needsSpeed', 25, 300); bindN('rbd-partevery', 'partEvery', 2, 60); bindN('rbd-ailchance', 'ailmentChance', 0, 50);
    bindN('rbd-slotcount', 'slotCount', 1, 8); bindN('rbd-depth', 'injectDepth', 0, 20);
    enhanceNumberInputs($pane[0]);
}


// one character in and out of a file: the fixed traits, and this chat's state told relative to its day
export function exportChar(name) {
    const k = keyOf(name);
    const tr = settings.traits[k];
    const c = charOf(name, false);
    if (!tr && !c) return null;
    const s = chatState();
    const out = { traits: tr ? JSON.parse(JSON.stringify(tr)) : null };
    if (c && s) {
        const ci = cycleInfo(name);
        out.state = {
            sat: c.sat, eng: c.eng, hyg: c.hyg, own: Object.assign({}, c.own),
            ailments: JSON.parse(JSON.stringify(c.ailments)),
            slots: c.slots.map(sl => ({ name: sl.name, desc: sl.desc, from: sl.from, item: sl.item || null })),
            cycleDay: ci && !ci.preg ? ci.cd : null,
            pregDays: c.preg ? gestDays(c.preg, s) : null,
            pregFather: c.preg ? c.preg.father || null : null
        };
    }
    return out;
}
export function importChar(name, data) {
    if (!data || typeof data !== 'object') return false;
    const k = keyOf(name);
    if (data.traits && typeof data.traits === 'object') { settings.traits[k] = Object.assign({}, data.traits, { name }); saveSettings(); }
    const st = data.state;
    const s = chatState();
    if (st && s) {
        const c = charOf(name);
        ['sat', 'eng', 'hyg'].forEach(f => { if (Number.isFinite(+st[f])) c[f] = clamp(Math.round(+st[f]), 0, 100); });
        // a file from before: food and water averaged into the one satiety
        if (Number.isFinite(+st.hyd) && Number.isFinite(+st.sat)) c.sat = clamp(Math.round((+st.sat + +st.hyd) / 2), 0, 100);
        if (st.own && typeof st.own === 'object') Object.keys(st.own).forEach(id => { if (Number.isFinite(+st.own[id])) c.own[id] = clamp(Math.round(+st.own[id]), 0, 100); });
        if (Array.isArray(st.ailments)) c.ailments = st.ailments.filter(a => a && a.name).slice(0, 8).map(a => ({ id: genId(), name: String(a.name).slice(0, 40), days: Number.isFinite(+a.days) ? +a.days : 2, from: a.from === 'dice' ? 'dice' : 'story' }));
        if (Array.isArray(st.slots)) c.slots = st.slots.filter(x => x && x.name).slice(0, slotCap()).map(x => ({ id: genId(), name: String(x.name).slice(0, 60), desc: String(x.desc || '').slice(0, 200), from: x.from || 'own', item: x.item || null }));
        if (Number.isFinite(+st.cycleDay)) c.cycleStart = s.day - (clamp(+st.cycleDay, 1, 40) - 1);
        c.preg = st.pregDays !== null && st.pregDays !== undefined && Number.isFinite(+st.pregDays)
            ? { day: s.day - Math.max(0, +st.pregDays), gd: Math.max(0, +st.pregDays), gdDay: s.day, roll: null, chance: null, father: st.pregFather ? String(st.pregFather).slice(0, 60) : userName() }
            : null;
        saveChat();
    }
    updateInjection(); refresh();
    return true;
}
