import { getContext, extension_settings } from '../../../../extensions.js';
import { selected_group, groups } from '../../../../group-chats.js';
import { repairModelJson, modelAnswerText } from '../shared/json.js';
import {
    MODULE_NAME, KEY_SOURCES, FALLBACK_URL, CARD_BUDGET,
    TRAITS, ARCHETYPES, ARCH_ORDER,
} from './constants.js';
import { PROFILE_SYS } from './prompts.js';
import {
    settings, rt, tbeHooks, t, clamp, num, clone, nameKey, aiName,
    freshNpc, pinArch, saveSettings, saveState,
} from './state.js';


/* An address you typed always wins. Borrowing used to take the neighbour's URL and
   model along with the key whenever your own pair was incomplete — so pointing this
   at LM Studio or KoboldCpp and leaving the key blank (neither needs one) quietly
   sent every request somewhere else, and it looked like it was working. A local
   endpoint needs no key, so a placeholder is used rather than a borrowed one. */
export function borrowedRaw() {
    for (const src of KEY_SOURCES) {
        if (src === MODULE_NAME) continue;
        try {
            const x = extension_settings[src];
            if (x && x.apiKey && x.model) return { url: x.baseUrl, key: x.apiKey, model: x.model, from: src };
        } catch (e) { /* a neighbour with broken settings must not break us */ }
    }
    return { url: '', key: '', model: '', from: null };
}

/* OpenAI-style backends live under /v1. Leave that off — "http://localhost:1234" —
   and the request goes to /chat/completions, which LM Studio and KoboldCpp answer
   with "Unexpected endpoint or method". The segment is added when the address has
   no version in it at all, so ".../api/v1" and ".../v1" are left exactly as typed. */
export function normalizeBase(url) {
    let u = String(url || '').trim().replace(/\s+/g, '');
    if (!u) return u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/(chat\/completions|completions|images|images\/generations|embeddings)$/i, '');
    if (!/\/v\d+($|\/)/i.test(u)) u += '/v1';
    return u;
}

export function apiConf() {
    const own = String(settings.baseUrl || '').trim();
    const ownKey = String(settings.apiKey || '').trim();
    const ownModel = String(settings.model || '').trim();
    if (own) {
        const local = isLocalEndpoint(own);
        const b = (ownKey && ownModel) ? { key: '', model: '', from: null } : borrowedRaw();
        return {
            url: own,
            key: ownKey || (local ? 'local' : b.key),
            model: ownModel || (local ? '' : b.model),
            from: ownKey ? null : (local ? null : b.from)
        };
    }
    if (ownKey && ownModel) return { url: '', key: ownKey, model: ownModel, from: null };
    const b = borrowedRaw();
    return b.key ? b : { url: '', key: ownKey, model: ownModel, from: null };
}
export function hasKey() { return !!apiConf().key; }
export function borrowedFrom() { return apiConf().from; }


// ============================================================
// SECONDARY MODEL — used for exactly two things: reading a character card once,
// and classifying what the player just attempted. Never for arithmetic.
// ============================================================

/* ------------------------------------------------------------
   STRICT JSON MODE
   response_format is an OpenAI parameter, not a standard one. KoboldCpp turns it
   into a grammar constraint that forbids anything but an object — a model that
   opens with "[" then cannot finish and bails out with EOS after a few tokens.
   Local backends therefore do not get it. Nothing is lost: the reply is pulled out
   with a regex that finds the first object in any text, preamble or code fence
   included, which is why the request works without the parameter at all.
   ------------------------------------------------------------ */
export function isLocalEndpoint(url) {
    const u = String(url || '').toLowerCase();
    if (!u) return false;
    return /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)([:/]|$)/.test(u)
        || /:(5001|5000|8080|8000|1234|11434|5002)(\/|$)/.test(u)          // kobold, ooba, lm studio, ollama
        || /192\.168\.|10\.\d+\.|172\.(1[6-9]|2\d|3[01])\./.test(u);   // the local network
}
export function wantsStrictJson(url) {
    if (settings.strictJson === false) return false;      // switched off by hand
    return !isLocalEndpoint(url);
}

export async function callAI(systemPrompt, userPrompt, maxTokens = 400) {
    const c = apiConf();
    if (!c.key) throw new Error('no-key');            // distinct error: the caller says "set a key", not "try again"
    const url = (normalizeBase(c.url) || FALLBACK_URL) + '/chat/completions';
    for (let i = 0; i < 2; i++) {
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${c.key.trim()}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: c.model,
                    max_completion_tokens: maxTokens,   // proxies disagree on the name; send both
                    messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
                    temperature: settings.temperature,
                    max_tokens: maxTokens,
                    ...(wantsStrictJson(url) ? { response_format: { type: 'json_object' } } : {})
                })
            });
            if (response.status === 429 && i === 0) { await new Promise(r => setTimeout(r, 1500)); continue; }
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const data = await response.json();
            const content = modelAnswerText(data);
            const parsed = parseLenientJSON(content);
            if (parsed === null) { console.warn('[Bonds] the answer could not be read:', content.slice(0, 6000)); throw new Error(content ? 'bad JSON' : 'empty answer'); }
            return parsed;
        } catch (e) { if (i === 1) throw e; }
    }
}

// Tolerates a reply that got cut off: closes dangling strings and brackets so a
// truncated but mostly-complete answer still yields usable data instead of throwing.
export function parseLenientJSON(content) {
    if (!content) return null;
    const start = content.indexOf('{');
    if (start < 0) return null;
    // a local model often wraps the answer in ```json … ``` — the closing fence after the object made
    // the whole answer unreadable ("Could not read the character") although the object itself was fine
    const frag0 = content.slice(start).replace(/\s*```[\s\S]*$/, '');
    try { return JSON.parse(frag0); } catch (e) { /* the punctuation of a local model, then the first whole object, then repair below */ }
    const frag = repairModelJson(frag0).replace(/,\s*([}\]])/g, '$1');
    try { return JSON.parse(frag); } catch (e) { /* the first whole object, then repair below */ }
    {
        let s0 = false, e0 = false, d0 = 0;
        for (let k = 0; k < frag.length; k++) {
            const ch = frag[k];
            if (e0) { e0 = false; continue; }
            if (ch === '\\') { e0 = true; continue; }
            if (ch === '"') { s0 = !s0; continue; }
            if (s0) continue;
            if (ch === '{' || ch === '[') d0++;
            else if ((ch === '}' || ch === ']') && --d0 === 0) { try { return JSON.parse(frag.slice(0, k + 1)); } catch (e) { break; } }
        }
    }
    let inStr = false, esc = false, depth = 0;
    const stack = [];
    for (let k = 0; k < frag.length; k++) {
        const ch = frag[k];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{' || ch === '[') { stack.push(ch === '{' ? '}' : ']'); depth++; }
        else if (ch === '}' || ch === ']') { stack.pop(); depth--; }
    }
    let repaired = frag;
    if (inStr) repaired += '"';
    repaired = repaired.replace(/,\s*$/, '');
    while (stack.length) repaired += stack.pop();
    try { return JSON.parse(repaired); } catch (e) { }
    return null;
}

// ============================================================
// PROFILE GENERATION — one call per character, ever. The result is a locked
// personality: nothing in the story rewrites it afterwards.
// ============================================================

export function cardFor(name) {
    try {
        const key = nameKey(name);
        if (!key) return null;
        return (getContext().characters || []).find(x => x && nameKey(x.name) === key) || null;
    } catch (e) { return null; }
}

export function cardByAvatar(avatar) {
    if (!avatar) return null;
    try { return (getContext().characters || []).find(x => x && x.avatar === avatar) || null; }
    catch (e) { return null; }
}

// Every card actually present in the chat on screen: the group's members, or the
// single card a one-on-one chat is with. This is the list the engine should have
// been working from all along.
export function chatCards() {
    const ctx = getContext();
    const out = [];
    try {
        const g = (ctx.groups || []).find(x => x.id === ctx.groupId);
        if (g && Array.isArray(g.members)) {
            for (const m of g.members) {
                const c = cardByAvatar(m);
                if (c && aiName(c.name)) out.push(c);
            }
            return out;
        }
        const c = cardFor(ctx.name2);
        if (c) out.push(c);
        else if (aiName(ctx.name2)) out.push({ avatar: null, name: ctx.name2 });
    } catch (e) { }
    return out;
}

/* The card is already in memory; there is no reason to spend a request finding it.
   It used to be cut at 2500 characters with the description first — on a long card the personality,
   which is what the scores are about, was never read, and the model answered "pragmatist". Now the
   personality comes first and the budget is larger; the description's tail is what gets cut. */

export function cardTextFor(name) {
    try {
        const c = cardFor(name);
        if (!c) return '';
        const head = [c.name, c.personality].filter(Boolean).join('\n');
        const tail = c.scenario ? '\n' + c.scenario : '';
        const room = Math.max(0, CARD_BUDGET - head.length - Math.min(tail.length, 1200) - 2);
        const desc = c.description ? '\n' + String(c.description).slice(0, room) : '';
        return (head + desc + tail.slice(0, 1200)).slice(0, CARD_BUDGET);
    } catch (e) { return ''; }
}
// SillyTavern can keep big libraries "shallow": the card's text is not loaded until the card is
// opened. A character met in the story but not opened read as an empty card — and stayed a pragmatist.
export async function loadCard(name) {
    try {
        const c = cardFor(name);
        if (!c || !c.shallow) return;
        const ctx = getContext();
        const i = (ctx.characters || []).indexOf(c);
        if (i >= 0 && typeof ctx.unshallowCharacter === 'function') await ctx.unshallowCharacter(String(i));
    } catch (e) { console.warn('[Bonds] card load', e); }
}

// Guessing from the card costs nothing and is right far more often than a default.
// Pronoun counts beat name heuristics, which fall apart across languages.
export function guessGender(text) {
    // Word-boundary regexes are ASCII-only in JS, so every Cyrillic pronoun silently
    // failed to match. Tokenising on non-letters is both correct and language-agnostic.
    const words = String(text || '').toLowerCase().split(/[^\p{L}]+/u);
    const M = new Set(['he', 'him', 'his', 'himself', 'man', 'boy', 'male', 'sir', 'mr',
        'он', 'его', 'ему', 'им', 'нём', 'нем', 'мужчина', 'мужчины', 'парень', 'мужик', 'муж']);
    const F = new Set(['she', 'her', 'hers', 'herself', 'woman', 'girl', 'female', 'mrs', 'ms',
        'она', 'её', 'ее', 'ей', 'ею', 'ней', 'женщина', 'женщины', 'девушка', 'девочка', 'жена']);
    let m = 0, f = 0;
    for (const w of words) { if (M.has(w)) m++; else if (F.has(w)) f++; }
    if (m > f * 1.3) return 'm';
    if (f > m * 1.3) return 'f';
    return null;
}

/* An archetype pinned to a character (GM mode, "in every chat"): the same in each new chat,
   with the traits it was pinned with. No model call is made for a pinned character. */
export function pinOf(name) { const p0 = settings.pinnedArch && settings.pinnedArch[nameKey(name)]; return p0 && ARCHETYPES[p0.archetype] ? p0 : null; }
export function applyPin(npc) {
    const p0 = pinOf(npc.name); if (!p0) return false;
    npc.archetype = p0.archetype;
    npc.traits = Object.assign(clone(ARCHETYPES[p0.archetype]), p0.traits || {});
    if (p0.gender === 'm' || p0.gender === 'f') npc.gender = p0.gender;
    return true;
}
/* The archetype nearest to a set of scores. "Pragmatist" sits in the middle of the scale and
   the list puts it first, so a model that is unsure (a small local one especially) answers it
   for any calm character. When the model says pragmatist but its own scores lie nearer another
   archetype, the scores decide. */
export function nearestArch(tr) {
    let best = 'pragmatist', bd = Infinity;
    for (const [a, prof] of Object.entries(ARCHETYPES)) {
        let d = 0; for (const k of TRAITS) d += Math.pow((+tr[k] || 0) - prof[k], 2);
        if (d < bd) { bd = d; best = a; }
    }
    return best;
}
export async function buildProfile(npc, opts = {}) {
    if (npc.profiled) return;
    npc.profiled = true;                         // claim it now: a second reply must not fire a second request
    if (!opts.force && applyPin(npc)) { saveState(true); tbeHooks.renderAlbum(); tbeHooks.updateInjections(); return; }
    if (!opts.force && !settings.autoProfile) return;
    if (!hasKey()) { if (opts.force) toastr.warning(t('toast_profile_err')); return; }
    /* The chat this profile is being built FOR. The request can take twenty seconds on
       a reasoning model, and if the chat is switched meanwhile the answer would be
       written into an npc object belonging to a chat nobody is looking at — and would
       redraw the album of the one they are. */
    const myChat = rt.currentChatId;

    await loadCard(npc.name);
    if (myChat !== rt.currentChatId) { npc.profiled = false; return; }
    const card = cardTextFor(npc.name);
    const guess = guessGender(card || npc.name);
    if (guess) npc.gender = guess;
    // no card text (yet): not marked done for good — the next reply tries again
    if (!card) { npc.profiled = false; return; }
    try {
        /* Raised from 300. The answer itself is about fifty tokens, so 300 looked
           generous — but a reasoning model spends its budget thinking BEFORE it
           writes, runs out, and returns nothing usable. The archetype then falls
           back to pragmatist, which is why some people saw every character come out
           a pragmatist while others never did: it depended entirely on the model.

           Unused budget costs nothing — only generated tokens are billed — so the
           ceiling is set where even a long deliberation fits.

           The two classifiers below are deliberately NOT raised: they run on every
           message behind a 9-second timeout, and a bigger allowance there would just
           mean waiting for something that gets thrown away. */
        // A local model (KoboldCpp, LM Studio, Ollama) keeps the answer's budget out of its context: 5000
        // there left little room for the card and the instructions, and the start of the request was cut.
        const res = await callAI(PROFILE_SYS, card, isLocalEndpoint(apiConf().url) ? 1200 : 5000);
        if (myChat !== rt.currentChatId) {
            // Left this chat while waiting. The flag is handed back so the profile is
            // built properly the next time this character comes up, instead of being
            // marked done and never attempted again.
            npc.profiled = false;
            return;
        }
        const g = String(res.gender || '').toLowerCase();
        if (g === 'm' || g === 'f') npc.gender = g;
        let arch = String(res.archetype || '').toLowerCase();
        const base = ARCHETYPES[arch] ? clone(ARCHETYPES[arch]) : clone(ARCHETYPES.pragmatist);
        // a local model may write a score as "75/100", "70-80" or "~65": the first number is the score
        const numOf = v => { if (typeof v === 'number') return v; const m = String(v ?? '').match(/-?\d+(?:\.\d+)?/); return m ? +m[0] : NaN; };
        for (const k of TRAITS) if (Number.isFinite(numOf(res[k]))) base[k] = clamp(numOf(res[k]), 0, 100);
        const scored = TRAITS.filter(k => Number.isFinite(numOf(res[k]))).length >= 6;
        // neither an archetype nor scores came back: that is no answer — not a pragmatist
        if (!scored && !ARCHETYPES[arch]) throw new Error('no profile in the answer');
        if (scored && (arch === 'pragmatist' || !ARCHETYPES[arch])) arch = nearestArch(base);
        npc.archetype = ARCHETYPES[arch] ? arch : npc.archetype;
        npc.traits = base;
        if (opts.force && pinOf(npc.name)) pinArch(npc, true);   // read again by hand: a pinned one takes the new reading
        saveState(true);
        tbeHooks.renderAlbum();
        tbeHooks.updateInjections();
        toastr.success(t('toast_profile', { name: npc.name }));
    } catch (e) {
        console.warn('[Bonds] profile failed', e);
        // Same reasoning: a failed request must not count as "already profiled".
        npc.profiled = false;
        const why = /bad JSON|no profile/.test(String(e && e.message)) ? t('toast_why_shape') : /empty answer/.test(String(e && e.message)) ? t('toast_why_empty') : '';
        toastr.warning(why ? `${t('toast_profile_fail')} — ${why}` : t('toast_profile_err'));
    }
}

export function ensureNpc(name) {
    const nm = aiName(name);
    if (!nm) return null;
    const key = nameKey(nm);
    if (!key) return null;

    // A page belongs to a CARD whenever one exists, and only falls back to the bare
    // name when it does not. Without this, renaming a card in ST started a second
    // page from zero and the whole relationship appeared to reset; and a card whose
    // display name differs from the name used in the prose got two pages at once.
    const card = cardFor(nm);
    if (card && card.avatar) {
        for (const k of Object.keys(rt.state.npcs)) {
            const n = rt.state.npcs[k];
            if (n.avatar !== card.avatar) continue;
            // The card was renamed: move the page so the history follows it. If a
            // separate page already sits on the new key, LEAVE BOTH ALONE — overwriting
            // it here silently destroyed a real relationship, which is worse than the
            // duplicate this was meant to prevent.
            if (k !== key && !rt.state.npcs[key]) {
                n.name = card.name; n.key = key;
                rt.state.npcs[key] = n; delete rt.state.npcs[k];
                if (rt.state.active === k) rt.state.active = key;
            } else if (k !== key) {
                rt.state.npcs[k].seen = num(rt.state.npcs[k].seen) + 1;
                return rt.state.npcs[k];
            }
            rt.state.npcs[key].seen = num(rt.state.npcs[key].seen) + 1;
            if (!rt.state.active) rt.state.active = key;
            return rt.state.npcs[key];
        }
    }

    if (!rt.state.npcs[key]) {
        // Archetype is a starting point, not an override — buildProfile refines it.
        rt.state.npcs[key] = freshNpc(nm, null, 'pragmatist');
        if (card && card.avatar) rt.state.npcs[key].avatar = card.avatar;
        buildProfile(rt.state.npcs[key]);
    } else if (card && card.avatar && !rt.state.npcs[key].avatar) {
        rt.state.npcs[key].avatar = card.avatar;      // an older page, bound to its card now
    }
    rt.state.npcs[key].seen = num(rt.state.npcs[key].seen) + 1;
    if (!rt.state.active) rt.state.active = key;
    return rt.state.npcs[key];
}
