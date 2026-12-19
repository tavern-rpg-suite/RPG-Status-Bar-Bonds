import { getContext } from '../../../../extensions.js';
import { setExtensionPrompt, extension_prompt_roles, characters } from '../../../../../script.js';
import { engines } from '../shared/engines.js';
import {
    PROMPT_KEY, BIRTH_KEY, STAGES,
    settings, bodyHooks, busyKids, lang, t, esc, clamp, d100, genId, keyOf, userName,
    on, chatState, saveSettings, saveChat, rollTraits, charOf, logIt,
    isWorldName, cast, presentNames, sceneNow, partWord,
} from './state.js';
import {
    cycleInfo, ageDays, endPregnancy, liveFx, stateBits, needBits,
} from './simulation.js';

export function updateInjection() {
    try {
        if (!on() || !getContext().chatId) { setExtensionPrompt(PROMPT_KEY, '', 1, 0, false); setExtensionPrompt(BIRTH_KEY, '', 1, 0, false); return; }
        const s = chatState(); if (!s) return;
        // the birth: "play now" is a directive for the next reply (asked for by hand, so it goes even with
        // the line below switched off); a skipped birth is one fact, told for three replies
        let bt = '';
        if (settings.birth && s.birth && s.birth.stage === 'playing') bt = laborDirective(s.birth);
        else if (s.fact && s.turn < s.fact.until) bt = `[${s.fact.text}]`;
        setExtensionPrompt(BIRTH_KEY, bt, 1, 0, false, extension_prompt_roles.SYSTEM);
        if (!settings.inject) { setExtensionPrompt(PROMPT_KEY, '', 1, 0, false); return; }
        const lines = [];
        presentNames().forEach(name => {
            if (isWorldName(name)) return;
            const c = charOf(name, false); if (!c) return;
            const bits = needBits(c).map(k => k.startsWith('own:') ? t('own_low', { n: k.slice(4) }) : t(k));
            const ci = cycleInfo(name);
            if (ci) {
                if (ci.preg) {
                    if (ci.known) bits.push(t('inj_preg', { w: ci.weeks, knows: '' }) + (ci.weeks >= 5 ? ' — ' + t('inj_trim' + ci.trim) : ''));
                    else if (ci.late >= 1) bits.push(t('inj_late', { n: ci.late }) + (ci.weeks >= 5 ? '; ' + t('inj_trim1') : ''));
                    if (s.birth && s.birth.key === keyOf(name) && s.birth.stage === 'later') bits.push(t('inj_term'));
                }
                else if (ci.phase === 'period') bits.push(t('inj_period', { pain: t('pain' + (ci.pain || 0)) }));
                else if (ci.phase === 'pms') bits.push(t('inj_pms'));
                else if (ci.phase === 'ovulation') bits.push(t('inj_ovu'));
            }
            c.ailments.forEach(a => bits.push(String(a.name).toLowerCase()));
            stateBits(c).forEach(b => bits.push(t('inj_' + b)));
            liveFx(c).forEach(f => { const nm = f.name.toLowerCase() + (f.count > 1 ? ' ×' + f.count : ''); bits.push(f.desc ? `${nm} — ${f.desc}` : nm); });
            if (settings.slots && c.slots.length) bits.push(t('inj_carry', { list: c.slots.map(x => x.name).join(', ') }));
            if (bits.length) lines.push(`${name}: ${bits.join('; ')}.`);
        });
        childLines().forEach(l => lines.push(l));
        const text = lines.length ? `[${t('inj_head')}]\n${lines.join('\n')}` : '';
        setExtensionPrompt(PROMPT_KEY, text, 1, clamp(parseInt(settings.injectDepth, 10) || 0, 0, 20), false, extension_prompt_roles.SYSTEM);
    } catch (e) { console.warn('[Character] injection', e); }
}

/* ---------------- birth and children ----------------
   At term a newspaper clipping drops in (the style of the twist clipping): play the birth now
   (a directive for the next reply, after which the child is there), later (it waits, reminded
   in three replies), or skip (born off-screen, one fact told to the main model for a few
   replies). The child is a record of this chat: sex by a die, each trait by a die from the
   mother, the father or its own, an age counted in story days at the pregnancy's speed. */

export function ageStage(d) { const n = Number.isFinite(d) ? d : 0; return STAGES.find(x => n < x[0])[1]; }
export function ageText(d) {
    const n = Math.max(0, Math.floor(Number.isFinite(d) ? d : 0));
    if (n < 61) return t('age_d', { n });
    if (n < 730) return t('age_m', { n: Math.floor(n / 30.4) });
    return t('age_y', { n: Math.floor(n / 365.25) });
}
export function isParent(ch, name) { const k = keyOf(name); return !!k && (keyOf(ch.mother) === k || keyOf(ch.father) === k); }
export function kidsOf(name) { const s = chatState(); return s ? s.children.filter(ch => isParent(ch, name)) : []; }
// a newborn that nobody else looks after: its parents do not sleep
export function babyNights(name) {
    if (!on() || !settings.birth || !settings.babyNights) return false;
    return kidsOf(name).some(ch => !ch.care && ageStage(ageDays(ch, chatState())) === 'new');
}
export function sexWord(sex, form) { return t((sex === 'm' ? 'boy' : 'girl') + (form || '')); }

// her term came: the clipping, once (afterwards it waits in her tab)
export function checkTerm() {
    if (!on() || !settings.birth) return;
    const s = chatState(); if (!s) return;
    if (s.birth) {
        if (s.birth.stage === 'later' && s.turn >= s.birth.remind) { s.birth.remind = s.turn + 3; showBirth(); }
        return;
    }
    for (const c of Object.values(s.chars)) {
        if (!c.preg) continue;
        const ci = cycleInfo(c.name);
        if (ci && ci.preg && ci.term) { startLabor({ key: keyOf(c.name), mother: c.name, father: c.preg.father || userName(), player: false, weeks: ci.weeks }); return; }
    }
}
export function startLabor(o) {
    const s = chatState(); if (!s) return false;
    s.birth = {
        key: o.key, mother: String(o.mother || ''), father: String(o.father || ''), player: !!o.player,
        weeks: Number.isFinite(+o.weeks) ? +o.weeks : 40,
        sex: d100() <= 51 ? 'm' : 'f',          // a few more boys than girls, as everywhere
        stage: 'due', at: s.turn, remind: 0, name: '', care: ''
    };
    saveChat(); updateInjection(); bodyHooks.refresh();
    showBirth();
    return true;
}
export function chooseBirth(how, name, care) {
    const s = chatState(); const b = s && s.birth; if (!b) return;
    b.name = String(name || '').trim().slice(0, 40);
    b.care = String(care || '').trim().slice(0, 60);
    if (how === 'now') { b.stage = 'playing'; b.at = s.turn; toastr.info(t('np_playing')); }
    else if (how === 'later') { b.stage = 'later'; b.remind = s.turn + 3; }
    else { deliver({ played: false }); return; }
    saveChat(); updateInjection(); bodyHooks.refresh();
}
// the child is here
export function deliver(o) {
    const s = chatState(); const b = s && s.birth; if (!b) return null;
    const mt = b.player ? null : npcTraits(b.mother);
    const ft = keyOf(b.father) === keyOf(userName()) ? null : npcTraits(b.father);
    const inh = inherit(mt, ft);
    const ch = {
        id: genId(), name: b.name, sex: b.sex, born: s.day, ageD: 0, ageDay: s.day,
        mother: b.mother, father: b.father, motherPlayer: !!b.player, fatherPlayer: !b.player && keyOf(b.father) === keyOf(userName()),
        care: b.care, traits: inh.traits, from: inh.from, rolls: inh.rolls, desc: '', card: ''
    };
    s.children.push(ch);
    s.birth = null;
    if (!b.player) {
        const c = charOf(b.mother, false);
        if (c && c.preg) endPregnancy(c);
        if (c) logIt(c, t('born_log', { name: ch.name || t('no_name') }));
    } else {
        // RPG Vitals ends the player's own pregnancy on this
        try { window.dispatchEvent(new CustomEvent('rpg:birth', { detail: { player: true, chatId: getContext().chatId, child: { name: ch.name, sex: ch.sex } } })); } catch (e) { /* no Vitals */ }
    }
    if (!o || !o.played) s.fact = { text: t('fact_skip', { who: b.mother, sex: sexWord(ch.sex, '_acc'), named: ch.name ? t('named', { name: ch.name }) : '' }), until: s.turn + 3 };
    toastr.success(t('born_toast', { name: ch.name || t('no_name'), sex: sexWord(ch.sex) }));
    saveChat(); updateInjection(); bodyHooks.refresh();
    if (settings.childDesc) describeChild(ch.id, true);
    return ch;
}
export function npcTraits(name) {
    if (!name) return null;
    try { const n = engines.tbe.npcFor(name); return n && n.traits ? n.traits : null; } catch (e) { return null; }
}
// each trait: a die — 1–45 the mother's, 46–90 the father's, 91–100 its own; a parent with no page gives way to the other
export function inherit(mt, ft) {
    let keys = [];
    try { keys = engines.tbe.traitKeys(); } catch (e) { keys = []; }
    const traits = {}, from = {}, rolls = {};
    keys.forEach(k => {
        const r = d100(); rolls[k] = r;
        let src = r <= 45 ? 'm' : r <= 90 ? 'f' : 'n';
        if (src === 'm' && !mt) src = ft ? 'f' : 'n';
        else if (src === 'f' && !ft) src = mt ? 'm' : 'n';
        const base = src === 'm' ? +mt[k] : src === 'f' ? +ft[k] : 15 + Math.floor(Math.random() * 71);
        traits[k] = clamp(Math.round((Number.isFinite(base) ? base : 50) + (src === 'n' ? 0 : Math.random() * 20 - 10)), 0, 100);
        from[k] = src;
    });
    return { traits, from, rolls };
}
// the traits worth saying (far from the middle), each with where it came from
export function kidTraits(ch, limit = 4) {
    const keys = Object.keys(ch.traits || {});
    return keys.map(k => ({ k, v: ch.traits[k], dist: Math.abs(ch.traits[k] - 50) }))
        .filter(x => x.dist >= 15).sort((a, b) => b.dist - a.dist).slice(0, limit)
        .map(x => {
            let w = '';
            try { w = (engines.tbe.traitWords(Object.fromEntries(keys.map(y => [y, y === x.k ? x.v : 50])), ch.sex === 'm' ? 'm' : 'f', 1) || [])[0] || ''; } catch (e) { w = ''; }
            return { k: x.k, word: w || x.k, from: (ch.from || {})[x.k] || 'n', roll: (ch.rolls || {})[x.k] };
        });
}
export function cardText(name) {
    try {
        if (keyOf(name) === keyOf(userName())) return String((getContext().powerUserSettings || {}).persona_description || '').slice(0, 700);
        const ch = characters.find(c => c && c.name === name);
        return ch ? String(ch.description || '').slice(0, 700) : '';
    } catch (e) { return ''; }
}
// the newborn's note — the one model call here; shown to her before it was added

export async function describeChild(id, quiet) {
    const s = chatState(); const ch = s && s.children.find(x => x.id === id); if (!ch || busyKids.has(id)) return;
    let hasKey = false;
    try { hasKey = engines.sb.hasKey(); } catch (e) { hasKey = false; }
    if (!hasKey) { if (!quiet) toastr.warning(t('kid_no_key')); return; }
    const chatId = getContext().chatId;
    busyKids.add(id); bodyHooks.refresh();
    try {
        const sys = 'You write short notes about characters for a roleplay. Plain prose only: no lists, no headings, no quotation marks around the whole text.';
        const user = `A child has just been born in the story. Write a note of 3-4 lines about this child: what the baby looks like now and whose features show (from the parents' descriptions below), and the temperament the child will likely grow into (from the traits given). Do not invent events, names or places that are not given here.

Child: ${ch.name || 'not named yet'}, a ${ch.sex === 'm' ? 'boy' : 'girl'}.
Temperament (rolled from the parents): ${kidTraits(ch, 5).map(x => x.word).join(', ') || 'nothing marked yet'}.
Mother: ${ch.mother}. ${cardText(ch.mother)}
Father: ${ch.father || 'unknown'}. ${ch.father ? cardText(ch.father) : ''}

${lang() === 'ru' ? 'Write in Russian.' : 'Write in English.'}`;
        const text = await engines.sb.aiText(sys, user, 400);
        if (getContext().chatId !== chatId) return;           // the chat changed meanwhile: not this one's child
        if (text) { ch.desc = text; saveChat(); }
    } catch (e) {
        toastr.warning(t('kid_desc_fail', { e: String(e && e.message || e) }));
    } finally { busyKids.delete(id); bodyHooks.refresh(); }
}
// a Tavern card for the child (only when asked): the note, the parents, the age
export async function createCard(id) {
    const s = chatState(); const ch = s && s.children.find(x => x.id === id); if (!ch) return;
    if (!ch.name) { toastr.info(t('kid_card_need_name')); return; }
    try {
        const ctx = getContext();
        const fd = new FormData();
        fd.append('ch_name', ch.name);
        fd.append('description', [ch.desc, t('card_parents', { m: ch.mother, f: ch.father || '—' }), t('card_age', { a: `${t('age_' + ageStage(ageDays(ch, chatState())))}, ${ageText(ageDays(ch, chatState()))}` })].filter(Boolean).join('\n\n'));
        fd.append('personality', kidTraits(ch, 5).map(x => x.word).join(', '));
        fd.append('first_mes', '');
        fd.append('creator_notes', t('card_note'));
        const h = Object.assign({}, ctx.getRequestHeaders()); delete h['Content-Type'];
        const resp = await fetch('/api/characters/create', { method: 'POST', headers: h, body: fd });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        ch.card = (await resp.text()).trim();
        // the body it was born with, kept for the new card
        settings.traits[keyOf(ch.name)] = Object.assign(rollTraits(ch.name), { sex: ch.sex, cycle: ch.sex === 'f' });
        saveSettings(); saveChat();
        try { if (typeof ctx.getCharacters === 'function') await ctx.getCharacters(); } catch (e) { /* the list refreshes on its own later */ }
        toastr.success(t('kid_card_ok', { name: ch.name }));
    } catch (e) { console.warn('[Character] card', e); toastr.error(t('kid_card_fail')); }
    bodyHooks.refresh();
}
// who looks after the baby: '' is the parents themselves
export function careOptions(cur, parents) {
    const seen = new Set(parents.map(keyOf));
    const names = cast().filter(n => !seen.has(keyOf(n)) && keyOf(n) !== keyOf(userName()));
    if (cur && !names.some(n => keyOf(n) === keyOf(cur))) names.unshift(cur);
    return `<option value="">${esc(t('care_parents'))}</option>${names.map(n => `<option value="${esc(n)}"${keyOf(n) === keyOf(cur) ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="__other">${esc(t('care_other'))}</option>`;
}
export function laborDirective(b) {
    const named = b.name ? t('named', { name: b.name }) : '';
    return `[${t(b.player ? 'labor_p' : 'labor', { who: b.mother, sex: sexWord(b.sex, '_acc'), sexn: sexWord(b.sex), named })}]`;
}
export function childLines() {
    const s = chatState(); if (!s || !settings.birth) return [];
    const here = new Set(presentNames().map(keyOf)); here.add(keyOf(userName()));
    return s.children.filter(ch => ageDays(ch, s) < 365 && (here.has(keyOf(ch.mother)) || here.has(keyOf(ch.father)))).map(ch => {
        const parents = [ch.mother, ch.father].filter(Boolean).join(' & ');
        const care = ch.care ? t('care_inj', { who: ch.care }) : t('care_inj_parents');
        return `${t('inj_kid', { name: ch.name || t('no_name'), age: ageText(ageDays(ch, chatState())), parents })}; ${care}.`;
    });
}

/* the clipping itself */

export function birthHtml(b) {
    const s = chatState(), sc = sceneNow();
    const when = sc && (sc.date || sc.time) ? [sc.date, sc.time || sc.timeLabel].filter(Boolean).join(' · ') : `${t('day_n', { n: s.day })}${s.part ? ' · ' + partWord(s.part) : ''}`;
    const where = sc && (sc.location || sc.place) ? String(sc.location || sc.place) : `№ ${s.day}`;
    const parents = [b.mother, b.father];
    return `<div class="rbd-np-wrap">
        <div class="rbd-np-shadow" aria-hidden="true"></div>
        <div class="rbd-np-drop">
            <div class="rbd-np-tape" aria-hidden="true"></div>
            <article class="rbd-np rbd-paper rbd-torn">
                <button type="button" class="rbd-np-x" aria-label="${esc(t('np_close'))}" title="${esc(t('np_close'))}">✕</button>
                <header class="rbd-np-head">
                    <div class="rbd-np-mast"><span></span><span class="rbd-np-title">${esc(t('np_paper'))}</span><span></span></div>
                    <div class="rbd-np-line"><span>${esc(t('np_extra'))}</span><span>${esc(when)}</span><span>${esc(where)}</span></div>
                </header>
                <h2 class="rbd-np-h" id="rbd-np-h">${esc(t('np_head', { who: b.mother }))}</h2>
                <p class="rbd-np-lede">${esc(b.father ? t('np_lede', { w: b.weeks, f: b.father }) : t('np_lede_nf', { w: b.weeks }))}</p>
                <div class="rbd-np-form">
                    <label class="rbd-np-f"><span>${esc(t('np_name'))} · ${b.sex === 'm' ? '👦' : '👧'} ${esc(sexWord(b.sex))}</span>
                        <input type="text" class="rbd-np-name" maxlength="40" placeholder="${esc(t('np_name_ph'))}" value="${esc(b.name)}"></label>
                    <label class="rbd-np-f"><span>${esc(t('np_care'))}</span>
                        <select class="rbd-np-care">${careOptions(b.care, parents)}</select>
                        <input type="text" class="rbd-np-care-other" maxlength="60" placeholder="${esc(t('care_ph'))}" hidden></label>
                </div>
                <div class="rbd-np-div"><span></span><span>${esc(t('np_how'))}</span><span></span></div>
                <div class="rbd-np-opts">
                    <button type="button" class="rbd-np-opt" data-how="now"><span class="rbd-np-n">1.</span><span><b>${esc(t('np_now'))}</b><i>${esc(t('np_now_d'))}</i></span></button>
                    <button type="button" class="rbd-np-opt" data-how="later"><span class="rbd-np-n">2.</span><span><b>${esc(t('np_later'))}</b><i>${esc(t('np_later_d'))}</i></span></button>
                    <button type="button" class="rbd-np-opt" data-how="skip"><span class="rbd-np-n">3.</span><span><b>${esc(t('np_skip'))}</b><i>${esc(t('np_skip_d'))}</i></span></button>
                </div>
                <p class="rbd-np-foot">${esc(t('np_foot'))}</p>
                <div class="rbd-np-stamp" aria-hidden="true">${esc(t('np_stamp'))}</div>
            </article>
        </div>
    </div>`;
}
export function closeBirth() { document.querySelectorAll('.rbd-birth-ov').forEach(el => el.remove()); }
export function showBirth() {
    const s = chatState(); const b = s && s.birth;
    if (!on() || !settings.birth || !b || b.stage === 'playing' || document.querySelector('.rbd-birth-ov')) return;
    const chatId = getContext().chatId;
    const ov = document.createElement('div');
    ov.className = 'rbd-birth-ov';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'rbd-np-h');
    ov.innerHTML = birthHtml(b);
    document.body.appendChild(ov);
    const name = ov.querySelector('.rbd-np-name'), care = ov.querySelector('.rbd-np-care'), other = ov.querySelector('.rbd-np-care-other');
    care.addEventListener('change', () => { other.hidden = care.value !== '__other'; if (!other.hidden) other.focus(); });
    const careVal = () => care.value === '__other' ? other.value : care.value;
    const pickIt = how => {
        const left = getContext().chatId !== chatId;   // the chat changed under it: it is not this chat's birth
        closeBirth();
        if (!left) chooseBirth(how, name.value, careVal());
    };
    ov.querySelectorAll('.rbd-np-opt').forEach(btn => btn.addEventListener('click', () => pickIt(btn.dataset.how)));
    ov.querySelector('.rbd-np-x').addEventListener('click', () => pickIt('later'));
    ov.addEventListener('click', e => { if (e.target === ov) pickIt('later'); });
    ov.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); pickIt('later'); }
        if (e.key === 'Tab') {                     // the focus stays inside the clipping
            const f = [...ov.querySelectorAll('button, input:not([hidden]), select')];
            const i = f.indexOf(document.activeElement);
            if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
            else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
    });
    setTimeout(() => { try { name.focus({ preventScroll: true }); } catch (e) { /* gone */ } }, 60);
}
// a new chat: the old clipping goes; this chat's unanswered one comes back
export function onChat() {
    closeBirth();
    updateInjection(); bodyHooks.refresh();
    if (!on()) return;
    const s = chatState();
    if (s && s.birth && s.birth.stage === 'due') setTimeout(showBirth, 400);
}
