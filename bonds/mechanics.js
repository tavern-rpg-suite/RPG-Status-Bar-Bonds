import { I18N } from '../locales/i18n.js';
import { engines } from '../shared/engines.js';
import {
    TRAITS, DISPS, ACTS, STAGE_ORDER, GATES, STAGE_SOCIAL, STAGE_PHYS,
    SOCIAL_W, SOCIAL_DIV, PHYS_W, EFFECTS, RES_SCALE, CONFLICT_STYLE,
    INIT_STAGE_CURVE, INIT_TRAIT_CURVE,
} from './constants.js';
import {
    settings, rt, tbeHooks, t, clamp, num, d20, userName, dispCap, gform, lang,
} from './state.js';

// ============================================================
// THE MATH
// Everything below runs locally. The DC is assembled and frozen before the die is
// thrown, the throw is a single d20, and the result is written to state before the
// main model is told anything. There is no path by which the model can re-roll,
// soften, or negotiate an outcome, because by the time it reads the verdict the
// outcome is already history.
// ============================================================

export function difficultyMul() { return clamp(num(settings.difficulty, 100), 25, 300) / 100; }
// Only growth is scaled. Damage keeps its full weight at every pace, so making a
// story move faster never makes it safer — a fast romance can still be wrecked as
// thoroughly as a slow one.
export function paceMul() { return clamp(num(settings.pace, 100), 25, 400) / 100; }

// Repeating the same approach turn after turn should get harder, not stay flat.
export function repeatPenalty(npc, act) {
    if (npc.lastAct !== act) return 0;
    const gap = rt.state.turn - npc.lastActTurn;
    if (gap > 4) return 0;
    return clamp(6 - gap, 0, 4);
}

// Each act reads a weighted blend of the dispositions that actually govern it,
// so one combined term controls the whole swing instead of five stacked ones.
// Every modifier is centred: a median character at neutral standing rolls against
// the act's base DC, and each factor pushes from there in a bounded way.

export function blend(disp, weights) {
    let sum = 0;
    for (const k of Object.keys(weights)) sum += disp[k] * weights[k];
    return sum;
}

export function computeDC(npc, act, ctx) {
    const A = ACTS[act];
    if (!A) return null;
    const tr = npc.traits, d = npc.disp, p = npc.pulse;
    const privacy = clamp(num(ctx.privacy, 40), 0, 100);
    const alcohol = clamp(num(ctx.alcohol, 0), 0, 100);
    const intensity = clamp(num(ctx.intensity, 2), 1, 3);
    let dc = A.base;

    if (A.kind === 'social') {
        const W = blend(d, SOCIAL_W[act] || SOCIAL_W.flirt);
        dc -= (W - 40) / (SOCIAL_DIV[act] || 7);
        dc += (tr.shyness - 50) / 16;
        dc -= (p.mood - 50) / 16;

        if (act === 'boundary') {
            // Pushing past a refusal stays hard whoever she is and however long you
            // have known her. Standing buys almost nothing here, by design.
            dc -= (STAGE_SOCIAL[npc.stage] || 0) * 0.5;
            dc += (tr.propriety - 50) / 12;
            dc += (100 - d.comfort) / 14;
            dc += (tr.dominance - 50) / 16;
        } else {
            dc -= STAGE_SOCIAL[npc.stage] || 0;
            if (act === 'flirt') {
                dc += (tr.propriety - 50) / 30;
                dc -= (p.excitement - 40) / 30;
                dc -= alcohol / 30;
            } else if (act === 'persuade') {
                dc += (tr.dominance - 50) / 14;   // a woman used to giving orders does not take direction
                dc -= (tr.curiosity - 50) / 26;
            } else if (act === 'apologize') {
                dc += (tr.dominance - 50) / 12;
                dc -= (tr.patience - 50) / 12;
                if (npc.conflict) dc += clamp(num(npc.conflict.severity, 1), 0, 4);
            } else if (act === 'confess') {
                dc += (tr.shyness - 50) / 22;
                if (d.attraction < 50) dc += 5;   // she is not there yet, and saying it aloud will show
            } else if (act === 'propose') {
                dc += (tr.shyness - 50) / 24;
                // Proposing to someone who is not yet a partner is a different question
                // entirely, and she will hear it as one.
                if (npc.stage !== 'girlfriend' && npc.stage !== 'partner') dc += 6;
            } else if (act === 'reassure') {
                dc += (50 - tr.stability) / 22;
            }
        }
    } else {
        const W = blend(d, PHYS_W);
        dc -= (W - 40) / 7;
        dc -= (p.arousal - 15) / 9;
        dc -= (p.mood - 50) / 20;
        dc -= (privacy - 40) / 28;
        dc -= alcohol / 34;
        dc += (tr.propriety - 50) / 20;
        dc += (tr.shyness - 50) / 24;
        dc -= (tr.impulse - 50) / 20;
        dc -= STAGE_PHYS[npc.stage] || 0;
        // No forced ladder: any act is available at any time. Skipping steps is
        // steeper, which is a price rather than a lock.
        const jump = (A.tier || 1) - (npc.maxTier + 1);
        if (jump > 0) dc += jump * 2;
    }

    if (npc.conflict) dc += (act === 'apologize' || act === 'reassure') ? 0 : (A.kind === 'intimacy' ? 6 : 4);
    dc += repeatPenalty(npc, act);
    dc -= npc.grace * 2.5;                       // grace: repeated refusal must not become a dead end
    dc += (intensity - 2) * 1.5;               // a bolder attempt asks for more
    dc *= difficultyMul();

    return clamp(Math.round(dc), 3, 28);
}

export function classifyResult(roll, dc) {
    if (roll === 20) return 'crit_success';
    if (roll === 1) return 'crit_fail';
    if (roll >= dc) return (roll - dc >= 6) ? 'strong_success' : 'success';
    return (dc - roll >= 6) ? 'hard_fail' : 'fail';
}
export function isWin(res) { return res === 'success' || res === 'strong_success' || res === 'crit_success'; }

// Disposition deltas. Positive movement is small and slow; damage is faster,
// which is what makes trust worth protecting.

export function applyDelta(npc, delta, scale) {
    const caps = dispCap(npc.traits);
    for (const k of Object.keys(delta || {})) {
        const v = delta[k] * (scale == null ? 1 : scale);
        if (DISPS.includes(k)) {
            // The ceiling only blocks growth. Damage always lands, whoever she is.
            if (v > 0) {
                // If a value is already at or past the ceiling — set by hand in GM mode,
                // or carried over from a save — adding to it must do nothing rather than
                // yank it down to the cap. Growth is blocked, not reversed.
                if (npc.disp[k] < caps[k]) {
                    npc.disp[k] = clamp(Math.min(npc.disp[k] + v * paceMul(), caps[k]), 0, 100);
                }
            } else {
                npc.disp[k] = clamp(npc.disp[k] + v, 0, 100);
            }
        } else if (npc.pulse[k] != null) {
            npc.pulse[k] = clamp(npc.pulse[k] + v, 0, 100);
        }
    }
}


export function resolveCheck(npc, act, ctx) {
    let dc = computeDC(npc, act, ctx);
    if (dc == null) return null;
    // her body today (the Character tab): cramps, a cold, hunger make it harder; a good day easier
    let bodyMod = 0;
    try { bodyMod = engines.body.dcMod(npc.name) || 0; } catch (e) { bodyMod = 0; }
    if (bodyMod) dc = clamp(dc + bodyMod, 3, 28);
    const trustBefore = npc.disp.trust;
    const roll = d20();                       // DC was frozen a line ago; this is the only randomness
    const res = classifyResult(roll, dc);
    const won = isWin(res);
    const eff = EFFECTS[act] || {};
    applyDelta(npc, won ? eff.win : eff.lose, RES_SCALE[res] || 1);

    const A = ACTS[act];
    // Landing something romantic in front of another partner who wants the same thing
    // is not free. Only characters actually in the scene react — an absent partner
    // cannot resent what she never saw.
    if (won && (A.kind === 'intimacy' || act === 'flirt' || act === 'confess' || act === 'propose')) {
        for (const other of tbeHooks.promptNpcs()) {
            if (other.key === npc.key || other.disp.attraction < 35) continue;
            const sting = 2 + other.disp.attraction / 25 + other.traits.dominance / 40;
            other.views[npc.key] = clamp(num(other.views[npc.key], 0) - sting, -100, 100);
            applyDelta(other, { mood: -Math.round(sting) });
        }
    }

    if (won) {
        // Doing anything unusually well earns a little respect, whatever it was.
        // Without this, respect only moves on two act types and stays near zero
        // through an entire romance, quietly walling off the later stages.
        if (res === 'strong_success' || res === 'crit_success') applyDelta(npc, { respect: 1 });
        npc.failStreak = 0; npc.grace = 0;
        if (A.kind === 'intimacy') npc.maxTier = Math.max(npc.maxTier, A.tier || 0);
        // a night together is told once to whoever keeps her cycle (the Character tab)
        if (act === 'sex') { try { window.dispatchEvent(new CustomEvent('rpg:intimacy', { detail: { level: 'sex', with: npc.name, chatId: rt.currentChatId, at: Date.now(), source: 'bonds' } })); } catch (e) { /* nobody listening */ } }
        if (A.milestone) {
            npc.milestones[A.milestone] = true;
            pushEvent(npc, t('ev_' + A.milestone));
        }
        if (act === 'apologize' && npc.conflict) endConflict(npc);
    } else {
        npc.failStreak++;
        if (npc.failStreak >= 2) npc.grace = clamp(npc.grace + 1, 0, 3);
        // Three separate triggers, as designed: a fumble, a boundary violation, and
        // a betrayal — the last one measured as a real drop in trust rather than by
        // which act caused it, so anything that guts trust can start a fight.
        const betrayal = (trustBefore - npc.disp.trust) >= 4;
        if (res === 'crit_fail' || (act === 'boundary' && res === 'hard_fail') || betrayal) {
            startConflict(npc, act, res === 'crit_fail' ? 2 : (betrayal ? 3 : 3));
        }
    }

    if (res === 'crit_success') pushMemory(npc, 'good', t('mem_good', { act: t('act_' + act) }));
    if (res === 'crit_fail') pushMemory(npc, 'bad', t('mem_bad', { act: t('act_' + act) }));

    npc.lastAct = act; npc.lastActTurn = rt.state.turn;
    npc.log.push(Object.assign({ turn: rt.state.turn, act, dc, roll, res }, bodyMod ? { body: bodyMod } : {}));
    npc.log = npc.log.slice(-12);

    const walked = (!won && npc.failStreak >= 3);
    if (walked) { npc.cooldown = 2; npc.grace = 3; npc.failStreak = 0; npc.mendUntil = rt.state.turn + 8; }

    checkStage(npc);
    return { act, dc, roll, res, won, walked, body: bodyMod };
}

// Ordinary conversation — a turn where nothing was attempted — still counts for
// something. Without this, a run of bad rolls drains trust and comfort with no way
// back and the story dead-ends. Familiarity is deliberately shallow: it opens the
// first door or two and then stops, so small talk can never substitute for the story.
export function familiarityTick(npc) {
    if (npc.conflict) return;
    const caps = dispCap(npc.traits);
    const soft = 26 + (STAGE_SOCIAL[npc.stage] || 0) * 8;
    const grow = (k, amount) => {
        const limit = Math.min(caps[k], soft);
        if (npc.disp[k] < limit) npc.disp[k] = clamp(npc.disp[k] + amount, 0, limit);
    };
    const m = paceMul();
    grow('comfort', 0.5 * m);
    grow('trust', 0.4 * m);
    grow('affection', 0.35 * m);
    grow('respect', 0.3 * m);
}

// ============================================================
// CONFLICT — how she fights is her traits talking, not a dice roll.
// ============================================================

export function conflictStyleKey(npc) {
    const tr = npc.traits;
    if (tr.stability < 40) return 'creep';
    if (tr.patience < 35) return 'fast';
    if (tr.dominance > 65) return 'head_on';
    if (tr.dominance < 35) return 'cold';
    return 'flat';
}

// An argument left alone does not sit still. How fast it climbs is her traits
// talking: an impatient, volatile character is shouting within two exchanges,
// while a patient one can stay contained for a dozen. Heat feeds back into the
// apology DC through conflict.severity, so letting it burn really does make it
// harder to put out.
// A fight nobody ever apologises for used to freeze the relationship permanently,
// because stage promotion is blocked while ConflictActive is set. That is the same
// dead end the grace mechanic exists to prevent. So an argument left alone long
// enough eventually stops being spoken about — how long depends on how patient and
// even-tempered she is. Nothing is forgiven: the damage stays, the memory is written
// as unresolved, and no ImportantEvent for making up is recorded.
export function conflictLapses(npc) {
    if (!npc.conflict) return false;
    const tr = npc.traits;
    const patience = 22 + (100 - tr.patience) / 2 + (100 - tr.stability) / 3 + tr.dominance / 4;
    return (rt.state.turn - num(npc.conflict.turn, rt.state.turn)) > patience;
}

export function lapseConflict(npc) {
    if (!npc.conflict) return;
    pushMemory(npc, 'bad', t('ev_lapsed', { topic: npc.conflict.topic }));
    npc.conflict = null;
    npc.mendUntil = rt.state.turn + 8;
    toastr.info(gform(t('toast_lapsed', { name: npc.name }), npc.gender));
}

export function escalateConflict(npc) {
    if (!npc.conflict) return;
    if (conflictLapses(npc)) { lapseConflict(npc); return; }
    const tr = npc.traits;
    const speed = 0.18 + (100 - tr.patience) / 260 + (100 - tr.stability) / 400;
    npc.conflict.heat = clamp(num(npc.conflict.heat, 0) + speed, 0, 3.99);
    npc.conflict.severity = clamp(Math.max(npc.conflict.severity, 1 + Math.floor(npc.conflict.heat)), 1, 4);
}

export function heatBand(npc) {
    return clamp(1 + Math.floor(num(npc.conflict && npc.conflict.heat, 0)), 1, 4);
}

export function startConflict(npc, cause, severity) {
    if (npc.conflict) { npc.conflict.severity = clamp(npc.conflict.severity + 1, 1, 4); return; }
    npc.conflict = { topic: t('act_' + cause), severity: clamp(severity, 1, 4), heat: 0, style: conflictStyleKey(npc), turn: rt.state.turn };
    toastr.warning(t('toast_conflict', { name: npc.name }));
}

export function endConflict(npc) {
    if (!npc.conflict) return;
    pushEvent(npc, t('ev_conflict', { topic: npc.conflict.topic }));
    npc.conflict = null;
    npc.justResolved = true;                  // consumed by the next verdict block
    toastr.success(t('toast_conflict_end', { name: npc.name }));
}

export function pushEvent(npc, text) {
    if (!text) return;
    // The same event recorded twice reads as two separate weddings. Re-recording
    // an existing one just refreshes how recent it is.
    const at = npc.events.indexOf(text);
    if (at >= 0) npc.events.splice(at, 1);
    npc.events.push(text);
    npc.events = npc.events.slice(-10);
}

// Positive and negative memories are written by the dice, not by milestones: a
// natural 20 on a kiss is a night she remembers, a natural 1 on pushing past a
// refusal is one she holds against him. FIFO at five each, oldest out first.
export function pushMemory(npc, list, text) {
    if (!text || !Array.isArray(npc[list])) return;
    const at = npc[list].indexOf(text);
    if (at >= 0) npc[list].splice(at, 1);
    npc[list].push(text);
    npc[list] = npc[list].slice(-5);
}

export function dropEvent(npc, key) {
    const forms = [I18N.en.bonds['ev_' + key], I18N.ru.bonds['ev_' + key]].filter(Boolean);
    npc.events = npc.events.filter(e => !forms.includes(e));
}

// ============================================================
// STAGE PROGRESSION
// Promotion wipes affection and halves the rest: a new stage is a new dynamic,
// not a saved score carried forward. It is also what stops a single good week
// from carrying someone from stranger to wife.
// ============================================================
export function gateMet(npc, gate) {
    if (!gate.from.includes(npc.stage)) return false;
    if (gate.milestone && !npc.milestones[gate.milestone]) return false;
    for (const k of Object.keys(gate.need)) if (npc.disp[k] < gate.need[k]) return false;
    return true;
}

// Being told "nothing happened" is useless; being told "affection 40 of 75, and the
// wedding has not happened yet" is the whole answer. This drives the panel that
// explains why a stage has not advanced.
export function nextStages(npc) {
    return GATES.filter(g => g.from.includes(npc.stage)).map(g => ({
        to: g.to,
        missing: Object.keys(g.need)
            .filter(k => npc.disp[k] < g.need[k])
            .map(k => ({ key: k, need: g.need[k], have: Math.round(npc.disp[k]) })),
        milestone: (g.milestone && !npc.milestones[g.milestone]) ? g.milestone : null
    }));
}



// A milestone is a KEY for a gate, not a line of story. Marking it must never put
// anything in the prompt on its own: writing "she remembers: the wedding" while the
// two of them are still strangers is how the model ends up narrating a wedding that
// never happened. The memory entry is written where the event actually occurs — when
// a check succeeds, or when the stage it unlocks is finally reached.
export function toggleMilestone(npc, key) {
    if (npc.awaiting === key) npc.awaiting = null;
    if (npc.milestones[key]) {
        delete npc.milestones[key];
        dropEvent(npc, key);                  // symmetric: unmarking also unremembers
        return;
    }
    npc.milestones[key] = true;
    const advanced = checkStage(npc);
    if (!advanced) {
        const gate = GATES.find(g => g.milestone === key);
        const reachable = GATES.some(g => g.milestone === key && g.from.includes(npc.stage));
        if (gate && !reachable) {
            toastr.info(t('ms_early', { stage: gform(t('stage_' + gate.from[0]), npc.gender) }));
        }
    }
}

// Stages only ever climbed. Off by default because it changes the shape of a story
// considerably, but a relationship that is neglected or mistreated for long enough
// should be able to fall back — otherwise a girlfriend with zero trust is still a
// girlfriend forever.
//
// The test deliberately ignores Affection: promotion zeroes it by design, so judging
// by it would demote everyone the moment they were promoted. What is measured is the
// slow, hard-won side — trust, comfort, respect — against a floor that rises with the
// stage, held below it for long enough that a single bad evening cannot do it.
export function demotionFloor(npc) { return 10 + (STAGE_PHYS[npc.stage] || 0) * 2; }

export function checkDemotion(npc) {
    // Unlike promotion, an active conflict does NOT hold this off. A relationship
    // stuck in a permanent fight is precisely one that should be sliding backwards;
    // blocking on it made the whole mechanic almost unreachable.
    if (!settings.demotion) return false;
    const gate = GATES.find(g => g.to === npc.stage);
    if (!gate) return false;                                  // stranger has nowhere to fall
    if (rt.state.turn - num(npc.promotedTurn, -999) < 40) return false;
    const core = (npc.disp.trust + npc.disp.comfort + npc.disp.respect) / 3;
    if (core < demotionFloor(npc)) npc.demoteStreak = num(npc.demoteStreak, 0) + 1;
    else npc.demoteStreak = 0;
    if (npc.demoteStreak < 12) return false;

    npc.stage = gate.from[0];
    npc.demoteStreak = 0;
    npc.promotedTurn = rt.state.turn;                            // same grace period downward
    npc.stageJustChanged = true;
    pushEvent(npc, t('ev_demote'));
    pushMemory(npc, 'bad', t('ev_demote'));
    toastr.warning(gform(t('toast_demote', { name: npc.name, user: userName() }), npc.gender));
    return true;
}

export function checkStage(npc) {
    if (checkDemotion(npc)) return true;
    if (npc.conflict) return false;
    for (const gate of GATES) {
        if (!gateMet(npc, gate)) continue;
        npc.stage = gate.to;
        npc.promotedTurn = rt.state.turn;
        npc.demoteStreak = 0;
        // Now it has genuinely happened in the story, so now it is worth remembering.
        if (gate.milestone && I18N.en.bonds['ev_' + gate.milestone]) pushEvent(npc, t('ev_' + gate.milestone));
        npc.disp.affection = 0;
        for (const k of ['trust', 'comfort', 'respect', 'attraction']) npc.disp[k] = Math.round(npc.disp[k] * 0.5);
        npc.stageJustChanged = true;
        toastr.success(t('toast_stage', { name: npc.name, stage: gform(t('stage_' + gate.to), npc.gender) }));
        return true;
    }
    return false;
}

// ============================================================
// PULSE — the only layer that moves every single reply. Mood drifts back toward
// her own baseline (a stable character recovers fast, a volatile one does not),
// arousal and excitement bleed off on their own.
// ============================================================
export function pulseTick(npc) {
    const rate = 0.10 + npc.traits.stability / 500;
    const baseline = 45 + npc.traits.stability * 0.15 + npc.disp.affection * 0.08;
    npc.pulse.mood += (baseline - npc.pulse.mood) * rate;
    npc.pulse.arousal *= 0.88;
    npc.pulse.excitement *= 0.88;
    for (const k of ['mood', 'arousal', 'excitement']) npc.pulse[k] = clamp(Math.round(npc.pulse[k]), 0, 100);
    if (npc.cooldown > 0) npc.cooldown--;
    escalateConflict(npc);
    // Resentment cools on its own, so one bad evening does not define a household.
    for (const k of Object.keys(npc.views || {})) {
        npc.views[k] *= 0.985;
        if (Math.abs(npc.views[k]) < 1) delete npc.views[k];
    }
}

// ============================================================
// INITIATIVE — she does not wait to be talked to. Chance and choice both come
// from her traits, so a bold impulsive character opens fire constantly and a shy
// one almost never does, which is exactly the tell that she is a person.
// ============================================================
// Which move she reaches for depends on how far the relationship has come. A
// stranger who is drawn to someone flirts; a wife who is drawn to someone goes to
// bed. The dispositions are identical — the obvious next move is not. `c` is the
// same closeness index the physical DCs use, 0 for a stranger through 8 for a spouse.

export function rollInitiative(npc) {
    if (!settings.initiative || npc.conflict || npc.cooldown > 0) return null;
    const tr = npc.traits, d = npc.disp, p = npc.pulse;
    // Split into "how much she wants to" and "whether she is the sort who acts on it",
    // so a shy character stays quiet even when deeply attached — the multiplier keeps
    // her rate near a third of a bold character's instead of merely below it.
    const closeness = STAGE_PHYS[npc.stage] || 0;
    // An established partner speaks up more often than a near-stranger does.
    const drive = 0.03 + d.affection / 2000 + closeness / 500;
    const nerve = (tr.confidence + tr.impulse + (100 - tr.shyness)) / 150;
    let chance = drive * nerve;
    chance *= clamp(num(settings.initiativeRate, 100), 0, 300) / 100;
    // A deliberate second knob rather than a constant in the formula. Traits already
    // separate a demure character from a brazen one by about threefold, and that
    // separation comes from the card. Baking a gender coefficient in would count the
    // same thing twice and would quietly overrule a bold woman's own personality —
    // which is the one thing this engine promises never to do. Left at 100/100 it
    // changes nothing; an author who wants the tilt can dial it in.
    const genderTrim = npc.gender === 'm' ? settings.initMale : settings.initFemale;
    chance *= clamp(num(genderTrim, 100), 0, 200) / 100;

    // Coming back after walking off is a beat, not background noise, so inside that
    // short window the urge to speak first is raised outright — and raised by exactly
    // the trait mix that decides whether she is the sort to come back at all. Without
    // this the character question drowns in the base rate and everyone returns alike.
    const mending = rt.state.turn <= num(npc.mendUntil, -99) && d.affection > 20;
    if (mending) chance *= 1 + INIT_TRAIT_CURVE.mend(tr) * 2;
    if (settings.courtship) chance *= clamp(num(settings.courtshipRate, 180), 100, 400) / 100;
    if (Math.random() > chance) return null;

    const opts = [];
    const weigh = (name, base) => {
        const sm = INIT_STAGE_CURVE[name] ? Math.max(0.05, INIT_STAGE_CURVE[name](closeness)) : 1;
        const tm = INIT_TRAIT_CURVE[name] ? Math.max(0.15, INIT_TRAIT_CURVE[name](tr)) : 1;
        return Math.max(1, base * sm * tm);
    };
    if (d.attraction > 35) opts.push(['flirt', weigh('flirt', d.attraction + p.excitement)]);
    if (d.affection > 25) opts.push(['plan', weigh('plan', d.affection + d.comfort)]);
    if (d.affection > 60 && d.attraction > 55 && !npc.milestones.confession) opts.push(['confess', weigh('confess', d.affection * 1.5)]);
    if (d.affection > 70 && d.trust > 65 && !npc.milestones.marriage && (npc.stage === 'girlfriend' || npc.stage === 'partner')) opts.push(['propose', weigh('propose', d.affection * 1.2)]);
    if (settings.intimacy && d.comfort > 40 && npc.maxTier >= 1) opts.push(['touch', weigh('touch', d.comfort + p.arousal)]);
    // Arousal bleeds off within a few turns, so gating physical initiative behind a
    // high arousal meant she could only ever start a kiss immediately after one had
    // already happened. Attraction and comfort decide whether she wants to; arousal
    // only weights how likely that is to be what she picks.
    if (settings.intimacy && d.attraction > 55 && d.comfort > 45 && npc.maxTier >= 2) opts.push(['kiss', weigh('kiss', d.attraction + p.arousal)]);
    if (settings.intimacy && d.attraction > 64 && d.comfort > 55 && npc.maxTier >= 3 && p.arousal > 15) opts.push(['heated', weigh('heated', d.attraction * 0.8 + p.arousal * 1.2)]);
    if (settings.intimacy && d.attraction > 68 && d.comfort > 60 && npc.maxTier >= 4 && p.arousal > 25) opts.push(['sex', weigh('sex', d.attraction * 0.7 + p.arousal * 1.4)]);
    // Courtship gestures: they ask for nothing and resolve nothing, which is exactly
    // why they read as being won over rather than being manoeuvred at.
    if (settings.courtship) {
        if (d.attraction > 25) opts.push(['compliment', weigh('compliment', d.attraction + d.affection * 0.6)]);
        if (d.affection > 25) opts.push(['gift', weigh('gift', d.affection + d.comfort * 0.5)]);
        if (d.affection > 30) opts.push(['date', weigh('date', d.affection + d.attraction * 0.5)]);
        if (d.trust > 35) opts.push(['remember', weigh('remember', d.trust + d.comfort * 0.5)]);
        if (settings.intimacy && d.attraction > 60 && d.comfort > 55 && npc.maxTier >= 2) {
            opts.push(['offer', weigh('offer', d.attraction + p.arousal * 0.8)]);
        }
    }
    if (p.mood < 32 && tr.dominance > 45) opts.push(['confront', weigh('confront', (100 - p.mood) + tr.dominance)]);
    // After walking off — or after an argument quietly lapsed — there is a short window
    // where turning up with something warm still reads as turning up, rather than as
    // nothing having happened. Whether he takes it is his character's business.
    if (rt.state.turn <= num(npc.mendUntil, -99) && d.affection > 20) {
        opts.push(['mend', weigh('mend', (d.affection + d.comfort) * 2.2)]);
    }
    if (!opts.length) return null;

    const total = opts.reduce((s, o) => s + o[1], 0);
    let pick = Math.random() * total;
    for (const [name, w] of opts) { pick -= w; if (pick <= 0) return name; }
    return opts[0][0];
}
