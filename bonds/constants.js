export const MODULE_NAME = 'tavern_bonds_engine';
export const KEY_PROFILE = 'tbe_profile';   // who she is + where the relationship stands
export const KEY_VERDICT = 'tbe_verdict';   // what just happened (check result / initiative / conflict)
export const KEY_PROSE = 'tbe_prose';       // writing guard, injected last

export const defaultSettings = {
    enabled: false,
    baseUrl: '',                 // empty means: inherit a whole set from a sibling module
    apiKey: '',
    model: '',                   // empty means: take the RPG Engine's, or fall back to gemma
    temperature: 0.2,            // classification wants determinism, not flair
    language: 'en',
    injectDepth: 1,              // depth of the profile block; verdict always lands at 0
    inChat: false,               // off: the profile, verdict and prose guard go to the top of the prompt, as always; on: into the chat (profile at its depth, the rest at 0)
    autoProfile: true,           // build traits from the character card on first meeting
    classify: true,              // read player intent with the secondary model
    proseGuard: true,            // inject the NATURAL HUMAN PROSE rules
    intimacy: true,              // enable the physical-contact act family
    initiative: true,            // let partners act on their own
    initiativeRate: 100,         // percent multiplier on initiative chance
    initFemale: 100,             // per-gender trim on top, for authors who want it
    initMale: 100,
    difficulty: 100,             // percent multiplier on every DC
    pace: 100,                   // percent multiplier on how fast the relationship grows
    gmMode: false,
    debug: false,
    promptEvents: 2,             // how many remembered events reach the prompt
    defaultGender: 'f',          // used only when the card gives no pronouns to go on
    demotion: false,             // off by default: stages only ever went up before
    courtship: false,            // the wooing mode: warm gestures, not just moves
    courtshipRate: 180,          // percent multiplier on initiative while wooing
    charProse: false,            // OFF by default: read what the partner DID in their own reply
    charProseWeight: 40,         // percent of a full win credited for it — 40 matches the initiative echo
    pauseWhenSolo: true,         // stand still while the Map engine has the player wandering alone
    autoRoster: false,           // open a page for every card in the chat, not only for whoever speaks
    chatStates: {},
    chatStamps: {}
};


export const KEY_SOURCES = ['tavern_rpg_engine', 'rpg_status_bar', 'tavern_bonds_engine', 'rpg_phone', 'rpg_diary', 'rpg_map_engine', 'rpg_map', 'rpg_dungeons', 'rpg_codex', 'tavern_doors'];
export const FALLBACK_URL = 'https://openrouter.ai/api/v1';

export const TRAITS = ['dominance', 'confidence', 'shyness', 'patience', 'curiosity', 'stability', 'impulse', 'propriety'];

export const ARCHETYPES = {
    pragmatist: { dominance: 60, confidence: 65, shyness: 35, patience: 55, curiosity: 45, stability: 70, impulse: 30, propriety: 60 },
    romantic: { dominance: 40, confidence: 45, shyness: 55, patience: 60, curiosity: 65, stability: 45, impulse: 60, propriety: 45 },
    firebrand: { dominance: 75, confidence: 75, shyness: 20, patience: 25, curiosity: 60, stability: 35, impulse: 80, propriety: 25 },
    wallflower: { dominance: 25, confidence: 30, shyness: 80, patience: 65, curiosity: 55, stability: 50, impulse: 25, propriety: 70 },
    guardian: { dominance: 65, confidence: 70, shyness: 30, patience: 75, curiosity: 40, stability: 80, impulse: 25, propriety: 65 },
    wanderer: { dominance: 45, confidence: 60, shyness: 35, patience: 40, curiosity: 85, stability: 55, impulse: 70, propriety: 25 },
    ice: { dominance: 60, confidence: 65, shyness: 60, patience: 70, curiosity: 35, stability: 75, impulse: 20, propriety: 80 },
    brat: { dominance: 55, confidence: 50, shyness: 30, patience: 20, curiosity: 70, stability: 30, impulse: 75, propriety: 30 },
    scholar: { dominance: 35, confidence: 55, shyness: 55, patience: 80, curiosity: 95, stability: 65, impulse: 20, propriety: 70 },
    soldier: { dominance: 80, confidence: 80, shyness: 55, patience: 55, curiosity: 20, stability: 90, impulse: 20, propriety: 75 },
    nurturer: { dominance: 30, confidence: 55, shyness: 40, patience: 90, curiosity: 45, stability: 75, impulse: 30, propriety: 55 },
    perfectionist: { dominance: 60, confidence: 70, shyness: 45, patience: 25, curiosity: 50, stability: 55, impulse: 15, propriety: 85 },
    dreamer: { dominance: 25, confidence: 35, shyness: 60, patience: 55, curiosity: 90, stability: 35, impulse: 70, propriety: 40 },
    innocent: { dominance: 20, confidence: 30, shyness: 75, patience: 70, curiosity: 80, stability: 55, impulse: 40, propriety: 90 },
    seductress: { dominance: 75, confidence: 85, shyness: 10, patience: 55, curiosity: 55, stability: 65, impulse: 65, propriety: 15 },
    waif: { dominance: 15, confidence: 25, shyness: 85, patience: 60, curiosity: 50, stability: 25, impulse: 45, propriety: 60 },
    schemer: { dominance: 65, confidence: 75, shyness: 35, patience: 85, curiosity: 70, stability: 70, impulse: 20, propriety: 40 },
    zealot: { dominance: 70, confidence: 85, shyness: 30, patience: 35, curiosity: 25, stability: 50, impulse: 60, propriety: 80 },
    drifter: { dominance: 30, confidence: 45, shyness: 45, patience: 35, curiosity: 80, stability: 25, impulse: 75, propriety: 15 },
    devotee: { dominance: 20, confidence: 40, shyness: 55, patience: 80, curiosity: 40, stability: 60, impulse: 45, propriety: 65 }
};

/* The order the GM picker lists them in — read from the table above rather than
   written out a second time, so a new archetype shows up in the list simply by
   existing. */
export const ARCH_ORDER = Object.keys(ARCHETYPES);

export const TRAIT_WORDS = {
    en: {
        dominance: ['defers to others', 'used to giving orders'],
        confidence: ['unsure of {self}', 'self-assured'],
        shyness: ['forward, unembarrassed', 'shy, slow to open up'],
        patience: ['impatient', 'patient'],
        curiosity: ['incurious, set in {his} ways', 'endlessly curious'],
        stability: ['volatile, takes things hard', 'even-tempered'],
        impulse: ['deliberate, thinks first', 'impulsive'],
        propriety: ['careless about propriety', 'proper, keeps things decent']
    },
    ru: {
        dominance: ['уступает другим', 'привык{|ла} командовать'],
        confidence: ['не уверен{|а} в себе', 'уверен{|а} в себе'],
        shyness: ['раскованн{ый|ая}, не смущается', 'застенчив{|а}, раскрывается медленно'],
        patience: ['нетерпелив{|а}', 'терпелив{|а}'],
        curiosity: ['нелюбопытн{ый|ая}, живёт по накатанной', 'до всего любопыт{ен|на}'],
        stability: ['вспыльчив{|а}, всё принимает близко', 'ровн{ый|ая}, трудно вывести'],
        impulse: ['сначала думает, потом делает', 'импульсив{ен|на}'],
        propriety: ['плевать на приличия', 'блюдёт приличия']
    }
};


export const DISPS = ['trust', 'comfort', 'attraction', 'respect', 'affection'];


export const DISP_WORDS = {
    en: {
        trust: ['guarded', 'trusting'],
        comfort: ['tense', 'at ease'],
        attraction: ['unmoved', 'strongly drawn'],
        respect: ['dismissive', 'respectful'],
        affection: ['indifferent', 'attached']
    },
    ru: {
        trust: ['держит дистанцию', 'доверяет'],
        comfort: ['напряж{ён|ена} рядом', '{ему|ей} рядом спокойно'],
        attraction: ['равнодуш{ен|на}', '{его|её} тянет'],
        respect: ['невысокого мнения', 'уважает'],
        affection: ['{ему|ей} всё равно', 'привязан{|а}']
    }
};

// What one partner thinks of another. Nobody is told about anyone they have never
// shared a scene with: regard only moves when they were both present for something.
export const VIEW_WORDS = {
    en: [[-101, -60, '{other} is someone {he} cannot stand'], [-60, -25, '{other} is someone {he} is jealous of'],
         [25, 60, '{other} is someone {he} gets on with'], [60, 101, '{other} is someone {he} is close to']],
    // Names are inserted as-is and Russian would need them declined, so each phrase is
    // built with the other person as the subject, where the nominative is correct.
    ru: [[-101, -60, '{other} {ему|ей} поперёк горла'], [-60, -25, '{other} {ему|ей} мешает'],
         [25, 60, '{other} {ему|ей} по душе'], [60, 101, '{other} {ему|ей} по-настоящему дорог[|а]']]
};


export const MOOD_WORDS = {
    en: [[0, 20, 'wretched'], [20, 38, 'low'], [38, 62, 'level'], [62, 82, 'in good spirits'], [82, 101, 'radiant']],
    ru: [[0, 20, 'разбит{|а}'], [20, 38, 'подавлен{|а}'], [38, 62, 'ровно'], [62, 82, 'в духе'], [82, 101, 'сияет']]
};

export const ACTS = {
    flirt: { base: 11, kind: 'social' },
    persuade: { base: 12, kind: 'social' },
    apologize: { base: 10, kind: 'social' },
    confess: { base: 16, kind: 'social', milestone: 'confession' },
    propose: { base: 18, kind: 'social', milestone: 'marriage' },
    reassure: { base: 11, kind: 'social' },
    boundary: { base: 16, kind: 'social', hostile: true },
    touch: { base: 8, kind: 'intimacy', tier: 1 },
    hold: { base: 11, kind: 'intimacy', tier: 2 },
    kiss: { base: 14, kind: 'intimacy', tier: 3 },
    heated: { base: 17, kind: 'intimacy', tier: 4 },
    sex: { base: 19, kind: 'intimacy', tier: 5, milestone: 'first_sex' }
};

// ============================================================
// STAGES — the romantic ladder plus the intimate branch. Every gate is a
// threshold test, and the ones that mark a decision need a story milestone too:
// you cannot arithmetic your way into being someone's girlfriend.
// ============================================================
export const STAGE_ORDER = ['stranger', 'acquaintance', 'friend', 'close_friend', 'crush', 'dating', 'girlfriend', 'partner', 'wife'];
export const GATES = [
    { to: 'acquaintance', from: ['stranger'], need: { affection: 12 } },
    { to: 'friend', from: ['acquaintance'], need: { affection: 30, trust: 25 } },
    { to: 'close_friend', from: ['friend'], need: { affection: 45, trust: 45, comfort: 40 } },
    { to: 'crush', from: ['close_friend'], need: { affection: 55, attraction: 50 } },
    { to: 'dating', from: ['crush', 'fwb', 'stable'], need: { affection: 55, attraction: 55 }, milestone: 'confession' },
    { to: 'girlfriend', from: ['dating'], need: { affection: 55, trust: 55, comfort: 50 } },
    { to: 'partner', from: ['girlfriend'], need: { affection: 70, trust: 70, respect: 65 } },
    { to: 'wife', from: ['partner'], need: { affection: 75, trust: 75 }, milestone: 'marriage' },
    { to: 'fwb', from: ['friend', 'close_friend'], need: { attraction: 55, comfort: 50 }, milestone: 'first_sex' },
    { to: 'stable', from: ['fwb'], need: { attraction: 65, comfort: 60, trust: 50 } }
];
// How much the standing itself smooths the way. Social checks barely care;
// physical ones care a great deal, which is what keeps a kiss from a stranger hard
// and a kiss from a wife trivial without ever forbidding either.
export const STAGE_SOCIAL = { stranger: 0, acquaintance: 0.5, friend: 1, close_friend: 1.5, crush: 2, dating: 2.5, girlfriend: 3, partner: 3.5, wife: 4, fwb: 1.5, stable: 2 };
export const STAGE_PHYS = { stranger: 0, acquaintance: 1, friend: 2, close_friend: 3, crush: 4, dating: 5, girlfriend: 6, partner: 7, wife: 8, fwb: 6, stable: 7 };

export const STATE_TTL_MS = 60 * 24 * 60 * 60 * 1000;

export const CARD_BUDGET = 8000;

export const SOCIAL_W = {
    flirt: { attraction: .55, affection: .30, comfort: .15 },
    persuade: { respect: .50, trust: .30, affection: .20 },
    apologize: { respect: .40, trust: .40, affection: .20 },
    confess: { affection: .60, attraction: .40 },
    propose: { affection: .50, trust: .30, respect: .20 },
    reassure: { trust: .55, comfort: .25, affection: .20 },
    boundary: { comfort: .50, trust: .30, attraction: .20 }
};
export const SOCIAL_DIV = { flirt: 7, persuade: 7, apologize: 7, confess: 6, propose: 9, reassure: 6, boundary: 14 };
export const PHYS_W = { attraction: .45, comfort: .30, trust: .25 };

export const EFFECTS = {
    flirt: { win: { attraction: 4, affection: 2, comfort: 1, mood: 5, excitement: 7, arousal: 4 }, lose: { comfort: -2, mood: -3, excitement: -3 } },
    persuade: { win: { respect: 3, trust: 2, mood: 2 }, lose: { respect: -2, mood: -2 } },
    apologize: { win: { trust: 5, comfort: 4, affection: 2, mood: 8 }, lose: { respect: -3, mood: -4 } },
    confess: { win: { affection: 9, attraction: 5, trust: 4, mood: 14, excitement: 12 }, lose: { comfort: -6, affection: -3, mood: -10 } },
    propose: { win: { affection: 12, trust: 8, respect: 5, mood: 18, excitement: 16 }, lose: { comfort: -7, affection: -5, respect: -3, mood: -14 } },
    reassure: { win: { trust: 5, comfort: 4, mood: 7 }, lose: { trust: -3, mood: -5 } },
    boundary: { win: { attraction: 3, excitement: 5, arousal: 5, respect: -1 }, lose: { comfort: -7, trust: -5, respect: -4, attraction: -2, affection: -3, mood: -10 } },
    touch: { win: { comfort: 3, attraction: 2, arousal: 3 }, lose: { comfort: -3, mood: -2 } },
    hold: { win: { comfort: 4, trust: 2, attraction: 3, affection: 2, arousal: 6 }, lose: { comfort: -4, mood: -3 } },
    kiss: { win: { attraction: 7, affection: 4, comfort: 2, trust: 1, arousal: 12, excitement: 10, mood: 8 }, lose: { comfort: -6, trust: -2, affection: -1, mood: -7 } },
    heated: { win: { attraction: 8, arousal: 18, excitement: 12, comfort: 3 }, lose: { comfort: -8, trust: -4, affection: -2, mood: -9 } },
    sex: { win: { attraction: 10, affection: 6, comfort: 6, trust: 3, arousal: 25, excitement: 15, mood: 12 }, lose: { comfort: -9, trust: -6, affection: -3, attraction: -2, mood: -12 } }
};

export const RES_SCALE = { crit_success: 1.5, strong_success: 1.2, success: 1, fail: 1, hard_fail: 1.5, crit_fail: 2 };

export const CONFLICT_STYLE = {
    en: {
        head_on: 'confronts {user} head-on and does not back down',
        cold: 'goes cold and withdraws rather than shout',
        fast: 'escalates fast — this gets loud in two lines',
        creep: 'drags in old grievances that have nothing to do with tonight',
        flat: 'is short with {user} and keeps the door half-closed'
    },
    ru: {
        head_on: 'идёт в лоб и не отступает',
        cold: 'замыкается и холодеет, а не кричит',
        fast: 'заводится мгновенно — через две реплики будет крик',
        creep: 'тянет в спор старые обиды, к сегодняшнему не относящиеся',
        flat: 'отвечает коротко и держит дверь полуприкрытой'
    }
};

export const MILESTONES = ['confession', 'first_sex', 'marriage'];

export const INIT_STAGE_CURVE = {
    flirt: (c) => 1.90 - c * 0.20,
    plan: (c) => 1.05 - c * 0.02,
    // A confession belongs to the middle of the arc: too early it is absurd, and once
    // you are married there is nothing left to confess.
    confess: (c) => 0.20 + c * 0.30 - Math.max(0, c - 5) * 0.66,
    propose: (c) => 0.40 + c * 0.16,
    touch: (c) => 0.95 + c * 0.05,
    kiss: (c) => 0.28 + c * 0.19,
    heated: (c) => 0.09 + c * 0.25,
    sex: (c) => 0.04 + c * 0.29,
    confront: (c) => 0.55 + c * 0.08,
    mend: (c) => 0.90 + c * 0.04,
    // Wooing has its own arc. Compliments belong to the beginning, invitations to the
    // middle, and being remembered to the part where there is something to remember.
    compliment: (c) => 1.70 - c * 0.09,
    gift: (c) => 0.75 + c * 0.07,
    date: (c) => 0.45 + c * 0.20 - Math.max(0, c - 6) * 0.30,
    remember: (c) => 0.40 + c * 0.14,
    offer: (c) => 0.05 + c * 0.24
};

// And who she is decides what kind of move she reaches for at all. A brazen impulsive
// character escalates physically; a proper, patient one suggests going somewhere
// together. These ranges are deliberately wide — a personality that barely tilts the
// odds is not a personality the player will ever notice.
export const INIT_TRAIT_CURVE = {
    flirt: (t) => 0.45 + t.confidence / 130 + (100 - t.shyness) / 180,
    plan: (t) => 1.15 + t.curiosity / 240 + t.patience / 260 - t.impulse / 300,
    confess: (t) => 0.15 + t.confidence / 110 + (100 - t.shyness) / 160,
    propose: (t) => 0.45 + t.confidence / 170 + t.stability / 220,
    touch: (t) => 0.70 + t.impulse / 130 + (100 - t.propriety) / 260,
    kiss: (t) => 0.40 + t.impulse / 100 + (100 - t.propriety) / 190,
    heated: (t) => 0.25 + t.impulse / 80 + (100 - t.propriety) / 140,
    sex: (t) => 0.20 + t.impulse / 70 + (100 - t.propriety) / 120,
    confront: (t) => 0.40 + t.dominance / 120 + (100 - t.patience) / 200,
    // Coming back after storming off is a patient, even-tempered thing to do. Pride
    // works against it: the more used to being obeyed she is, the longer she stays gone.
    mend: (t) => 0.25 + t.patience / 110 + t.stability / 140 - t.dominance / 220,
    compliment: (t) => 0.45 + t.confidence / 130 + (100 - t.shyness) / 200,
    gift: (t) => 0.50 + t.patience / 150 + t.stability / 180 + (100 - t.dominance) / 260,
    date: (t) => 0.40 + t.confidence / 140 + t.curiosity / 200,
    remember: (t) => 0.35 + t.patience / 130 + t.curiosity / 180 + t.stability / 220,
    offer: (t) => 0.30 + t.confidence / 130 + (100 - t.propriety) / 200
};


export const TIER_LADDER = ['touch', 'hold', 'kiss', 'heated', 'sex'];

export const PROSE_WARM = {
    compliment: { mood: 4, attraction: 1 },
    gift: { mood: 6, affection: 2, comfort: 1 },
    plan: { mood: 3, excitement: 3, comfort: 1 },
    remember: { trust: 2, comfort: 2, mood: 4 }
};

// What the second slot is allowed to be. Physical acts are deliberately absent:
// two rungs of the ladder in one reply would be exactly the escalation the tier
// gate exists to stop. Payouts are the same tables the rest of the engine uses.
export const PROSE_SECOND = Object.assign({}, PROSE_WARM, {
    reassure: EFFECTS.reassure.win,
    apologize: EFFECTS.apologize.win,
    persuade: EFFECTS.persuade.win,
    flirt: EFFECTS.flirt.win
});


export const MAP_MODULE = 'rpg_map_engine';

export const ROSTER_MAX = 6;

export const BTN_BOX = 'rpg-buttons-container';
