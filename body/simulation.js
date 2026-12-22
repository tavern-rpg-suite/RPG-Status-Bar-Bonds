import { getContext, extension_settings } from '../../../../extensions.js';
import { engines } from '../shared/engines.js';
import {
    CONDOM_RE, GONE_TURNS, OWN_RATE, PARTS,
    settings, rt, bodyHooks, lang, t, clamp, d100, genId, keyOf, userName,
    on, chatState, saveChat, traitsOf, charOf, needsOf, amt, ownVal, logIt, pregSpeed,
    same, alike, mergeAilments, isWorldName, cast, presentNames, sceneNow,
} from './state.js';

/* ---------------- the cycle ---------------- */
export function cycleInfo(name) {
    const tr = traitsOf(name), c = charOf(name), s = chatState();
    if (!tr || !c || !s || !settings.cycle || !tr.cycle) return null;
    const len = clamp(tr.len || 28, 21, 40), per = clamp(tr.period || 5, 2, 9);
    if (c.preg) {
        // the cycle stops; the period she expected simply does not come
        const expect = c.cycleStart + len * Math.max(1, Math.ceil((c.preg.day - c.cycleStart + 1) / len));
        return Object.assign(pregInfo(c.preg, s, expect), { len, per });
    }
    const cd = ((((s.day - c.cycleStart) % len) + len) % len) + 1;
    const ovu = len - 14;
    let phase = 'follicular';
    if (cd <= per) phase = 'period';
    else if (cd >= ovu - 1 && cd <= ovu + 1) phase = 'ovulation';
    else if (cd >= len - 3) phase = 'pms';
    else if (cd > ovu + 1) phase = 'luteal';
    const fertile = cd >= ovu - 5 && cd <= ovu + 1;
    return { preg: false, cd, len, per, phase, fertile, ovu, pain: phase === 'period' ? (tr.pain || 0) : 0 };
}
/* ---------------- the pregnancy, in weeks ----------------
   The days of a pregnancy are counted on the pregnancy itself (gd: days since the night),
   one story day adding pregSpeed of them — so changing the speed changes what is still
   to come, never what has already passed. Weeks are told as a doctor tells them: from
   the last period, two weeks before the night. Term is about forty weeks, rolled once. */

export function gestDays(p, s) {
    const today = s ? s.day : p.day;
    if (!Number.isFinite(p.gd)) { p.gd = Math.max(0, today - p.day); p.gdDay = today; }   // a pregnancy from before: its days so far
    if (!Number.isFinite(p.gdDay)) p.gdDay = today;
    if (today !== p.gdDay) { p.gd = Math.max(0, p.gd + (today - p.gdDay) * pregSpeed()); p.gdDay = today; }
    return p.gd;
}
// a child's days, the same way
export function ageDays(ch, s) {
    const today = s ? s.day : ch.born;
    if (!Number.isFinite(ch.ageD)) { ch.ageD = 0; ch.ageDay = Number.isFinite(ch.born) ? ch.born : today; }
    if (!Number.isFinite(ch.ageDay)) ch.ageDay = today;
    if (today !== ch.ageDay) { ch.ageD = Math.max(0, ch.ageD + (today - ch.ageDay) * pregSpeed()); ch.ageDay = today; }
    return ch.ageD;
}
// everything counted up to today at the old speed — before the speed changes
export function syncDays() {
    const s = chatState(); if (!s) return;
    Object.values(s.chars).forEach(c => { if (c.preg) gestDays(c.preg, s); });
    s.children.forEach(ch => ageDays(ch, s));
}
export function dueGd(p) {
    if (!Number.isFinite(p.due)) p.due = 266 + Math.round((d100() - 50) / 5);      // 256–276 days: 38½–41½ weeks
    return p.due;
}
export function trimester(w) { return w <= 13 ? 1 : w <= 27 ? 2 : 3; }
export function pregInfo(p, s, expect) {
    const gd = gestDays(p, s), due = dueGd(p), sp = pregSpeed();
    // late: how far past the period she expected — on the pregnancy's own days
    const late = Math.max(0, Math.floor(gd - (expect - p.day)));
    const weeks = Math.max(1, Math.floor(gd / 7) + 2);
    const known = !settings.hidePregnancy || late >= 14 || weeks >= 14;
    return { preg: true, late, weeks, known, trim: trimester(weeks), gd, due, term: gd >= due, dueIn: Math.max(0, Math.ceil((due - gd) / sp)) };
}
// the chance of a child from one night, by the day of her cycle
export function conceptionChance(ci) {
    if (!ci || ci.preg) return 0;
    if (ci.phase === 'period') return 0.5;
    if (ci.cd === ci.ovu - 1 || ci.cd === ci.ovu) return 30;
    if (ci.fertile) return 15;
    return 1;
}
export function onIntimacy(detail) {
    try {
        if (!on() || !detail || detail.level !== 'sex') return;
        const s = chatState(); if (!s) return;
        if (detail.chatId && detail.chatId !== getContext().chatId) return;
        const who = String(detail.with || '').trim();
        // the partner named by the scene, else the one who wrote the reply
        const msg = Number.isInteger(detail.messageId) ? getContext().chat[detail.messageId] : null;
        const name = who && knownName(who) || (msg && !msg.is_user ? msg.name : '');
        if (!name) return;
        const c = charOf(name);
        if (!c) return;
        // Vitals and Bonds may both report the same night: one scene is one roll
        if (s.turn - c.lastIntim <= 2) return;
        c.lastIntim = s.turn;
        const tr = traitsOf(name);
        // the player is a woman too (RPG Vitals says so): no child from this night
        let playerF = false;
        try { playerF = (extension_settings.rpg_vitals || {}).playerSex === 'f'; } catch (e) { playerF = false; }
        if (playerF || !settings.pregnancy || !settings.cycle || !tr || !tr.cycle || !tr.fertile || c.preg) { saveChat(); return; }
        const ci = cycleInfo(name);
        const prot = protectionFor(detail, name, tr);
        const chance = Math.round(conceptionChance(ci) * prot.mul * 100) / 100;
        const roll = d100();
        if (prot.what.length) logIt(c, t('protected_by', { what: prot.what.join(', ') }));
        logIt(c, t('concept_roll', { who: userName(), r: roll, c: chance }));
        if (roll <= chance) c.preg = { day: s.day, roll, chance, gd: 0, gdDay: s.day, father: userName() };
        saveChat();
        bodyHooks.refresh();
    } catch (e) { console.warn('[Character] intimacy', e); }
}

/* Contraception on a night: the scene said they used it, she takes the pill, or there is a condom
   in her pocket or in the player's backpack — used up, once. The event is shared with RPG Vitals,
   so the condom taken here is marked on it and the player's side does not take a second one. */

export function useCondom(detail, name) {
    if (detail.condomUsed) return true;
    const c = charOf(name, false);
    if (c) {
        const i = c.slots.findIndex(x => CONDOM_RE.test(x.name));
        if (i >= 0) { markGone(c, c.slots[i].name); c.slots.splice(i, 1); detail.condomUsed = true; toastr.info(t('condom_used', { who: name, from: t('from_pocket', { name }) })); return true; }
    }
    const v = inv();
    const hit = v ? (v.list() || []).find(x => CONDOM_RE.test(x.name)) : null;
    if (hit) { v.remove(hit.id); detail.condomUsed = true; toastr.info(t('condom_used', { who: name, from: t('from_bag') })); return true; }
    return false;
}
export function protectionFor(detail, name, tr) {
    let mul = 1; const what = [];
    if (detail.protected) { mul *= 0.1; what.push(t('what_story')); }
    else if (useCondom(detail, name)) { mul *= 0.1; what.push(t('what_condom')); }
    if (tr && tr.pill) { mul *= 0.02; what.push(t('what_pill')); }
    return { mul, what };
}
// a name as the scene wrote it, matched to someone this chat knows ("Lisa" for "Lisa Rowe")
export function knownName(raw) {
    const k = keyOf(raw);
    const s = chatState();
    const names = new Set(Object.values(s ? s.chars : {}).map(c => c.name));
    try { Object.values((engines.tbe.state() || {}).npcs || {}).forEach(n => names.add(n.name)); } catch (e) { /* no Bonds */ }
    cast().forEach(n => names.add(n));
    const list = [...names];
    return list.find(n => keyOf(n) === k)
        || list.find(n => keyOf(n).split(/\s+/)[0] === k.split(/\s+/)[0] && k.length >= 3)
        || null;
}

// over (a birth, a loss, an abortion — the story says which): her cycle starts again from today
export function endPregnancy(c) {
    const s = chatState();
    c.preg = null;
    // a birth still waiting for her goes with it (ended by hand, or a loss)
    if (s && s.birth && s.birth.key === keyOf(c.name)) { s.birth = null; bodyHooks.closeBirth(); }
    if (s) c.cycleStart = s.day;
    logIt(c, t('preg_end'));
}

/* ---------------- the clock ---------------- */

export function partOf(timeText) {
    const x = String(timeText || '').toLowerCase();
    const re = /(\d{1,2})[:.](\d{2})(?:\s*([ap])\.?\s*m\.?)?/gi;
    let m, lastHour = null;
    while ((m = re.exec(x)) !== null) {
        let h = parseInt(m[1], 10);
        const min = parseInt(m[2], 10);
        if (h > 24 || min > 59) continue;
        const ap = m[3] && m[3].toLowerCase();
        if (ap === 'p' && h < 12) h += 12;
        if (ap === 'a' && h === 12) h = 0;
        lastHour = h % 24;
    }
    if (lastHour !== null) return lastHour >= 5 && lastHour < 12 ? 'morning' : lastHour >= 12 && lastHour < 17 ? 'day' : lastHour >= 17 && lastHour < 22 ? 'evening' : 'night';
    if (/утр|morning|dawn|рассвет|sunrise/.test(x)) return 'morning';
    if (/вечер|evening|dusk|закат|sunset/.test(x)) return 'evening';
    if (/ноч|night|midnight|полноч/.test(x)) return 'night';
    if (/дн[её]м|день|полдень|afternoon|noon|midday|day/.test(x)) return 'day';
    return '';
}
// one part of the day passes for everyone this chat knows
export function passPart(toPart) {
    const s = chatState(); if (!s) return;
    const next = toPart || PARTS[(Math.max(0, PARTS.indexOf(s.part)) + 1) % 4];
    const sp = clamp(+settings.needsSpeed || 100, 25, 300) / 100;
    Object.values(s.chars).forEach(c => {
        if (!settings.needs) return;
        const nd = needsOf(c.name);
        if (!Number.isFinite(c.hyg)) charOf(c.name);   // an old record: brought up to date first
        if (nd.sat) c.sat = clamp(Math.round(c.sat - amt('amtSat') * sp), 0, 100);
        if (nd.eng) c.eng = clamp(Math.round(c.eng - (s.part === 'night' ? amt('amtEngNight') : amt('amtEng')) * sp), 0, 100);   // a night without sleep costs the most
        if (nd.hyg) c.hyg = clamp(Math.round(c.hyg - amt('amtHyg') * sp), 0, 100);
        nd.own.forEach(o => { c.own[o.id] = clamp(Math.round(ownVal(c, o) - (OWN_RATE[o.rate] || 12) * sp), 0, 100); });
        /* Off screen (not in the scene, nobody writing for them): they live their own lives —
           eat, sleep at night, wash, see to their own needs — without a word about it in the chat. */
        if (settings.offscreen && offScreen(c.name)) {
            if (nd.sat) c.sat = Math.max(c.sat, 70);
            if (nd.eng && (s.part === 'night' || next === 'morning')) c.eng = Math.max(c.eng, 85);
            if (nd.hyg) c.hyg = Math.max(c.hyg, 75);
            nd.own.forEach(o => { c.own[o.id] = Math.max(ownVal(c, o), 70); });
        }
    });
    if (next === 'morning') newDay();
    s.part = next;
}
// not in the scene: nobody wrote for them in the last ten replies, and RPG Map (if it is on) does not have them with you
export function offScreen(name) {
    try {
        if (presentNames().some(n => keyOf(n) === keyOf(name))) return false;
        const m = window.RPG && window.RPG.map;
        if (m && m.available && typeof m.whereIs === 'function' && (!m.isEnabled || m.isEnabled())) { const w = m.whereIs(name); if (w && w.kind === 'you') return false; }
        return true;
    } catch (e) { return false; }
}
export function newDay() {
    const s = chatState(); if (!s) return;
    s.day += 1;
    syncDays();   // the pregnancies and the children count their own days: a story day is pregSpeed of them
    Object.values(s.chars).forEach(c => {
        // the night that just ended: slept through it or not; drank the evening before or not
        if (settings.nights) {
            // only someone the story kept awake: they spoke during the night and nobody saw them sleep
            c.sleepless = !!c.nightActive && c.sleptSince === false;
            if (Number.isFinite(c.drunkDay) && c.drunkDay === s.day - 1) c.hangoverDay = s.day;
        }
        c.sleptSince = false;
        c.nightActive = false;
        c.ailments = c.ailments.filter(a => { if (!Number.isFinite(a.days)) return true; a.days -= 1; return a.days > 0; });
        if (settings.ailments && d100() <= clamp(+settings.ailmentChance || 0, 0, 50)) {
            const list = t('ail_list');
            const free = list.filter(n => !c.ailments.some(a => alike(a.name, n)));
            if (free.length) { const nm = free[Math.floor(Math.random() * free.length)]; c.ailments.push({ id: genId(), name: nm, days: 1 + Math.floor(Math.random() * 3), from: 'dice' }); logIt(c, '🎲 ' + nm); }
        }
    });
}
// the Scene Card moved its clock: the parts of the day between then and now pass
export function onScene() {
    try {
        if (!on()) return;
        const s = chatState(); if (!s) return;
        const sc = window.RPG && window.RPG.scene && window.RPG.scene.available && window.RPG.scene.get ? window.RPG.scene.get() : null;
        if (!sc) return;
        const part = partOf(sc.time || sc.timeLabel || '');
        const dk = String(sc.date || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        if (!part) return;
        s.clock = 'scene';
        if (!s.part) { s.part = part; s.dateKey = dk; saveChat(); return; }   // the first look at the clock sets it, nothing passes
        const from = PARTS.indexOf(s.part), to = PARTS.indexOf(part);
        let steps = 0;
        if (dk && s.dateKey && dk !== s.dateKey) steps = (4 - from) + to;          // the next day (or later: counted as one)
        else if (to > from) steps = to - from;
        else if (to < from && !dk) steps = (4 - from) + to;                         // no date: the clock came round
        steps = clamp(steps, 0, 8);
        for (let i = 0; i < steps; i++) passPart(i === steps - 1 ? part : null);
        if (dk) s.dateKey = dk;
        if (steps) { bodyHooks.checkTerm(); saveChat(); bodyHooks.updateInjection(); bodyHooks.refresh(); }
    } catch (e) { console.warn('[Character] clock', e); }
}
// every bot reply: the turn counter; with no Scene Card clock, the replies are the clock
export function onReply(speaker) {
    if (!on()) return;
    const s = chatState(); if (!s) return;
    s.turn += 1;
    // "play now" was chosen before this reply: the birth was in it
    if (s.birth && s.birth.stage === 'playing' && s.turn > s.birth.at) bodyHooks.deliver({ played: true });
    // awake in the night: who wrote a reply then
    if (speaker && s.part === 'night') { const c = charOf(speaker, false); if (c) c.nightActive = true; }
    const sceneOn = !!(window.RPG && window.RPG.scene && window.RPG.scene.available && window.RPG.scene.isEnabled && window.RPG.scene.isEnabled());
    if (!sceneOn || s.clock !== 'scene') {
        s.partTick += 1;
        if (s.partTick >= clamp(+settings.partEvery || 8, 2, 60)) { s.partTick = 0; if (!s.part) s.part = 'day'; passPart(); }
    }
    bodyHooks.checkTerm();
    saveChat();
    bodyHooks.updateInjection();
    bodyHooks.refresh();
}

/* ---------------- what the Status Bar's update read in the story ---------------- */
export function fromStatus(charName, body, messageId) {
    try {
        if (!on() || !body || typeof body !== 'object') return;
        const s = chatState(); if (!s) return;
        rt.journal = rt.turnJ && rt.turnJ.id === messageId ? rt.turnJ.list : null;
        const k = keyOf(charName);
        // a recalculation of an older message must not hand the same umbrella over twice
        if (Number.isInteger(messageId) && Number.isInteger(s.lastRead[k]) && messageId <= s.lastRead[k]) return;
        if (Number.isInteger(messageId)) s.lastRead[k] = messageId;
        const c = charOf(charName);
        if (!c) return;
        const yes = v => v === true || v === 'true';
        if (settings.needs) {
            const nd = needsOf(charName);
            // one satiety: a meal fills it much, a drink a little
            // the story took something out of them (mud, a long run): before what it gave back, so a bath after the mud still counts
            if (nd.hyg && yes(body.got_dirty)) c.hyg = Math.min(c.hyg, amt('amtDirty'));
            if (nd.eng && yes(body.wore_out)) c.eng = clamp(c.eng - amt('amtWore'), 0, 100);
            if (yes(body.ate)) c.sat = clamp(c.sat + amt('amtAte'), 0, 100);
            if (yes(body.drank)) c.sat = clamp(c.sat + amt('amtDrank'), 0, 100);
            if (yes(body.slept)) c.eng = Math.max(c.eng, amt('amtSlept'));
            if (nd.hyg && yes(body.washed)) c.hyg = 100;
            // something in the scene took one of their own needs away at once: −40, before what refilled it
            (Array.isArray(body.drained) ? body.drained : []).slice(0, 6).forEach(n => {
                const o = nd.own.find(x => keyOf(x.name) === keyOf(n) || same(x.name, n));
                if (o) c.own[o.id] = clamp(ownVal(c, o) - amt('amtDrained'), 0, 100);
            });
            (Array.isArray(body.refilled) ? body.refilled : []).slice(0, 6).forEach(n => {
                const o = nd.own.find(x => keyOf(x.name) === keyOf(n) || same(x.name, n));
                if (o) c.own[o.id] = 100;
            });
        }
        if (yes(body.slept)) { c.sleptSince = true; c.sleepless = false; }
        // the story ended it: while the birth is waiting (her term came), that is the birth
        if (c.preg && yes(body.pregnancy_ended)) {
            if (s.birth && s.birth.key === k) bodyHooks.deliver({ played: true });
            else endPregnancy(c);
        }
        if (settings.nights && yes(body.drank_alcohol)) c.drunkDay = s.day;   // the morning after is tomorrow
        if (settings.adrenaline && yes(body.fought)) c.adrenTurn = s.turn;
        if (settings.ailments) {
            (Array.isArray(body.new_ailments) ? body.new_ailments : []).slice(0, 3).forEach(a => {
                const nm = String((a && (a.name || a)) || '').trim().slice(0, 40);
                if (!nm) return;
                const days = clamp(parseInt(a && a.days, 10) || 2, 1, 14);
                // already there, in other words ("a bruised rib" / "bruised ribs"): one ailment, its days renewed
                const was = c.ailments.find(x => alike(x.name, nm));
                // the same ailment again (in other words too) is not a new one, and its days are not renewed:
                // they only run down with the days and healing
                if (was) return;
                c.ailments.push({ id: genId(), name: nm, days, from: 'story' });
            });
            (Array.isArray(body.healed) ? body.healed : []).forEach(n => { const kk = keyOf(n); if (!kk) return; c.ailments = c.ailments.filter(a => keyOf(a.name) !== kk && !keyOf(a.name).includes(kk) && !alike(a.name, n)); });
        }
        if (settings.intimFx && Array.isArray(body.intimacy_effects) && body.intimacy_effects.length) takeFx(c, body.intimacy_effects);
        if (settings.slots) {
            // a thing you took back (or that she used up) is not handed to her again by an older line of the story
            (Array.isArray(body.got_from_player) ? body.got_from_player : []).slice(0, 3).forEach(n => { if (!wasGone(c, n)) takeFromPlayer(charName, n, true); });
            (Array.isArray(body.gave_to_player) ? body.gave_to_player : []).slice(0, 3).forEach(n => giveToPlayer(charName, n, true));
            if (settings.itemsSelf) {
                // picked up for themselves (not from the player): into a free pocket
                (Array.isArray(body.picked_up) ? body.picked_up : []).slice(0, 3).forEach(n => {
                    const nm = String(n || '').trim().slice(0, 60);
                    if (!nm || c.slots.length >= slotCap() || c.slots.some(x => same(x.name, nm)) || wasGone(c, nm)) return;
                    c.slots.push({ id: genId(), name: nm, desc: '', from: 'own', item: null });
                    logIt(c, '+ ' + nm);
                });
                // used up, eaten, given to someone else: out of the pocket
                (Array.isArray(body.used_up) ? body.used_up : []).slice(0, 3).forEach(n => {
                    const i = pocketIndex(c, n);
                    if (i >= 0) { const gone = c.slots.splice(i, 1)[0]; markGone(c, gone.name); logIt(c, '− ' + gone.name); }
                });
            }
        }
        saveChat(); bodyHooks.updateInjection(); bodyHooks.refresh();
    } catch (e) { console.warn('[Character] status read', e); }
    finally { rt.journal = null; }
}
// the extra the Status Bar asks for, in its own request — shown to her before it was added
export function statusAsk(charName) {
    if (!on()) return '';
    const u = userName();
    // the extra questions, each only when its switch is on
    const c0 = charOf(charName, false);
    let more = '';
    if (settings.slots && settings.itemsSelf) more += `\n- picked_up: things ${charName} took for themselves from the scene (not from ${u}) and kept — not things taken and used up at once, and nothing ${charName} already has in their pockets. used_up: things from ${charName}'s own pockets that ${charName} used up, ate, drank, broke, left somewhere, put away or gave to someone other than ${u} — including what ${u} has just handed over, if ${charName} ate or used it there. ${charName}'s pockets now: ${c0 && c0.slots.length ? c0.slots.map(x => x.name).join(', ') : 'empty'}.`;
    // the needs this character has: washing, and needs of their own
    const nd0 = settings.needs ? needsOf(charName) : null;
    const askWash = !!(nd0 && nd0.hyg), askOwn = nd0 && nd0.own.length ? nd0.own.map(o => o.name) : [];
    if (askWash) more += `\n- washed: true only if ${charName} personally bathed, showered or washed up there.`;
    if (askWash) more += `\n- got_dirty: true only if ${charName} clearly got dirty there (mud, blood, a fall into a puddle, soaked through, hard sweaty work).`;
    const askTired = !!(nd0 && nd0.eng);
    if (askTired) more += `\n- wore_out: true only if ${charName} clearly wore themselves out there (a long run, hard labour, a fight, a sleepless effort).`;
    if (askOwn.length) more += `\n- refilled: which of ${charName}'s own needs (${askOwn.join(', ')}) ${charName} clearly satisfied there, by name. Empty if none.`;
    if (askOwn.length) more += `\n- drained: which of ${charName}'s own needs (${askOwn.join(', ')}) something in the scene clearly used up or took away at once, by name. Empty if none.`;
    if (settings.nights) more += `\n- drank_alcohol: true only if ${charName} actually got drunk or drank a lot of alcohol there.`;
    if (settings.adrenaline) more += `\n- fought: true only if ${charName} was in a real fight there (blows, weapons, a struggle), not an argument.`;
    if (settings.intimFx) {
        const curFx = liveFx(c0).map(f => f.name);
        more += `\n- intimacy_effects: only if ${charName} personally had intimate contact there (a real kiss, a long embrace, a night together): 1–2 effects it left on ${charName}, each {"name": "", "kind": "buff" or "debuff", "turns": 3-12, "desc": ""} — a buff for what it gave (afterglow, calm, warmth, a good mood) and/or a debuff for what it left (a visible mark, soreness, a sleepless night). "desc": one short sentence on how it feels or shows. Tasteful, never explicit. Do not repeat one ${charName} already has: ${curFx.length ? curFx.join(', ') : 'none'}. Empty otherwise.`;
    }
    const preg = c0 && c0.preg;
    if (preg) more += `\n- pregnancy_ended: true only if the story clearly ends ${charName}'s pregnancy there (a birth, a miscarriage, an abortion).`;
    return `
6. Also report what happened to ${charName}'s body and belongings in the NEW part of the story only (after the line "=== NEW ==="), in a "body" object:
"body": {"ate": false, "drank": false, "slept": false, "new_ailments": [{"name": "", "days": 1}], "healed": [], "got_from_player": [], "gave_to_player": []${settings.slots && settings.itemsSelf ? ', "picked_up": [], "used_up": []' : ''}${settings.nights ? ', "drank_alcohol": false' : ''}${settings.adrenaline ? ', "fought": false' : ''}${c0 && c0.preg ? ', "pregnancy_ended": false' : ''}${askWash ? ', "washed": false, "got_dirty": false' : ''}${askTired ? ', "wore_out": false' : ''}${askOwn.length ? ', "refilled": [], "drained": []' : ''}${settings.intimFx ? ', "intimacy_effects": []' : ''}}
- ate / drank / slept: true only if ${charName} personally ate something, drank, or slept through a night there — never for what someone else in the scene did (${u}, another character, an animal).
- new_ailments: a small illness or injury ${charName} clearly got (a cold, a sprained ankle, a toothache) and how many days it lasts (1-7). healed: names of ailments that clearly passed.${settings.ailments ? ` ${charName}'s ailments now: ${c0 && c0.ailments.length ? c0.ailments.map(a => a.name).join(', ') : 'none'}. Only a NEW illness or injury that happened in the new part counts: never one of these again, in any words, and never one that is only mentioned or felt again (wincing from an old injury is not a new one).` : ''}
- got_from_player: things ${u} actually handed to ${charName}, or ${charName} took from ${u}, by name. gave_to_player: things ${charName} actually handed to ${u}.${more}
Leave everything false or empty when nothing like that happened. ${lang() === 'ru' ? 'Write the names in Russian.' : 'Write the names in English.'}`;
}

/* ---------------- pockets, and the player's backpack (Tavern RPG Engine) ---------------- */
export function inv() { const v = window.RPG && window.RPG.inventory; return v && v.available && (!v.isEnabled || v.isEnabled()) ? v : null; }

export function markGone(c, name) {
    const s = chatState(); if (!s || !c || !name) return;
    c.gone = (Array.isArray(c.gone) ? c.gone : []).filter(g => g && s.turn - g.turn < GONE_TURNS);
    c.gone.push({ name: String(name).slice(0, 60), turn: s.turn });
    if (c.gone.length > 12) c.gone = c.gone.slice(-12);
}
export function wasGone(c, name) {
    const s = chatState(); if (!s || !c || !Array.isArray(c.gone)) return false;
    return c.gone.some(g => g && s.turn - g.turn < GONE_TURNS && alike(g.name, name));
}
// which pocket the story means: the name as written first, then in other words
export function pocketIndex(c, n) {
    const i = c.slots.findIndex(x => same(x.name, n));
    return i >= 0 ? i : c.slots.findIndex(x => alike(x.name, n));
}
// ailments that are one and the same: kept once, with the longer of their days

export function slotCap() { return clamp(parseInt(settings.slotCount, 10) || 5, 1, 8); }
// a thing from the player's backpack (by name, or the item itself) into the character's pocket
/* Swipes: while a reply is being counted, what moves between a pocket and the player's backpack is written
   down, so that a rewind to before the reply can put the backpack back as well (the pockets are in the
   chat's state and come back with it). */
export function journalStart(id, list) { rt.turnJ = { id, list: Array.isArray(list) ? list : [] }; return rt.turnJ.list; }
export function journalUndo(list) {
    const v = inv(); if (!v || !Array.isArray(list)) return;
    const was = rt.journal; rt.journal = null;
    try {
        for (let i = list.length - 1; i >= 0; i--) {
            const j = list[i]; if (!j) continue;
            if (j.op === 'took' && j.item) v.add(j.item);
            else if (j.op === 'gave') { const hit = (v.list() || []).find(x => String(x.id) === String(j.id)) || (v.list() || []).find(x => j.item && same(x.name, j.item.name)); if (hit) v.remove(hit.id); }
        }
    } finally { rt.journal = was; }
}
export function journalRedo(list) {
    const v = inv(); const out = [];
    if (!v || !Array.isArray(list)) return out;
    const was = rt.journal; rt.journal = null;
    try {
        for (const j of list) {
            if (!j || !j.item) continue;
            if (j.op === 'took') { const hit = (v.list() || []).find(x => same(x.name, j.item.name)); if (hit) { const it = v.remove(hit.id); if (it) out.push({ op: 'took', item: JSON.parse(JSON.stringify(it)) }); } }
            else if (j.op === 'gave') { const it = v.add(j.item); if (it) out.push({ op: 'gave', id: it.id, item: JSON.parse(JSON.stringify(it)) }); }
        }
    } finally { rt.journal = was; }
    return out;
}
export function snapState() { const st = chatState(); return st ? JSON.parse(JSON.stringify(st)) : null; }
export function restoreState(snap) {
    const md = getContext().chatMetadata; if (!md) return;
    if (snap && typeof snap === 'object') md.rpg_body = JSON.parse(JSON.stringify(snap));
    chatState(); saveChat(); bodyHooks.updateInjection(); bodyHooks.refresh();
}
export function takeFromPlayer(charName, nameOrItem, quiet = false) {
    const c = charOf(charName); if (!c) return false;
    if (c.slots.length >= slotCap()) { if (!quiet) toastr.info(t('full', { name: charName })); return false; }
    const v = inv();
    let item = null;
    if (nameOrItem && typeof nameOrItem === 'object') item = nameOrItem;
    else if (v) {
        const hit = (v.list() || []).find(i => same(i.name, nameOrItem));
        if (hit) { item = v.remove(hit.id); if (item && rt.journal) rt.journal.push({ op: 'took', item: JSON.parse(JSON.stringify(item)) }); }
    }
    const nm = String(item ? item.name : nameOrItem || '').trim().slice(0, 60);
    if (!nm) return false;
    c.slots.push({ id: genId(), name: nm, desc: item && item.desc ? String(item.desc).slice(0, 200) : '', from: 'player', item: item || null });
    // no toast: the pocket shows it, and the tab's log keeps the line (fewer notifications, as asked)
    logIt(c, '← ' + nm);
    saveChat();
    if (!quiet) { bodyHooks.updateInjection(); bodyHooks.refresh(); }
    return true;
}
// from the character's pocket (or, when the story says so, out of nowhere) into the player's backpack
export function giveToPlayer(charName, nameOrId, quiet = false) {
    const c = charOf(charName); if (!c) return false;
    let i = c.slots.findIndex(sl => sl.id === nameOrId);
    if (i < 0) i = pocketIndex(c, nameOrId);
    // the story telling again of a hand-over that already happened: nothing is made out of nowhere twice
    if (i < 0 && quiet && wasGone(c, nameOrId)) return false;
    const slot = i >= 0 ? c.slots.splice(i, 1)[0] : null;
    if (slot) markGone(c, slot.name);
    const nm = slot ? slot.name : String(nameOrId || '').trim().slice(0, 60);
    if (!nm) return false;
    const v = inv();
    if (v) { const added = v.add(slot && slot.item ? slot.item : { name: nm, desc: slot ? slot.desc : '', type: 'misc' }); if (added && rt.journal) rt.journal.push({ op: 'gave', id: added.id, item: JSON.parse(JSON.stringify(added)) }); }
    logIt(c, '→ ' + nm);
    saveChat();
    if (!quiet) { bodyHooks.updateInjection(); bodyHooks.refresh(); }
    return true;
}

/* ---------------- what an intimate scene left on the character: a buff or a debuff for a few replies ----------------
   Read in the Status Bar's own request (no call of its own), the way RPG Vitals reads it for the player. */
export function liveFx(c) {
    const s = chatState();
    if (!settings.intimFx || !c || !s || !Array.isArray(c.fx)) return [];
    mergeFx(c);
    return c.fx.filter(f => f && f.name && Number.isFinite(f.until) && s.turn < f.until);
}
/* One feeling is one line. The model sometimes calls the same feeling a buff once and a debuff the next time;
   it used to stand twice ("Afterglow ×2" and "Afterglow"). Now the same name (in other words too) is one effect:
   the stacks add up, the longer time stays, and the newest reading (buff or debuff, its words) is the one kept. */
export function mergeFx(c) {
    if (!c || !Array.isArray(c.fx) || c.fx.length < 2) return;
    const out = [];
    for (const f of c.fx) {
        if (!f || !f.name) continue;
        const was = out.find(o => alike(o.name, f.name));
        if (!was) { out.push(f); continue; }
        was.count = (was.count || 1) + (f.count || 1);
        was.until = Math.max(was.until || 0, f.until || 0);
        was.kind = f.kind === 'debuff' ? 'debuff' : 'buff';      // the later one is the newer reading
        if (f.desc) was.desc = f.desc;
    }
    if (out.length !== c.fx.length) c.fx = out;
}
export function takeFx(c, list) {
    const s = chatState(); if (!s || !c) return;
    if (!Array.isArray(c.fx)) c.fx = [];
    c.fx = c.fx.filter(f => f && Number.isFinite(f.until) && s.turn < f.until);   // the faded ones go
    mergeFx(c);                                                                    // and doubles saved before become one
    (Array.isArray(list) ? list : []).slice(0, 2).forEach(e => {
        if (!e || typeof e !== 'object') return;
        const name = String(e.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        if (name.length < 2 || !/\p{L}/u.test(name)) return;
        const kind = String(e.kind || '').toLowerCase() === 'debuff' ? 'debuff' : 'buff';
        const turns = clamp(parseInt(e.turns, 10) || 6, 3, 12);
        const desc = String(e.desc || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        // the same again (in other words too): it stacks as in RPG Vitals — ×N, the longer of the two, the newest feeling
        // (whether the model calls it a buff or a debuff this time: one feeling, one line — the newest reading kept)
        const was = c.fx.find(f => alike(f.name, name));
        if (was) { was.count = (was.count || 1) + 1; was.until = Math.max(was.until, s.turn + turns); was.kind = kind; if (desc) was.desc = desc; logIt(c, '♥ ' + was.name + ' ×' + was.count); return; }
        c.fx.push({ id: genId(), name, kind, desc, until: s.turn + turns, src: 'intimacy' });
        logIt(c, '♥ ' + name);
    });
    const cap = clamp(parseInt(settings.fxMax, 10) || 3, 1, 6);
    if (c.fx.length > cap) c.fx = c.fx.slice(-cap);
}

/* ---------------- today's states: a hangover, a bad night, the adrenaline of a fight ---------------- */
export function stateBits(c) {
    const s = chatState(); const out = [];
    if (!c || !s) return out;
    if (settings.nights) {
        if (c.hangoverDay === s.day && (s.part === 'morning' || s.part === 'day' || !s.part)) out.push('hangover');
        if (c.sleepless) out.push('sleepless');
    }
    if (settings.adrenaline && Number.isFinite(c.adrenTurn)) {
        const d = s.turn - c.adrenTurn;
        if (d >= 0 && d <= 2) out.push('rush');
        else if (d >= 3 && d <= 5) out.push('crash');
    }
    if (bodyHooks.babyNights(c.name)) out.push('baby');
    return out;
}

/* ---------------- what the body does to the relationship dice ---------------- */
export function needBits(c) {
    const out = [];
    if (!settings.needs || !c) return out;
    const nd = needsOf(c.name);
    if (nd.sat) { if (c.sat < 10) out.push('very_hungry'); else if (c.sat < 25) out.push('hungry'); }
    if (nd.eng) { if (c.eng < 15) out.push('exhausted'); else if (c.eng < 30) out.push('tired'); }
    if (nd.hyg && c.hyg < 20) out.push('dirty');
    nd.own.forEach(o => { if (ownVal(c, o) < 20) out.push('own:' + o.name); });
    return out;
}
export function dcMod(name) {
    if (!on() || !settings.dice) return 0;
    const c = charOf(name, false); if (!c) return 0;
    let m = 0;
    const ci = cycleInfo(name);
    if (ci && !ci.preg) {
        if (ci.phase === 'period') m += [0, 1, 2, 2][ci.pain || 0];
        else if (ci.phase === 'pms') m += 1;
        else if (ci.phase === 'ovulation') m -= 1;
    }
    // the first months (nausea) and the last (heavy) make it harder; the middle ones do not
    if (ci && ci.preg && ci.weeks >= 5 && ci.trim !== 2) m += 1;
    m += Math.min(2, c.ailments.length);
    m += Math.min(2, needBits(c).length);
    stateBits(c).forEach(b => { m += b === 'rush' ? -1 : 1; });   // a rush makes them bolder; the rest make it harder
    // after a night together: a buff eases the checks, a debuff makes them harder — a stack of two or more counts twice
    liveFx(c).forEach(f => { const n = Math.min(2, f.count || 1); m += f.kind === 'debuff' ? n : -n; });
    return clamp(m, -1, 4);
}

/* ---------------- the line for the main model ---------------- */
// who is in the scene: whoever wrote the last ten replies
