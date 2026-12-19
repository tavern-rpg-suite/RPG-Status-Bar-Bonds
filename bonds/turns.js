import { getContext, extension_settings } from '../../../../extensions.js';
import { setExtensionPrompt, extension_prompt_roles } from '../../../../../script.js';
import {
    KEY_PROFILE, KEY_VERDICT, KEY_PROSE, MAP_MODULE,
    TRAITS, TRAIT_WORDS, DISPS, DISP_WORDS, MOOD_WORDS, ACTS,
    EFFECTS, CONFLICT_STYLE, TIER_LADDER, PROSE_WARM, PROSE_SECOND,
} from './constants.js';
import { CLASSIFY_SYS, CLASSIFY_CHAR_SYS, PROSE_RULES } from './prompts.js';
import {
    settings, rt, tbeHooks, t, lang, clamp, num, userName, aiName, nameKey,
    oform, gform, viewPhrases, ownsChat, loadState, saveState,
} from './state.js';
import { hasKey, callAI, chatCards, buildProfile, ensureNpc } from './api.js';
import {
    applyDelta, resolveCheck, familiarityTick, lapseConflict, escalateConflict, heatBand, startConflict,
    pushEvent, pushMemory, checkDemotion, checkStage, pulseTick, rollInitiative,
} from './mechanics.js';

// ============================================================
// INTENT CLASSIFICATION
// One small request to the secondary model per player message, ~150 tokens, on a
// different API entirely — the main model's context never grows by a byte of it.
// It answers one question: what did the player just TRY to do, and where.
// ============================================================

export function lastUserMessage() {
    try {
        const chat = getContext().chat || [];
        for (let i = chat.length - 1; i >= 0; i--) {
            if (chat[i].is_user && !chat[i].is_system) return String(chat[i].mes || '');
        }
    } catch (e) { }
    return '';
}
export function lastCharMessage() {
    try {
        const chat = getContext().chat || [];
        for (let i = chat.length - 1; i >= 0; i--) {
            if (!chat[i].is_user && !chat[i].is_system) return String(chat[i].mes || '');
        }
    } catch (e) { }
    return '';
}
// Candidate names: the group roster if this is a group chat, otherwise the card.
export function rosterNames() {
    const ctx = getContext();
    const out = [];
    try {
        const group = (ctx.groups || []).find(g => g.id === ctx.groupId);
        if (group && Array.isArray(group.members)) {
            for (const m of group.members) {
                const c = (ctx.characters || []).find(x => x.avatar === m);
                if (c && c.name) out.push(c.name);
            }
        }
    } catch (e) { }
    if (!out.length && ctx.name2) out.push(ctx.name2);
    for (const k of Object.keys(rt.state.npcs)) if (!out.some(n => nameKey(n) === k)) out.push(rt.state.npcs[k].name);
    return out.slice(0, 6);
}

export function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

export async function classifyIntent(names) {
    const msg = lastUserMessage().slice(0, 900);
    if (msg.trim().length < 3) return null;
    const scene = lastCharMessage().slice(0, 350);
    const payload = `Characters present: ${names.join(', ') || 'unknown'}\nPlayer is: ${userName()}\n\nPrevious scene (context only):\n${scene}\n\nPlayer's message to label:\n${msg}`;
    return await withTimeout(callAI(CLASSIFY_SYS, payload, 200), 9000);
}

// ============================================================
// THE PARTNER'S OWN PROSE — opt-in, and the only part of the engine that reads
// something the model already wrote.
//
// Everything else is settled before generation, which is what makes swipes
// identical. This cannot be, so it is built the other way round: whatever a
// previous swipe of the same message credited is REVERTED before the new swipe is
// read. The ledger below is what makes that possible — it stores the exact
// amounts that landed, not the amounts that were requested, because caps and
// clamps mean those differ.
//
// Three things it deliberately will not do, whatever the prose says:
//   * roll a die — this is an echo, never a check
//   * set a milestone or raise maxTier — a confession or a first night stays the
//     player's call, and prose cannot unlock a tier the story has not reached
//   * pay twice for a turn the engine itself already opened via pendingInit
// ============================================================

export function proseLedger() {
    if (!rt.state.proseLog || typeof rt.state.proseLog !== 'object') rt.state.proseLog = {};
    return rt.state.proseLog;
}

// Undo an earlier swipe of the same message. Straight subtraction, no caps and no
// pace multiplier: we are removing exactly what landed, and running it back
// through applyDelta would re-clamp it into something else.
export function revertProse(msgId) {
    const led = proseLedger();
    const rec = led[msgId];
    if (!rec) return;
    const npc = rt.state.npcs[rec.key];
    if (npc) {
        for (const k of Object.keys(rec.delta || {})) {
            if (DISPS.includes(k)) npc.disp[k] = clamp(npc.disp[k] - rec.delta[k], 0, 100);
            else if (npc.pulse[k] != null) npc.pulse[k] = clamp(npc.pulse[k] - rec.delta[k], 0, 100);
        }
    }
    delete led[msgId];
}

// Both engines share one secondary endpoint. Firing the prose read at the same
// instant as the status bar's own call doubled the request rate on every single
// message, which is enough to get rate-limited on a free key — and a 429 there
// stalls the panel, not this. So the read waits its turn, and never queues behind
// itself while the player swipes.
export async function readCharProse(msgId) {
    if (!settings.enabled || !settings.charProse || !settings.classify) return;
    if (rt.proseBusy) { dbg('prose read skipped — one already in flight'); return; }
    if (!rt.state || !ownsChat(getContext().chatId)) return;
    if (!hasKey() || mapSolo()) return;

    const chat = getContext().chat || [];
    const msg = chat[msgId];
    if (!msg || msg.is_user || msg.is_system || !msg.name) return;
    const text = String(msg.mes || '').trim();

    // Whatever the previous swipe of this very message paid out is taken back
    // first, so swiping cannot stack. If the new swipe reads as "none", the revert
    // still stands and the turn is simply worth nothing.
    revertProse(msgId);
    if (text.length < 12) return;

    const npc = ensureNpc(msg.name);
    if (!npc || npc.conflict) return;
    // The engine already opened this turn on its own and already paid the echo for
    // it. Reading the prose it asked for would bill the same gesture twice.
    if (npc.pendingInit) { dbg('prose skipped — initiative already paid this turn', { name: npc.name, move: npc.pendingInit }); return; }

    let res = null;
    rt.proseBusy = true;
    try {
        await new Promise(r => setTimeout(r, 2500));   // let the status bar go first
        res = await withTimeout(callAI(CLASSIFY_CHAR_SYS, `Character: ${msg.name}\nPlayer is: ${userName()}\n\nReply to label:\n${text.slice(0, 900)}`, 120), 9000);
    } catch (e) { dbg('prose classify failed', String(e && e.message)); return; }
    finally { rt.proseBusy = false; }

    const actRaw = String(res && res.act || 'none');
    const warmRaw = String(res && res.warm || 'none');
    const A = ACTS[actRaw];
    const warm = PROSE_WARM[actRaw];
    // The gesture is only a separate payout when it is not already the main label.
    const extra = (warmRaw !== actRaw && !ACTS[warmRaw]?.tier) ? PROSE_SECOND[warmRaw] : null;
    if (actRaw === 'none' && !extra) return;
    if (actRaw !== 'none' && !A && !warm) return;
    let act = actRaw;
    if (A && A.kind === 'intimacy') {
        if (!settings.intimacy) return;
        // Prose may confirm the ground already stood on, never claim new ground.
        // But dropping the whole reply for it was too blunt: a model that writes an
        // embrace before the story has earned one has still written contact, and the
        // touch inside that embrace really did happen. So it is credited DOWN to the
        // furthest rung actually reached, never up. Escalation stays impossible —
        // maxTier is still only ever raised by a real check.
        const ceiling = TIER_LADDER[npc.maxTier];
        if ((A.tier || 1) > npc.maxTier + 1) {
            if (!ceiling) { dbg('prose ignored — no rung reached yet', { act: actRaw }); return; }
            dbg('prose downgraded to the reached rung', { from: actRaw, to: ceiling, maxTier: npc.maxTier });
            act = ceiling;
        }
    }

    const intensity = clamp(num(res.intensity, 2), 1, 3);
    const scale = clamp(num(settings.charProseWeight, 40), 0, 100) / 100 * (0.75 + intensity * 0.125);
    const main = (actRaw === 'none') ? null : (PROSE_WARM[act] || (EFFECTS[act] && EFFECTS[act].win) || null);
    // A gesture alongside something bigger is a grace note, not a second event, so
    // it pays half. Both together still cannot exceed what one full win would give.
    const src = {};
    for (const k of Object.keys(main || {})) src[k] = main[k];
    for (const k of Object.keys(extra || {})) src[k] = num(src[k], 0) + extra[k] * (main ? 0.5 : 1);
    // Letting the second slot carry reassure and apologize is what makes a scene
    // like "he steadies her AND calms her down" readable at all — but those two are
    // the strongest movers in the game, and stacked onto a physical act they were
    // starting to pay out like a won check. Hence a ceiling, and one stated as a
    // rule rather than a number: doing two things at once may never pay more than
    // the better of the two would have paid alone. Only the overlap is trimmed, and
    // only when there really are two sources — a lone act keeps its full value, and
    // a stat only one of them touches is left alone. Pulse is exempt: it decays.
    if (main && extra) {
        for (const k of Object.keys(src)) {
            if (!DISPS.includes(k)) continue;
            const ceiling = Math.max(num(main[k], 0), num(extra[k], 0));
            if (ceiling > 0 && src[k] > ceiling) src[k] = ceiling;
        }
    }
    if (!Object.keys(src).length) return;

    // Pulse answers nearly in full — the temperature of a scene is the one thing
    // prose really does establish, and it bleeds off by itself within a few turns.
    // Dispositions are the part that never decays, so they get the discount.
    const echo = {};
    for (const k of Object.keys(src)) echo[k] = src[k] * (DISPS.includes(k) ? scale : Math.min(1, scale * 2));

    const before = Object.assign({}, npc.disp, npc.pulse);
    applyDelta(npc, echo);
    const delta = {};
    for (const k of Object.keys(before)) {
        const now = DISPS.includes(k) ? npc.disp[k] : npc.pulse[k];
        if (Math.abs(now - before[k]) > 1e-9) delta[k] = now - before[k];
    }

    const led = proseLedger();
    led[msgId] = { key: npc.key, act, warm: warmRaw, delta };
    // The ledger is only ever needed for messages still on screen and swipeable.
    const keys = Object.keys(led);
    if (keys.length > 40) for (const k of keys.sort((a, b) => a - b).slice(0, keys.length - 40)) delete led[k];

    dbg('prose read', { name: npc.name, act: actRaw, credited: act, warm: warmRaw, intensity, delta });
    if (act === 'sex') { try { window.dispatchEvent(new CustomEvent('rpg:intimacy', { detail: { level: 'sex', with: npc.name, messageId: msgId, chatId: rt.currentChatId, at: Date.now(), source: 'bonds' } })); } catch (e) { /* nobody listening */ } }
    // No checkStage() here on purpose. A stage is a thing the story decides; letting
    // prose promote a relationship would mean the model narrating its own promotion.
    saveState(true); updateInjections(); tbeHooks.renderAlbum();
}

// ============================================================
// PROMPT ASSEMBLY
// Three keys, deliberately separate. The profile is stable across turns so it
// stays cacheable; the verdict is volatile and sits at depth 0 where it cannot be
// argued with; the prose guard goes in last and is never mixed with either.
// ============================================================

// Notable traits only. A mid-range value says nothing worth paying tokens for.
export function traitPhrases(npc, limit = 3) {
    const L = TRAIT_WORDS[lang()];
    const scored = TRAITS
        .map(k => ({ k, v: npc.traits[k], dist: Math.abs(npc.traits[k] - 50) }))
        .filter(x => x.v <= 35 || x.v >= 65)
        .sort((a, b) => b.dist - a.dist)
        .slice(0, limit);
    return scored.map(x => gform(L[x.k][x.v >= 65 ? 1 : 0], npc.gender));
}

export function dispPhrases(npc, limit = 3) {
    const L = DISP_WORDS[lang()];
    const scored = DISPS
        .map(k => ({ k, v: npc.disp[k], dist: Math.abs(npc.disp[k] - 45) }))
        .filter(x => x.v <= 25 || x.v >= 62)
        .sort((a, b) => b.dist - a.dist)
        .slice(0, limit);
    return scored.map(x => gform(L[x.k][x.v >= 62 ? 1 : 0], npc.gender));
}

export function stageName(npc) { return gform(t('stage_' + npc.stage), npc.gender); }

export function capFirst(str) { return str ? str.charAt(0).toUpperCase() + str.slice(1) : str; }

export function moodWord(npc) {
    const bands = MOOD_WORDS[lang()];
    const m = npc.pulse.mood;
    for (const [lo, hi, w] of bands) if (m >= lo && m < hi) return gform(w, npc.gender);
    return gform(bands[2][2], npc.gender);
}

// The NPCs worth describing: the one being addressed, plus at most one more that
// is actually in the scene. Six pages in state, two in the prompt.
export function promptNpcs() {
    const keys = Object.keys(rt.state.npcs);
    if (!keys.length) return [];
    keys.sort((a, b) => num(rt.state.npcs[b].lastSeenTurn, -99) - num(rt.state.npcs[a].lastSeenTurn, -99));
    const picked = [];
    if (rt.state.active && rt.state.npcs[rt.state.active]) picked.push(rt.state.npcs[rt.state.active]);
    for (const k of keys) {
        if (picked.length >= 2) break;
        if (picked.some(n => n.key === k)) continue;
        // The staleness window applies to hand-added pages exactly as it does to any
        // other. Exempting them looked like a fix for "she was added but never reaches
        // the prompt" — the real fix is that rosterAdd stamps lastSeenTurn on creation,
        // which puts her in the scene now and lets her fall out of it later like
        // everyone else. Exempt, she would keep rolling initiative and taking offence
        // in scenes she is not in, for the rest of the chat.
        if (rt.state.turn - num(rt.state.npcs[k].lastSeenTurn, -99) > 6) continue;
        picked.push(rt.state.npcs[k]);
    }
    return picked;
}

export function buildProfileText() {
    const you = userName();
    const out = [];
    const list = promptNpcs();
    list.forEach((npc, i) => {
        // The character being addressed gets the full sketch; anyone else in the
        // scene gets a thumbnail. Two full profiles is where this stops being cheap.
        const wide = i === 0;
        const tr = traitPhrases(npc, wide ? 3 : 2);
        // Semicolons, because several phrases contain commas of their own.
        const line1 = `${npc.name} — ${stageName(npc)}.` + (tr.length ? ` ${capFirst(tr.join('; '))}.` : '');
        const dp = dispPhrases(npc, wide ? 3 : 1);
        const bits = [];
        if (dp.length) bits.push(`${t('p_toward', { user: you })}: ${dp.join('; ')}`);
        bits.push(`${t('p_now')}: ${moodWord(npc)}`);
        let block = gform(`[${line1} ${bits.join('. ')}.]`, npc.gender);
        const evN = clamp(num(settings.promptEvents, 2), 0, 10);
        if (wide && evN && npc.events.length) block += `\n[${gform(t('p_remembers'), npc.gender)}: ${npc.events.slice(-evN).join('; ')}.]`;
        if (wide && settings.courtship && npc.disp.attraction > 25) {
            block += `\n[${gform(t('p_courting', { name: npc.name, user: you }), npc.gender)}]`;
        }
        if (wide) {
            // One of each, most recent. Storing memories is free; spending the prompt
            // on all ten is not, so only the freshest of either colour is shown.
            const bits = [];
            if (npc.good.length) bits.push(`${t('p_good')}: ${npc.good[npc.good.length - 1]}`);
            if (npc.bad.length) bits.push(`${gform(t('p_bad'), npc.gender)}: ${npc.bad[npc.bad.length - 1]}`);
            if (bits.length) block += `\n[${bits.join('. ')}.]`;
            const vp = viewPhrases(npc, list);
            if (vp.length) block += `\n[${vp.join('. ')}.]`;
        }
        out.push(block);
    });
    return out.join('\n');
}

export function buildVerdictText() {
    const you = userName();
    const lines = [];
    const v = rt.state.verdict;

    if (v && rt.state.npcs[v.key]) {
        const npc = rt.state.npcs[v.key];
        const head = `[${t('p_check')} — ${t('act_' + v.act)}: ${t('res_' + v.res)} (${v.roll} ${t('p_vs')} ${v.dc}).`;
        let tail;
        if (v.res === 'crit_fail') tail = `${t('p_crit_fail')} ${t('p_stay_failed')}`;
        else if (v.res === 'crit_success') tail = `${t('p_crit_win')} ${t('p_stay_won')}`;
        else tail = v.won ? t('p_stay_won') : t('p_stay_failed');
        lines.push(gform(`${head} ${tail}]`, npc.gender));
        if (v.walked) lines.push(gform(`[${t('p_walk', { name: npc.name })}]`, npc.gender));
    }

    for (const npc of promptNpcs()) {
        if (npc.conflict) {
            const style = CONFLICT_STYLE[lang()][npc.conflict.style] || CONFLICT_STYLE[lang()].flat;
            const heat = t('heat_' + heatBand(npc));
            lines.push(gform(`[${t('p_conflict', { name: npc.name, user: you, topic: npc.conflict.topic, style, heat })}]`, npc.gender));
        }
        if (npc.justResolved) lines.push(`[${t('p_conflict_end', { name: npc.name, user: you })}]`);
        if (npc.stageJustChanged) lines.push(gform(`[${t('p_stage_up', { name: npc.name, user: you, stage: stageName(npc) })}]`, npc.gender));
        if (npc.pendingInit) lines.push(gform(`[${t('p_init', { name: npc.name, what: t('init_' + npc.pendingInit, { user: you }) })}]`, npc.gender));
    }
    return lines.join('\n');
}

export function dbg(label, payload) {
    if (!settings.debug) return;
    console.log('[Bonds] ' + label, payload);
}

// ============================================================
// SOLO BRIDGE — RPG Map & Locations Engine
// The map engine can send the player off to explore on their own. There is nobody
// in the scene then, so there is nothing to measure: an empty room cannot make
// anyone fonder or cooler, and a pulse that decays through an hour of walking
// would quietly undo a scene the player is coming straight back to.
// Read-only, at request time, exactly like the API-key borrowing above — if the
// map extension is absent or switched off this is a no-op and everything runs
// as it always did.
// ============================================================


export function mapSolo() {
    if (!settings.pauseWhenSolo) return false;
    try {
        // Preferred path: the map engine's own public bridge, if it ever exposes this.
        const bridge = (typeof window !== 'undefined' && window.RPG && window.RPG.map) || null;
        if (bridge && typeof bridge.isSolo === 'function') {
            if (typeof bridge.isEnabled === 'function' && !bridge.isEnabled()) return false;
            return !!bridge.isSolo();
        }
        // Fallback: read the stored per-chat map state directly.
        const m = extension_settings[MAP_MODULE];
        if (!m || !m.enabled || !m.mapStates) return false;
        const chatId = getContext().chatId;
        if (!chatId) return false;
        const ms = m.mapStates[chatId];
        return !!(ms && ms.isSolo);
    } catch (e) {
        // A neighbour with broken settings must never freeze this engine shut.
        return false;
    }
}

export function clearInjections() {
    setExtensionPrompt(KEY_PROFILE, '', injPos(), 1, false, extension_prompt_roles.SYSTEM);
    setExtensionPrompt(KEY_VERDICT, '', injPos(), 0, false, extension_prompt_roles.SYSTEM);
    setExtensionPrompt(KEY_PROSE, '', injPos(), 0, false, extension_prompt_roles.SYSTEM);
}

// where the profile, verdict and prose guard go: the top of the prompt (as always), or the chat
export function injPos() { return settings.inChat ? 1 : 2; }
export function updateInjections() {
    // Wandering alone injects nothing at all: a profile block describing someone
    // who is not there is noise the model will try to use.
    if (!settings.enabled || mapSolo()) {
        clearInjections();
        return;
    }
    const depth = clamp(num(settings.injectDepth, 1), 0, 12);
    // Each block is built independently and falls back to nothing. If assembling the
    // profile throws, the verdict must still be replaced — leaving a stale verdict in
    // place would narrate a check that already happened all over again. An empty block
    // costs the player a little context; a stale one rewrites their story.
    const safe = (fn) => { try { return fn() || ''; } catch (e) { console.error('[Bonds] block failed:', e); return ''; } };
    const profile = safe(buildProfileText), verdict = safe(buildVerdictText);
    setExtensionPrompt(KEY_PROFILE, profile, injPos(), depth + 1, false, extension_prompt_roles.SYSTEM);
    setExtensionPrompt(KEY_VERDICT, verdict, injPos(), 0, false, extension_prompt_roles.SYSTEM);
    setExtensionPrompt(KEY_PROSE, settings.proseGuard ? PROSE_RULES : '', injPos(), 0, false, extension_prompt_roles.SYSTEM);
    dbg('injected', { profile, verdict, proseGuard: !!settings.proseGuard, depth });
}

// ============================================================
// TURN FLOW
// ============================================================
export function defaultTargetName(names) {
    if (rt.state.active && rt.state.npcs[rt.state.active]) return rt.state.npcs[rt.state.active].name;
    return names[0] || getContext().name2 || '';
}

// SillyTavern awaits this handler inside its generation pipeline, so an exception
// escaping from here does not merely break the engine — it takes the player's reply
// down with it. A relationship tracker failing must never cost someone their message,
// so the turn is wrapped and the injections are refreshed whatever happens.
export async function onPlayerMessage() {
    if (!settings.enabled) return;
    const chatId = getContext().chatId;
    if (!rt.stateReady || rt.currentChatId !== chatId) loadState(chatId);
    if (!ownsChat(chatId)) return;

    // Exploring alone: the whole layer stands still. The turn counter does not
    // advance either — cooldowns, the demotion grace window and the "she has not
    // been seen for a while" arithmetic all count exchanges WITH someone, and a
    // solo trip is not one. Everything resumes on exactly the number it left on.
    if (mapSolo()) {
        if (!rt.state.soloPaused) {
            rt.state.soloPaused = true;
            // A verdict rolled before the trip must not survive it and get narrated
            // on the far side, hours of story later.
            rt.state.verdict = null;
            for (const key of Object.keys(rt.state.npcs)) {
                const n = rt.state.npcs[key];
                n.justResolved = false; n.stageJustChanged = false; n.pendingInit = null;
            }
            dbg('solo mode — engine paused', { turn: rt.state.turn });
            toastr.info(t('toast_solo_on'));
        }
        try { updateInjections(); saveState(); tbeHooks.renderAlbum(); }
        catch (e) { console.error('[Bonds] could not refresh while paused:', e); }
        return;
    }
    if (rt.state.soloPaused) {
        rt.state.soloPaused = false;
        dbg('back in company — engine resumed', { turn: rt.state.turn });
        toastr.info(t('toast_solo_off'));
    }

    try {
        await runPlayerTurn();
    } catch (e) {
        console.error('[Bonds] turn failed, the story continues without it:', e);
    } finally {
        // Without this, an error mid-turn would leave the PREVIOUS turn's verdict
        // injected, and a check that already happened would be narrated a second time.
        try { updateInjections(); saveState(); tbeHooks.renderAlbum(); }
        catch (e) { console.error('[Bonds] could not refresh after a failed turn:', e); }
    }
}

export async function runPlayerTurn() {
    rt.state.turn++;
    // One-shot signals are cleared now, on the next real player message, rather
    // than after the reply — that is what makes a regeneration reproducible.
    rt.state.verdict = null;
    for (const key of Object.keys(rt.state.npcs)) {
        const npc = rt.state.npcs[key];
        npc.justResolved = false;
        npc.stageJustChanged = false;
        npc.pendingInit = null;
        // Time has passed since the last exchange: she cools off, the argument heats
        // up. Doing this here rather than after the reply means the whole prompt for
        // this turn is settled before a single token is generated, which is what makes
        // every swipe of that reply identical to the first.
        pulseTick(npc);
    }
    const names = rosterNames();
    let target = defaultTargetName(names);
    let act = 'none', ctx = { intensity: 2, privacy: 40, alcohol: 0 };
    let unread = false;

    // A dead endpoint costs nine seconds of timeout per message. After three failures
    // in a row the engine stops asking for a while instead of making the player wait
    // on every single line, and starts again by itself later.
    const backedOff = rt.state.turn < rt.classifySkipUntil;
    if (settings.classify && hasKey() && !rt.classifyBusy && !backedOff) {
        rt.classifyBusy = true;
        try {
            const res = await classifyIntent(names);
            // Announce the recovery only if the outage itself was announced. One or two
            // silent hiccups followed by a success used to pop up "answering again" with
            // nothing before it, which reads as a message about nothing.
            rt.classifyFails = 0;
            if (rt.classifyWarned) { rt.classifyWarned = false; toastr.success(t('toast_classify_on')); }
            if (res) {
                const nm = aiName(res.target);
                // Only trust a name we already know about, otherwise the classifier
                // inventing a character would open a page for a person who does not exist.
                if (nm && names.some(n => nameKey(n) === nameKey(nm))) target = nm;
                if (typeof res.act === 'string' && ACTS[res.act]) act = res.act;
                ctx = {
                    intensity: clamp(num(res.intensity, 2), 1, 3),
                    privacy: clamp(num(res.privacy, 40), 0, 100),
                    alcohol: clamp(num(res.alcohol, 0), 0, 100)
                };
            }
        } catch (e) {
            // The turn is unreadable rather than uneventful: we do not know what the
            // player did, so nothing is credited to it either way.
            unread = true;
            console.warn('[Bonds] classify failed', e);
            // A missing key is not a flaky endpoint. It must not spend the back-off
            // budget, and it must not abort the rest of the turn either.
            const noKey = !!(e && e.message === 'no-key');
            if (!noKey) rt.classifyFails++;
            if (!noKey && rt.classifyFails >= 3) {
                rt.classifySkipUntil = rt.state.turn + 10;
                rt.classifyWarned = true;
                toastr.warning(t('toast_classify_off'));
            }
        } finally { rt.classifyBusy = false; }
    }

    dbg('turn ' + rt.state.turn, {
        target, act, ctx, unread,
        classifier: !settings.classify || !hasKey() ? 'OFF (no key or disabled)'
            : backedOff ? 'BACKED OFF until turn ' + rt.classifySkipUntil : 'on'
    });
    const npc = ensureNpc(target);
    if (!npc) { dbg('no target resolved', { names }); updateInjections(); return; }
    npc.lastSeenTurn = rt.state.turn;
    rt.state.active = npc.key;

    if (act !== 'none' && !(ACTS[act].kind === 'intimacy' && !settings.intimacy)) {
        const out = resolveCheck(npc, act, ctx);
        dbg('check', out);
        if (out) rt.state.verdict = Object.assign({ key: npc.key }, out);
        if (out && out.walked) toastr.info(t('toast_walk', { name: npc.name }));
    } else {
        rt.state.verdict = null;
        // Only a turn we could actually read counts as quiet time together.
        if (!unread) { familiarityTick(npc); checkStage(npc); }
    }

    // Initiative belongs to whoever is in the scene, not only to the character the
    // player last addressed — otherwise nobody else in a group chat ever acts. At most
    // one opens per turn, or a group scene turns into a scrum.
    //
    // It is rolled HERE, before the reply is generated, and not after it. Rolled after,
    // it only ever existed in the window between a reply and the next player message —
    // which is the swipe window and nothing else, so in normal play the model never saw
    // it at all, while a swipe would suddenly gain a move the original reply never had.
    // Deciding everything before generation is also what makes swipes identical.
    if (!(rt.state.verdict && (rt.state.verdict.walked || rt.state.verdict.res === 'hard_fail' || rt.state.verdict.res === 'crit_fail'))) {
        for (const other of promptNpcs()) {
            const move = rollInitiative(other);
            if (move) {
                other.pendingInit = move;
                // Every kind of move she makes has to leave a trace, or half the story
                // is invisible to the engine. When SHE initiates a kiss there is no dice
                // roll — and until now that meant no arousal, no attraction, nothing in
                // the log, even though the scene plainly happened. Whatever she starts,
                // the temperature of the moment changes.
                const WARM = { compliment: { mood: 4, attraction: 1 }, gift: { mood: 6, affection: 2, comfort: 1 },
                    date: { mood: 3, excitement: 4 }, remember: { trust: 2, comfort: 2, mood: 4 },
                    // An invitation lifts the evening; naming a grievance out loud tightens
                    // it. Neither is a check, but neither is nothing either.
                    plan: { mood: 3, excitement: 3, comfort: 1 }, confront: { mood: -2, excitement: 4 } };
                if (move === 'mend') { applyDelta(other, { comfort: 1, mood: 5 }); other.mendUntil = -99; }
                else if (WARM[move]) applyDelta(other, WARM[move]);
                else if (move === 'offer') applyDelta(other, { arousal: 10, excitement: 8, mood: 3 });
                else if (EFFECTS[move] && EFFECTS[move].win) {
                    // Pulse answers nearly in full: the moment is charged either way.
                    // Dispositions only partly — whether it lands is the player's to decide.
                    const w = EFFECTS[move].win, echo = {};
                    for (const k of Object.keys(w)) echo[k] = w[k] * (DISPS.includes(k) ? 0.4 : 0.8);
                    applyDelta(other, echo);
                }
                // A proposal or a confession from her side is only half the event:
                // whether it was accepted is the player's call, not the engine's.
                // Rather than assume, the matching chip starts asking to be confirmed.
                if (ACTS[move] && ACTS[move].milestone && !other.milestones[ACTS[move].milestone]) {
                    other.awaiting = ACTS[move].milestone;
                }
                break;
            }
        }
    }

}

export function onCharacterReply() {
    if (!settings.enabled || !ownsChat(getContext().chatId)) return;
    // While exploring alone the reply is the world talking, not a person. Recording
    // a speaker here would open a page for the narrator and mark absent characters
    // as present for a scene they were never in.
    if (mapSolo()) {
        try { updateInjections(); } catch (e) { }
        return;
    }
    try { runCharacterReply(); }
    catch (e) { console.error('[Bonds] reply bookkeeping failed:', e); }
    try { updateInjections(); saveState(); tbeHooks.renderAlbum(); }
    catch (e) { console.error('[Bonds] could not refresh after a reply:', e); }
}

export function runCharacterReply() {

    // Whoever just spoke gets a page, even if the player never addressed them.
    // Without this, only the character being talked to is ever tracked, and every
    // other member of a group chat stays invisible to the engine.
    try {
        const chat = getContext().chat || [];
        const last = chat[chat.length - 1];
        // A provider that returns an empty message has not introduced anyone.
        if (last && !last.is_user && !last.is_system && last.name && String(last.mes || '').trim()) {
            const speaker = ensureNpc(last.name);
            if (speaker) speaker.lastSeenTurn = rt.state.turn;
        }
    } catch (e) { }

    // A regeneration re-fires this event for the same turn. Ticking again would
    // decay the pulse twice and re-roll initiative, and clearing the verdict would
    // leave the reroll with no idea that a check ever happened — the reroll would
    // quietly rewrite a failure into a success. So one turn is processed once, and
    // the verdict lives until the player actually says something new.
    // Nothing here may change what the prompt says, or a swipe would differ from the
    // reply it replaces. The pulse, the initiative and the check all happened before
    // generation; this only records who spoke.
    if (rt.state.lastReplyTurn === rt.state.turn) return;
    rt.state.lastReplyTurn = rt.state.turn;
    if (rt.state.npcs[rt.state.active]) rt.state.npcs[rt.state.active].lastSeenTurn = rt.state.turn;
}
