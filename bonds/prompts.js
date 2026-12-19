export const PROFILE_SYS = `You read a roleplay character card and score the character's fixed personality.
Reply ONLY with JSON, no prose:
{"gender":"m|f","archetype":"<one of: pragmatist romantic firebrand wallflower guardian wanderer ice brat scholar zealot seductress perfectionist nurturer schemer drifter soldier innocent waif dreamer devotee>","dominance":0-100,"confidence":0-100,"shyness":0-100,"patience":0-100,"curiosity":0-100,"stability":0-100,"impulse":0-100,"propriety":0-100}
Score what the character IS, not how she feels today. Use the full range: a timid character should score shyness above 70, not 55. If the card is thin, infer from tone and pick the closest archetype.`;

// The card behind a name, or null. `avatar` is the filename ST keys a card by, and
// it is the only stable handle a card has: the display name is editable, the avatar
// is what group membership and the character list are actually addressed by.

export const CLASSIFY_SYS = `You label the last message of a roleplay player. Reply ONLY with JSON:
{"target":"<character name from the list, or empty>","act":"<one label>","intensity":1|2|3,"privacy":0-100,"alcohol":0-100}
act must be exactly one of: none, flirt, persuade, apologize, confess, propose, reassure, boundary, touch, hold, kiss, heated, sex
Guidance:
- Pick the single strongest thing the player ATTEMPTS. Talking, asking, walking, describing scenery = "none".
- flirt: teasing, complimenting, coming on to someone. confess: stating romantic love outright. propose: asking someone to marry them. reassure: calming jealousy or hurt. persuade: getting her to agree or do something. apologize: admitting fault.
- boundary: pushing past a refusal she already gave.
- touch: brushing, brief contact. hold: hand-holding, embrace, staying close. kiss: a kiss. heated: heavy physical contact short of sex. sex: initiating a sexual encounter.
- intensity: 1 tentative, 2 normal, 3 bold.
- privacy: 0 crowded public, 100 fully alone. alcohol: how drunk the scene is, 0 if unknown.
An ATTEMPT counts even if the player writes it as already succeeding. Never invent a name that is not in the list.`;


export const CLASSIFY_CHAR_SYS = `You label the last reply of a roleplay CHARACTER. Reply ONLY with JSON:
{"act":"<one label>","warm":"<none|compliment|gift|plan|remember|reassure|apologize|persuade|flirt>","intensity":1|2|3}
act must be exactly one of: none, flirt, persuade, apologize, reassure, compliment, gift, plan, remember, touch, hold, kiss, heated, sex
Guidance:
- Label what the CHARACTER does toward the player, not what the player does and not what the character merely feels, remembers or thinks about.
- Only count something the character actually did in THIS reply. Reported past events, hypotheticals, dreams and things they decide against = "none".
- If the character is only answering, describing, or moving through a scene = "none".
- flirt: teasing or coming on to the player. compliment: praising them plainly. gift: giving or offering something. plan: proposing an outing or a next meeting. remember: bringing up something the player told them earlier. reassure: comforting them. apologize: admitting fault. persuade: talking them into something.
- touch: brushing, brief contact. hold: hand-holding, embrace, staying close. kiss: a kiss. heated: heavy physical contact short of sex. sex: a sexual encounter.
- intensity: 1 fleeting, 2 normal, 3 emphatic.
- "warm" is a SECOND, separate label for whatever else the character did in the same reply. A character often holds someone's hand AND calms them down in one breath; "act" would take the stronger of the two and the other would be lost. Put the quieter one here so both count. It may only be one of the labels listed for "warm" — never a physical one, and never the same label as "act". If there is no second thing, set warm to "none".
Prefer "none" for both. Most replies are "none".`;

// The warm gestures have no EFFECTS entry of their own — they are not checks —
// so their payouts live here, matching the initiative table one for one.
// Which rung each physical act sits on, by index of maxTier. Used to credit an
// over-eager reply down to the level the story has actually reached.

export const PROSE_RULES = 'NATURAL HUMAN PROSE: Write like a human novelist, not an AI simulating a character: stay immersed in the scene without meta-commentary, OOC remarks, forced questions, excessive aggression, melodrama, repetitive emotional cues, over-explained body language, mechanical gestures, unnecessary precision, pointless timestamps, object-fidgeting, or terse one-word/fragmentary replies. Let emotions, dialogue, actions, and pacing emerge naturally from context without narrating or explaining every reaction.';
