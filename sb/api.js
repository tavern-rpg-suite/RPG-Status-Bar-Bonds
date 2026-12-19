import { extension_settings } from '../../../../extensions.js';
import { characters } from '../../../../../script.js';
import { engines } from '../shared/engines.js';
import { repairModelJson, modelAnswerText } from '../shared/json.js';
import {
    MODULE_NAME, settings, sbState, sbHooks, escapeHtml, aiName, t, langObj,
    cleanStats, colorOptions, statPresets, getProfile, profileKey, saveSettings, getActiveCharacters,
} from './state.js';

// === AI: design custom stats from the character card ===
export function getCharacterCard(charName) {
    const c = characters.find(ch => ch.name === charName);
    if (!c) return '';
    const parts = [c.name, c.description, c.personality, c.scenario].filter(Boolean);
    return parts.join('\n').trim().slice(0, 3000);
}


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

export const KEY_SOURCES = ['tavern_rpg_engine', 'rpg_status_bar', 'tavern_bonds_engine', 'rpg_phone', 'rpg_diary', 'rpg_map_engine', 'rpg_map', 'rpg_dungeons', 'rpg_codex', 'tavern_doors'];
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
export function apiKey() { return apiConf().key || ''; }
export function apiUrl() { return normalizeBase(apiConf().url) || 'https://openrouter.ai/api/v1'; }
export function apiModel() { return apiConf().model || ''; }
export function borrowedFrom() { return apiConf().from; }

/* The designer used to give up on the first stumble — a busy server, a slow answer, a model that
   wrapped its JSON in a code fence or left a trailing comma — and the same press worked a moment
   later. Now it tries once more by itself, and reads a slightly sloppy answer instead of failing. */
export async function callStatsAI(system, user) {
    let last = null;
    for (let i = 0; i < 2; i++) {
        try { return await callStatsAIOnce(system, user); }
        catch (e) {
            last = e;
            if (/HTTP 40[13]/.test(String(e && e.message))) break;   // a wrong key will not be right a second later
            console.warn('[RPG Status Bar] stat design: trying once more —', e && e.message);
            await new Promise(r => setTimeout(r, 1200));
        }
    }
    throw last;
}
export function looseJson(content) {
    let x = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const m = x.match(/\{[\s\S]*\}/);
    x = m ? m[0] : x;
    try { return JSON.parse(x); } catch (e) { /* tidy and try again */ }
    try { return JSON.parse(x.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"')); } catch (e) { /* the punctuation of a local model */ }
    return JSON.parse(repairModelJson(x).replace(/,\s*([}\]])/g, '$1'));
}
export async function callStatsAIOnce(system, user) {
    const url = (apiUrl() || 'https://openrouter.ai/api/v1').replace(/\/$/, '') + '/chat/completions';
    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey().trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: apiModel(),
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            temperature: 0.6,
            ...(wantsStrictJson(url) ? { response_format: { type: "json_object" } } : {})
        })
    });
    if (!resp.ok) {
        let detail = '';
        try { detail = (await resp.json())?.error?.message || ''; } catch (e) {}
        throw new Error(`HTTP ${resp.status} ${detail}`.trim());
    }
    const data = await resp.json();
    if (!data || !data.choices || !data.choices[0]) throw new Error("Unexpected AI response");
    const content = modelAnswerText(data);
    let out = null;
    try { out = looseJson(content); } catch (e) { /* said below */ }
    if (!out || !Array.isArray(out.stats) || !out.stats.length) { console.warn('[RPG Status Bar] the stats answer could not be read:', content.slice(0, 6000)); throw new Error('no stats in the answer'); }
    return out;
}

export async function generateStatsForCharacter(charName, opts = {}) {
    if (!apiKey()) { toastr.warning(t('toast_no_key')); return; }
    const card = getCharacterCard(charName);
    if (!card) { toastr.warning(t('toast_no_card', { char: escapeHtml(charName) })); return; }

    toastr.info(t('toast_gen_start'));
    try {
        const validColors = Object.keys(colorOptions());
        const sys = opts.world
            ? `You are an RPG systems designer. The card below is not one person but a roleplay WORLD or scenario — a setting with its own rules, dangers and cast. Invent EXACTLY 4 status stats that track what matters for a character living in this world: its dangers, needs, standing and pressures (for a vampire academy: Blood thirst, Suspicion, Standing, Self-control; for a fantasy guild comedy: Luck, Debt, Party mood, Mana). They must suit any character of this world, not one specific person.
For each stat provide:
- "name": short (1-2 words)
- "desc": one sentence telling a Game Master what raises and lowers it in this world
- "color": one of [${validColors.join(', ')}]
- "value": a fitting starting value 0-100
- "dynamicColor": true if higher is better (health-like), false otherwise
${t('ai_names_lang')}
Output ONLY valid JSON: { "stats": [ {"name":"","desc":"","color":"red","value":100,"dynamicColor":true} ] } with exactly 4 entries.`
            : `You are an RPG systems designer. Based on the character below, invent EXACTLY 4 status stats that best fit their nature, role and personality. Mix physical, emotional and relational stats where it makes sense.
For each stat provide:
- "name": short (1-2 words)
- "desc": one sentence telling a Game Master what raises and lowers it
- "color": one of [${validColors.join(', ')}]
- "value": a starting value 0-100 that fits the character right now
- "dynamicColor": true if higher is better (health-like), false otherwise
${t('ai_names_lang')}
Output ONLY valid JSON: { "stats": [ {"name":"","desc":"","color":"red","value":100,"dynamicColor":true} ] } with exactly 4 entries.`;

        const result = await callStatsAI(sys, `${opts.world ? 'World / RP card' : 'Character'}:\n${card}`);
        let stats = Array.isArray(result?.stats) ? result.stats : [];
        stats = stats.slice(0, 4).map(s => {
            let v = Number(s.value);
            if (!isFinite(v)) v = 100;
            const nm = aiName(s.name, null, 40);
            if (!nm) return null;                       // junk entry from the model — drop it
            return {
                name: nm,
                desc: aiName(s.desc, '', 200) || '',
                color: validColors.includes(s.color) ? s.color : 'blue',
                value: Math.max(0, Math.min(100, Math.round(v))),
                dynamicColor: !!s.dynamicColor
            };
        }).filter(Boolean);
        if (stats.length === 0) throw new Error("no stats returned");

        const profile = getProfile(charName);
        profile.stats = stats;
        profile.summary = t('condition_stable');
        profile.msgCount = 0;
        saveSettings();
        sbHooks.renderDynamicStats();
        sbHooks.updateContextInjection();
        toastr.success(t('toast_gen_done'));
    } catch (e) { console.error("Stat generation failed:", e); toastr.error(/no stats in the answer/.test(String(e && e.message)) ? `${t('toast_gen_fail')} ${t('toast_gen_why')}` : t('toast_gen_fail')); }
}


export async function calculateNewStats(historyText, charName, onSlow) {
    if (!apiKey()) throw new Error("API key is not set!");
    const profile = getProfile(charName);
    // the Character tab's question rides along in this same request (nothing when it is off)
    let bodyAsk = '';
    try { bodyAsk = engines.body.statusAsk(charName) || ''; } catch (e) { bodyAsk = ''; }

    let statsRules = "";
    let currentValuesJSON = {};

    profile.stats.forEach(stat => {
        if (stat.link) return;                 // linked stats come live from Vitals — no tokens, no drift
        statsRules += `- "${stat.name}": (0 to 100). ${stat.desc}\n`;
        currentValuesJSON[stat.name] = stat.value;
    });

    const systemPrompt = `You are a strict RPG Game Master calculator. 
Update the character's (${charName}) stats based on the story events. All stats are 0 to 100.

Active Stats and rules:
${statsRules}

Current Stats:
${JSON.stringify(currentValuesJSON)}

RULES:
1. Analyze events. Change stats if damage, rest, food, or stress occurred.
2. Also account for EMOTIONAL, SOCIAL and INTIMATE events (affection, trust, arousal, fear, tension) whenever such stats exist — move those stats accordingly.
3. If nothing relevant happened, slightly decrease energy/satiety over time.
4. Write a brief 1-sentence summary of ${charName}'s physical and emotional state. ${t('ai_summary_lang')}
5. Output ONLY valid JSON. Keep the stat keys EXACTLY as given above.${bodyAsk}

Format:
{
  "stats": { "Stat1": 95, "Stat2": 80 },
  "summary": "Short description."${bodyAsk ? `,
  "body": { "ate": false, "drank": false, "slept": false, "new_ailments": [], "healed": [], "got_from_player": [], "gave_to_player": [] }` : ''}
}`;

    let endpointUrl = (apiUrl() || 'https://openrouter.ai/api/v1').replace(/\/$/, '') + '/chat/completions';

    for (let i = 0; i < 2; i++) {
        // A request that never comes back used to leave the panel on "Analyzing..."
        // forever: there was no timeout anywhere on this path, and the catch below
        // can only report a request that actually finished. An abort turns a hang
        // into an ordinary error the panel already knows how to draw.
        // How long: 45 s used to cover everything — but a local model answers the suite one request at a time,
        // after the tavern's own reply, so this one often waited its turn longer than that and was given up on
        // while the model was about to write it (the answer then came with nobody listening), sent again (one
        // more in the line) and failed. A local server now gets 5 minutes, a remote one 2.
        // (2.0.3) The answer was still thrown away: a local server keeps writing after the page gives up (its
        // console shows the whole answer), the reading never came, and only a second press by hand put it in.
        // Now the deadline does not give up — it only says the model is slow and offers to read again; the answer
        // is put in whenever it comes. Only a request that is surely dead (30 min local, 5 min remote) is dropped.
        const ctl = new AbortController();
        const local = isLocalEndpoint(endpointUrl);
        const slow = setTimeout(() => { try { if (typeof onSlow === 'function') onSlow(); } catch (e) { /* only a note */ } }, local ? 300000 : 120000);
        const bell = setTimeout(() => ctl.abort(), local ? 1800000 : 300000);
        try {
            const response = await fetch(endpointUrl, {
                method: 'POST',
                signal: ctl.signal,
                headers: { 'Authorization': `Bearer ${apiKey().trim()}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: apiModel(),
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: `Story:\n${historyText}\n\nOutput JSON:` }
                    ],
                    temperature: settings.temperature,
                    ...(wantsStrictJson(endpointUrl) ? { response_format: { type: "json_object" } } : {})
                })
            });

            if (response.status === 429 && i === 0) {
                await new Promise(r => setTimeout(r, 2000)); continue;
            }
            if (!response.ok) {
                let detail = '';
                try { detail = (await response.json())?.error?.message || ''; } catch (e) {}
                throw new Error(`HTTP ${response.status} ${detail}`.trim());
            }

            const data = await response.json();
            if (!data || !data.choices || !data.choices[0]) {
                throw new Error("Unexpected AI response");
            }
            const content = modelAnswerText(data);
            return looseJson(content);   // a code fence or a trailing comma is not a failed update
        } catch (e) {
            if (e && e.name === 'AbortError') throw new Error('timeout');   // it is still being written there: never sent twice
            if (i === 1) throw e;
        } finally { clearTimeout(bell); clearTimeout(slow); }
    }
}
