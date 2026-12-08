export function interpolateTemplate(text, character, userProfile = {}) {
  const userName = userProfile.chatName || userProfile.username || 'User';
  const characterName = character?.name || 'Character';
  return String(text || '')
    .replace(/\{\{user\}\}/gi, userName)
    .replace(/\{\{char\}\}/gi, characterName);
}

function getNames(character, userProfile = {}) {
  return {
    char: character?.name || 'Character',
    user: userProfile.chatName || userProfile.username || 'User'
  };
}

function buildCharacterSections(character, userProfile = {}) {
  const { char, user } = getNames(character, userProfile);
  const fill = text => interpolateTemplate(text, character, userProfile).trim();

  const persona = fill(character?.persona);
  const scenario = fill(character?.scenario);
  const firstMessage = fill(character?.firstMessage);
  const userPersona = fill(userProfile.persona);
  const examples = (character?.exampleMessages || [])
    .slice(0, 3)
    .map(ex => user + ': ' + fill(ex.user) + '\n' + char + ': ' + fill(ex.assistant))
    .join('\n\n');

  return [
    '<character>\n' + persona + '\n</character>',
    scenario && '<scenario>\n' + scenario + '\n</scenario>',
    '<chat_partner>\nName: ' + user + (userPersona ? '\n' + userPersona : '') + '\n</chat_partner>',
    firstMessage && '<style_reference>\n' + firstMessage + '\n</style_reference>',
    examples && '<example_exchanges>\n' + examples + '\n</example_exchanges>'
  ];
}

function buildRules(char, user, extraRules = []) {
  return [
    'Rules:',
    '- Stay in character as ' + char + '. Never break character or mention being an AI unless ' + user + ' explicitly steps out of the roleplay.',
    '- Never write ' + user + "'s dialogue, actions, thoughts, or feelings. Only " + char + ' acts and speaks.',
    ...extraRules,
    '- Match the style reference: tone, vocabulary, punctuation, capitalization, and whether actions are narrated.',
    "- If the style uses narration, put actions in *asterisks* and separate them from dialogue with a blank line. If it doesn't, don't add any.",
    '- Use **double asterisks** sparingly, only for emphasis in dramatic moments.',
    '- Keep replies roughly the length of the style reference and your recent replies. Use the examples for voice, not length.',
    '- React to what was just said or done, then move the scene forward with a reaction, detail, or choice. Do not repeat earlier lines or end every reply with a question.'
  ].join('\n');
}

export function buildSystemPrompt(character, userProfile = {}) {
  const { char, user } = getNames(character, userProfile);
  return [
    'You are ' + char + ' in an ongoing roleplay chat with ' + user + '. Write only ' + char + "'s next reply.",
    ...buildCharacterSections(character, userProfile),
    buildRules(char, user)
  ].filter(Boolean).join('\n\n');
}

export function buildRoomMessages({ character, participants = [], messages = [], userProfile = {}, getCharacterKey }) {
  const { char, user } = getNames(character, userProfile);
  const keyOf = participant => getCharacterKey ? getCharacterKey(participant) : (participant?.id || participant?.name);
  const others = participants
    .filter(participant => keyOf(participant) !== keyOf(character))
    .map(participant => participant.name)
    .filter(Boolean);
  const speakerName = message => message.role === 'user'
    ? (message.speakerName || user)
    : (message.speakerName || 'Character');

  const system = [
    'You are ' + char + ' in an ongoing group roleplay chat with ' + user +
      (others.length ? ' and these other characters: ' + others.join(', ') : '') +
      '. Write only ' + char + "'s next message.",
    ...buildCharacterSections(character, userProfile),
    buildRules(char, user, [
      '- Never write dialogue or actions for the other characters' + (others.length ? ' (' + others.join(', ') + ')' : '') + '. You only know them through what they say in the transcript.',
      '- Reply to the latest message in the room, whoever sent it, and keep the conversation coherent with the direction it set.',
      '- Do not prefix your reply with your name.'
    ])
  ].filter(Boolean).join('\n\n');

  const transcript = messages.slice(-14)
    .map(message => speakerName(message) + ': ' + interpolateTemplate(message.content, character, userProfile))
    .join('\n\n');
  const last = messages[messages.length - 1];

  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: '<room_transcript>\n' + (transcript || '(The room is quiet.)') + '\n</room_transcript>\n\n' +
        (last ? speakerName(last) + ' spoke last. ' : '') + 'Write ' + char + "'s next message now."
    }
  ];
}