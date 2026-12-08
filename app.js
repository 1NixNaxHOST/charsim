import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

let promptLayer = null;
try {
  promptLayer = await import('./prompts.js');
} catch (error) {
  console.error('Prompt layer could not be loaded:', error);
}

const { buildSystemPrompt, buildRoomMessages, interpolateTemplate } = promptLayer || {};

const el = React.createElement;

const uploadImage = async (file) => {
  const wsUpload = window.websim && typeof window.websim.upload === 'function';
  if (wsUpload) {
    try {
      return await window.websim.upload(file);
    } catch (e) {
      console.warn('websim.upload failed, falling back to backend upload:', e);
    }
  }
  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file
  });
  if (!res.ok) {
    let message = 'Upload failed';
    try {
      const body = await res.json();
      if (body && body.error) message = body.error;
    } catch (e) {}
    throw new Error(message);
  }
  const data = await res.json();
  return data.url;
};
const CHAT_HISTORY_STORAGE_KEY = 'cs2-chat-history';
const CHAT_SETTINGS_STORAGE_KEY = 'cs2-chat-settings';
const APP_SETTINGS_STORAGE_KEY = 'cs2-app-settings';
const EMPTY_AI_RESPONSE_MESSAGE = 'An error occured while generating a response.';
const ROOMS_STORAGE_KEY = 'cs2-private-rooms';
const USER_PERSONA_STORAGE_KEY = 'cs2-user-persona';
const USER_PERSONAS_STORAGE_KEY = 'cs2-user-personas';
const ACTIVE_PERSONA_STORAGE_KEY = 'cs2-active-persona';
const FALLBACK_AVATAR = 'charsim_placeholder.png';

function getWebsimAvatar(currentUser) {
  if (currentUser && currentUser.avatar_url) return currentUser.avatar_url;
  if (currentUser && currentUser.username) return 'https://images.websim.com/avatar/' + currentUser.username;
  return FALLBACK_AVATAR;
}
const dicebearAvatar = name => 'https://api.dicebear.com/9.x/glass/svg?seed=' + encodeURIComponent(name || 'character');
const FEATURED_COLLECTION = 'featured_character';
const FEATURED_CURATOR_ID = 'b7da609a-93ec-4035-ad12-613b6a618119';
const MAX_FEATURED_CHARACTERS = 3;
const MAX_ROOM_CHARACTERS = 10;
let debugMode = false;
const setDebugMode = (value) => { debugMode = value; };
const isDebugMode = () => debugMode;
const EXPLORE_PREVIEW_SIZE = 4;
const BULLETIN_COLLECTION = 'cs2_bulletin';
const BULLETIN_VOTE_COLLECTION = 'cs2_bulletin_vote';
const CHANGELOG_COLLECTION = 'cs2_changelog';
const USER_PROFILE_COLLECTION = 'cs2_user_profile';

const TAG_OPTIONS = [
  { label: 'Male', emoji: '\u{1F468}' },
  { label: 'Female', emoji: '\u{1F469}' },
  { label: 'Silly', emoji: '\u{1F92A}' },
  { label: 'Serious', emoji: '\u{1F610}' },
  { label: 'Cute', emoji: '\u{1F970}' },
  { label: 'Funny', emoji: '\u{1F602}' },
  { label: 'Mysterious', emoji: '\u{1F575}\uFE0F' },
  { label: 'Hero', emoji: '\u{1F9B8}' },
  { label: 'Villain', emoji: '\u{1F608}' },
  { label: 'Fantasy', emoji: '\u{1F9D9}' },
  { label: 'Sci-Fi', emoji: '\u{1F916}' },
  { label: 'Romantic', emoji: '\u{1F495}' },
  { label: 'Dark', emoji: '\u{1F5A4}' }
];

function loadChatHistory() {
  try {
    const savedHistory = window.localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
    return savedHistory ? JSON.parse(savedHistory) : {};
  } catch (error) {
    console.error('Unable to load chat history:', error);
    return {};
  }
}

function loadRooms() {
  try {
    const savedRooms = window.localStorage.getItem(ROOMS_STORAGE_KEY);
    const parsedRooms = savedRooms ? JSON.parse(savedRooms) : [];
    return Array.isArray(parsedRooms) ? parsedRooms : [];
  } catch (error) {
    console.error('Unable to load rooms:', error);
    return [];
  }
}

function loadUserProfile() {
  try {
    const savedProfile = window.localStorage.getItem(USER_PERSONA_STORAGE_KEY);
    const parsedProfile = savedProfile ? JSON.parse(savedProfile) : null;
    return parsedProfile && typeof parsedProfile === 'object'
      ? parsedProfile
      : { chatName: '', persona: '' };
  } catch (error) {
    console.error('Unable to load user persona:', error);
    return { chatName: '', persona: '' };
  }
}

function getPersonaStorageKey(baseKey, currentUser) {
  return currentUser && currentUser.id ? baseKey + ':' + currentUser.id : baseKey;
}

function loadStoredPersonas(currentUser) {
  try {
    const scopedKey = getPersonaStorageKey(USER_PERSONAS_STORAGE_KEY, currentUser);
    const savedPersonas = window.localStorage.getItem(scopedKey) ||
      (currentUser ? window.localStorage.getItem(USER_PERSONAS_STORAGE_KEY) : null);
    const parsedPersonas = savedPersonas ? JSON.parse(savedPersonas) : [];
    return Array.isArray(parsedPersonas) ? parsedPersonas : [];
  } catch (error) {
    console.error('Unable to load personas:', error);
    return [];
  }
}

function loadActivePersonaId(currentUser) {
  try {
    return window.localStorage.getItem(getPersonaStorageKey(ACTIVE_PERSONA_STORAGE_KEY, currentUser)) ||
      (currentUser ? window.localStorage.getItem(ACTIVE_PERSONA_STORAGE_KEY) : null) ||
      'base';
  } catch (error) {
    return 'base';
  }
}

function makeBasePersona(currentUser, fallback = {}) {
  const username = (currentUser && currentUser.username) || fallback.chatName || 'You';
  return {
    id: currentUser && currentUser.id ? currentUser.id : 'base',
    user_id: currentUser && currentUser.id ? currentUser.id : null,
    name: 'Base persona',
    chatName: fallback.chatName || username,
    persona: fallback.persona || '',
    avatarUrl: currentUser && currentUser.avatar_url ? currentUser.avatar_url : getUserAvatar(username),
    isBase: true
  };
}

function normalizePersona(record, currentUser, fallback = {}) {
  const isBase = Boolean(record && (
    record.is_base === true ||
    record.is_base === 'true' ||
    record.id === (currentUser && currentUser.id) ||
    record.persona_id === 'base'
  ));
  if (isBase) {
    const base = makeBasePersona(currentUser, fallback);
    return {
      ...base,
      id: (currentUser && currentUser.id) || record.id || 'base',
      chatName: record && record.chatName ? record.chatName : base.chatName,
      persona: record && record.persona ? record.persona : base.persona
    };
  }
  return {
    id: record && (record.persona_id || record.id) || 'persona-' + Math.random().toString(36).slice(2, 9),
    user_id: record && record.user_id,
    name: (record && record.name) || 'Untitled persona',
    chatName: (record && (record.chatName || record.chat_name)) || '',
    persona: (record && record.persona) || '',
    avatarUrl: (record && (record.avatar_url || record.avatarUrl)) || getWebsimAvatar(currentUser),
    isBase: false
  };
}

function loadAppSettings() {
  const defaults = { allowChatAttachments: true, theme: 'default' };
  try {
    const savedSettings = window.localStorage.getItem(APP_SETTINGS_STORAGE_KEY);
    const parsedSettings = savedSettings ? JSON.parse(savedSettings) : {};
    return { ...defaults, ...(parsedSettings && typeof parsedSettings === 'object' ? parsedSettings : {}) };
  } catch (error) {
    console.error('Unable to load app settings:', error);
    return defaults;
  }
}

function loadChatSettings() {
  const defaults = {
    useProxy: false,
    proxyUrl: '',
    proxyApiKey: '',
    proxyModel: '',
    customPrompt: ''
  };
  try {
    const savedSettings = window.localStorage.getItem(CHAT_SETTINGS_STORAGE_KEY);
    const parsedSettings = savedSettings ? JSON.parse(savedSettings) : {};
    return { ...defaults, ...(parsedSettings && typeof parsedSettings === 'object' ? parsedSettings : {}) };
  } catch (error) {
    console.error('Unable to load chat settings:', error);
    return defaults;
  }
}

function handleChatComposerKeyDown(event) {
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !(event.nativeEvent && event.nativeEvent.isComposing)
  ) {
    event.preventDefault();
    if (event.currentTarget.form && typeof event.currentTarget.form.requestSubmit === 'function') {
      event.currentTarget.form.requestSubmit();
    }
  }
}

function handleChatComposerInput(event, setValue) {
  const textarea = event.currentTarget;
  const maxHeight = 120;
  setValue(textarea.value);
  textarea.style.height = 'auto';
  textarea.style.height = Math.min(textarea.scrollHeight, maxHeight) + 'px';
  textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
}

function getProxyCompletionContent(body) {
  const choiceContent = body && body.choices && body.choices[0] && body.choices[0].message
    ? body.choices[0].message.content
    : null;
  const content = choiceContent || (body && body.content) || (body && body.output);
  if (Array.isArray(content)) {
    return content.map(part => typeof part === 'string' ? part : (part && (part.text || part.content) || '')).join('');
  }
  return typeof content === 'string' ? content : '';
}

function getProxyThinking(body) {
  const message = body && body.choices && body.choices[0] && body.choices[0].message;
  const value = message && (message.reasoning_content || message.reasoning || message.thinking || message.analysis || message.reasoning_details) ||
    (body && (body.reasoning_content || body.reasoning || body.thinking));
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(part => typeof part === 'string' ? part : (part && (part.text || part.content) || '')).filter(Boolean).join('\n\n');
  return '';
}

function separateInlineThinking(content) {
  let thinking = '';
  const clean = String(content || '').replace(/<(think|thinking|reasoning|analysis)>[\s\S]*?<\/\1>/gi, match => {
    thinking += (thinking ? '\n\n' : '') + match.replace(/^<[^>]+>|<\/[^>]+>$/g, '').trim();
    return '';
  }).replace(/<(?:\|(?:think|thinking|reasoning|analysis)\||\|begin_of_thought\|)[\s\S]*?<(?:\|end\||\|end_of_thought\|)>/gi, match => {
    thinking += (thinking ? '\n\n' : '') + match.replace(/^<(?:\|[^|]+\|)>|<(?:\|end\||\|end_of_thought\|)>$/gi, '').trim();
    return '';
  });
  return { content: clean.trim(), thinking };
}


function getGlobalReplyCount(counts, character) {
  const characterId = character && (character.id || character.name);
  return (characterId && counts && counts[characterId]) || 0;
}

function formatMessageCount(count) {
  const value = Number(count) || 0;
  if (value < 1000) return String(value);
  const abbreviated = (value / 1000).toFixed(1).replace(/\.0$/, '');
  return abbreviated + 'k+';
}

function getCharacterKey(character) {
  return character && (character.id || character.name);
}

function isCharacterDeleted(character) {
  return Boolean(character && (
    character.deleted === true ||
    character.deleted === 'true' ||
    character.deleted === 1
  ));
}

function getRoomTitle(characters) {
  return (characters || []).map(character => character.name).join(' · ');
}

function buildGlobalCounts(records, field = 'count') {
  const map = {};
  (records || []).forEach(record => {
    if (!record || !record.character_id) return;
    const characterId = String(record.character_id);
    map[characterId] = (map[characterId] || 0) + (Number(record[field]) || 0);
  });
  return map;
}

function isCharacterOwner(character, currentUser) {
  return Boolean(
    character &&
    currentUser &&
    (character.user_id === currentUser.id || character.username === currentUser.username)
  );
}

function getCharacterCount(counts, character) {
  const key = getCharacterKey(character);
  return key === null || key === undefined ? 0 : counts[String(key)] || 0;
}

function getActivityTime(record) {
  const value = record && (record.last_chat_at || record.updated_at || record.updatedAt || record.created_at || record.createdAt);
  const timestamp = value ? new Date(value).getTime() : 0;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function getBulletinTheme(theme) {
  return ['success', 'info', 'warning'].includes(theme) ? theme : 'info';
}

function getBulletinType(type) {
  return type === 'poll' ? 'poll' : 'announcement';
}

function getTodayDateInput() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

function getChangelogDateValue(recordOrValue) {
  if (recordOrValue && typeof recordOrValue === 'object') {
    return recordOrValue.date || recordOrValue.changelog_date || recordOrValue.published_date || recordOrValue.created_at;
  }
  return recordOrValue;
}

function getChangelogDateTime(record) {
  const value = getChangelogDateValue(record);
  if (!value) return 0;
  const dateInputMatch = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timestamp = dateInputMatch
    ? new Date(Number(dateInputMatch[1]), Number(dateInputMatch[2]) - 1, Number(dateInputMatch[3])).getTime()
    : new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function formatChangelogDate(value) {
  const rawValue = getChangelogDateValue(value);
  const dateInputMatch = rawValue && String(rawValue).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateInputMatch) return dateInputMatch[3] + '/' + dateInputMatch[2] + '/' + dateInputMatch[1];
  const date = rawValue ? new Date(rawValue) : null;
  if (!date || isNaN(date.getTime())) return 'Undated';
  return String(date.getDate()).padStart(2, '0') + '/' +
    String(date.getMonth() + 1).padStart(2, '0') + '/' +
    date.getFullYear();
}

function buildExploreCollections(characters, globalCounts, chatRecords, conversations) {
  const now = Date.now();
  const oneWeekAgo = now - (7 * 24 * 60 * 60 * 1000);
  const threeDaysAgo = now - (3 * 24 * 60 * 60 * 1000);
  const recentActivityCounts = {};

  (chatRecords || []).forEach(record => {
    const characterId = record && record.character_id;
    if (characterId === null || characterId === undefined) return;
    const activityTime = getActivityTime(record);
    if (activityTime >= threeDaysAgo && activityTime <= now) {
      const key = String(characterId);
      recentActivityCounts[key] = (recentActivityCounts[key] || 0) + (Number(record.count) || 0);
    }
  });

  Object.values(conversations || {}).forEach(conversation => {
    if (!conversation || !conversation.character || (conversation.updatedAt || 0) < threeDaysAgo) return;
    const key = getCharacterKey(conversation.character);
    if (key === null || key === undefined) return;
    const stringKey = String(key);
    recentActivityCounts[stringKey] = Math.max(recentActivityCounts[stringKey] || 0, 1);
  });

  const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
  const byPopular = (a, b) =>
    getCharacterCount(globalCounts, b) - getCharacterCount(globalCounts, a) || byName(a, b);
  const byRecent = (a, b) =>
    new Date(b.created_at || 0) - new Date(a.created_at || 0) || byName(a, b);

  const recentlyCreated = (characters || []).filter(
    character => {
      const created = new Date(character && character.created_at).getTime();
      return Number.isFinite(created) && created >= oneWeekAgo && created <= now;
    }
  );
  const byTrending = (a, b) => {
    const difference = getCharacterCount(globalCounts, b) - getCharacterCount(globalCounts, a);
    return difference || byName(a, b);
  };

  return {
    trending: [...recentlyCreated].sort(byTrending),
    popular: [...(characters || [])].sort(byPopular),
    recent: [...(characters || [])].sort(byRecent)
  };
}

function getUserAvatar(username, avatarUrl) {
  return avatarUrl || (username ? 'https://images.websim.com/avatar/' + username : FALLBACK_AVATAR);
}

function getProfileFromCharacter(character) {
  if (!character || !character.username) return null;
  return {
    id: character.user_id || null,
    username: character.username,
    avatar_url: getUserAvatar(character.username)
  };
}

function formatDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function getCurrentUser() {
  const api = window.websim;
  if (api && typeof api.getCurrentUser === 'function') return api.getCurrentUser().catch(() => null);
  if (api && typeof api.getUser === 'function') return api.getUser().catch(() => null);
  return Promise.resolve(null);
}

async function apiJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Request failed (' + response.status + ')');
  return body;
}

async function loadAppRecords(type, userId) {
  const records = [];
  for (let offset = 0; ; offset += 250) {
    const params = new URLSearchParams({ type, limit: '250', offset: String(offset) });
    if (userId) params.set('user_id', userId);
    const page = await apiJson('/api/app-records?' + params.toString());
    records.push(...(page.records || []));
    if (!page.records || page.records.length < 250) return records;
  }
}

async function saveAppRecord(type, record) {
  return apiJson('/api/app-records', {
    method: 'POST',
    body: JSON.stringify({ type, record })
  });
}

async function removeAppRecord(type, id) {
  const params = new URLSearchParams({ type, id: String(id) });
  return apiJson('/api/app-records?' + params.toString(), { method: 'DELETE' });
}

function useAppRecords(type, userId) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const refresh = useCallback(async () => {
    const records = await loadAppRecords(type, userId);
    setData(records);
    setError(null);
    setLoading(false);
    return records;
  }, [type, userId]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const load = async () => {
      try {
        const records = await loadAppRecords(type, userId);
        if (!active) return;
        setData(records);
        setError(null);
      } catch (loadError) {
        if (active) setError(loadError);
        console.error('Unable to load app records (' + type + '):', loadError);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    const timer = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [type, userId]);
  return { data, loading, error, refresh };
}

async function loadApiCharacters() {
  const characters = [];
  for (let offset = 0; ; offset += 250) {
    const page = await apiJson('/api/characters?limit=250&offset=' + offset);
    characters.push(...(page.characters || []));
    if (!page.characters || page.characters.length < 250) return characters;
  }
}

function makeChatSessionId() {
  return window.crypto && typeof window.crypto.randomUUID === 'function'
    ? window.crypto.randomUUID()
    : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function Icon({ name, size = 20, className = '' }) {
  const paths = {
    home: 'M3 10.8 12 3l9 7.8v8.7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5v-8.7ZM8.5 21v-6.3h7V21',
    compass: 'm12 3 3.2 6.8L22 13l-6.8 3.2L12 23l-3.2-6.8L2 13l6.8-3.2L12 3Z M12 10.3 14.7 13 12 15.7 9.3 13 12 10.3Z',
    sparkles: 'm12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z',
     flag: 'M5 21V4m0 1c4-3 7 3 12 0v9c-5 3-8-3-12 0',
    plus: 'M12 5v14M5 12h14',
    search: 'm20 20-4.2-4.2M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    menu: 'M4 7h16M4 12h16M4 17h16',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    retry: 'M20 11a8 8 0 0 0-14.9-4M4 5v5h5M4 13a8 8 0 0 0 14.9 4M20 19v-5h-5',
    back: 'M19 12H5m6 6-6-6 6-6',
    filter: 'M4 6h16M7 12h10M10 18h4',
    message: 'M20 11.5a7.5 7.5 0 0 1-8 7.5 8.6 8.6 0 0 1-3.2-.6L4 20l1.6-3.7A7.4 7.4 0 0 1 4.5 12 7.5 7.5 0 0 1 12 4.5a7.5 7.5 0 0 1 8 7Z',
    users: 'M16 21v-1.8a3.7 3.7 0 0 0-3.7-3.7H6.7A3.7 3.7 0 0 0 3 19.2V21M9.5 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM16 3.7a4 4 0 0 1 0 7.8M21 21v-1.8a3.7 3.7 0 0 0-2.8-3.6',
    eye: 'M2.5 12s3.3-5 9.5-5 9.5 5 9.5 5-3.3 5-9.5 5-9.5-5-9.5-5ZM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM4 4l16 16',
    lock: 'M6.5 10V7.8a5.5 5.5 0 0 1 11 0V10M5 10h14v10H5V10Z',
    send: 'm21 3-7.2 18-3.4-7.4L3 10.2 21 3ZM10.4 13.6 21 3',
    image: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13ZM7.5 16l3-3 2.2 2.2 1.8-1.8 3 3.1M15.5 8.5h.01',
    user: 'M20 21a8 8 0 0 0-16 0M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    close: 'M6 6l12 12M18 6 6 18',
    trash: 'M4.5 7h15M9 7V4.5h6V7m-8.5 0 .7 12.5h9.6L17.5 7M10 10.5v5.5m4-5.5v5.5',
    more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
    settings: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM4.8 13.4l-1.2.9 1.6 2.8 1.4-.5a7.7 7.7 0 0 0 1.7 1l.2 1.5h3.2l.2-1.5a7.7 7.7 0 0 0 1.7-1l1.4.5 1.6-2.8-1.2-.9a7.8 7.8 0 0 0 0-2.8l1.2-.9-1.6-2.8-1.4.5a7.7 7.7 0 0 0-1.7-1L12 4.9H8.8l-.2 1.5a7.7 7.7 0 0 0-1.7 1l-1.4-.5-1.6 2.8 1.2.9a7.8 7.8 0 0 0 0 2.8Z',
    sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
    megaphone: 'm3 11 18-6v14L3 13v-2ZM3 11v2m4.5 1.5L9 20h3l-2-5.5',
    info: 'M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    document: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 12h6M9 16h6',
    check: 'm5 12 4 4L19 6',
    edit: 'M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3ZM13.5 6.5l3 3',
    copy: 'M8 8V4.5A1.5 1.5 0 0 1 9.5 3h9A1.5 1.5 0 0 1 20 4.5v11a1.5 1.5 0 0 1-1.5 1.5H15M5.5 7h8A1.5 1.5 0 0 1 15 8.5v11a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 4 19.5v-11A1.5 1.5 0 0 1 5.5 7Z',
    calendar: 'M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Zm2 8h3m2 0h3m-8 4h3m2 0h3',
    update: 'M20 11a8 8 0 0 0-14.9-4M4 5v5h5m-5 3a8 8 0 0 0 14.9 4M20 19v-5h-5',
    spinner: 'M12 3a9 9 0 1 0 9 9'
  };
  return el('svg', {
    className: ('icon' + (className ? ' ' + className : '')),
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.8',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true'
  }, el('path', { d: paths[name] || paths.sparkles }));
}

function Avatar({ src, alt, className = '', style }) {
  return el('img', {
    src: src || FALLBACK_AVATAR,
    alt: alt || '',
    className: className,
    style,
    onError: (event) => {
      if (event.currentTarget.src.endsWith(FALLBACK_AVATAR)) return;
      event.currentTarget.src = FALLBACK_AVATAR;
    }
  });
}

function UserLink({ username, avatarUrl, onClick, className = '', showAvatar = true, prefix = '' }) {
  if (!username) return null;
  return el('button', {
    type: 'button',
    className: 'user-link' + (className ? ' ' + className : ''),
    onClick: event => {
      event.stopPropagation();
      if (onClick) onClick();
    }
  },
    showAvatar ? el(Avatar, {
      src: getUserAvatar(username, avatarUrl),
      alt: '@' + username,
      className: 'user-link-avatar'
    }) : null,
    el('span', null, prefix + '@' + username)
  );
}

function groupChatsByTime(conversations) {
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const day = 24 * 60 * 60 * 1000;
  const threeDays = 3 * day;
  const groups = { hour: [], day: [], threeDays: [], older: [] };
  Object.values(conversations || {}).forEach(conversation => {
    if (!conversation || !conversation.character) return;
    const time = conversation.updatedAt || 0;
    const age = Math.max(0, now - time);
    if (age < hour) groups.hour.push(conversation);
    else if (age < day) groups.day.push(conversation);
    else if (age < threeDays) groups.threeDays.push(conversation);
    else groups.older.push(conversation);
  });
  Object.values(groups).forEach(group => {
    group.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  });
  return groups;
}

function Modal({ onClose, label, children }) {
  return el('div', {
    className: 'modal-overlay',
    onMouseDown: event => { if (event.target === event.currentTarget) onClose(); }
  },
    el('div', { className: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
      el('button', { type: 'button', className: 'modal-close', onClick: onClose, 'aria-label': 'Close' }, el(Icon, { name: 'close', size: 17 })),
      children
    )
  );
}

function SettingsModal({ settings, onChange, onClose }) {
  const themes = [
    { id: 'default', label: 'Default' },
    { id: 'light', label: 'Light mode' },
    { id: 'green', label: 'GREEN' },
    { id: 'classic', label: 'Classic' }
  ];
  return el(Modal, { onClose, label: 'Settings' },
    el('div', { className: 'modal-title' }, 'Settings'),
    el('div', { className: 'theme-settings' },
      el('div', { className: 'theme-settings-label' }, 'Theme'),
      el('div', { className: 'theme-grid' }, themes.map(theme => el('label', { className: 'theme-option theme-' + theme.id + (settings.theme === theme.id ? ' selected' : ''), key: theme.id },
        el('input', { type: 'radio', name: 'charsim-theme', value: theme.id, checked: (settings.theme || 'default') === theme.id, onChange: () => onChange('theme', theme.id), 'aria-label': theme.label }),
        el('span', { className: 'theme-preview', 'aria-hidden': 'true' },
          el('span', { className: 'theme-preview-sidebar' }),
          el('span', { className: 'theme-preview-page' },
            el('span', { className: 'theme-preview-line short' }),
            el('span', { className: 'theme-preview-feature' }),
            el('span', { className: 'theme-preview-cards' }, el('span'), el('span'), el('span'))
          )
        ),
        el('span', { className: 'theme-option-title' }, theme.label),
        el('span', { className: 'theme-radio-mark', 'aria-hidden': 'true' })
      )))
    ),
    el('div', { className: 'chat-settings-section' },
      el('div', { className: 'theme-settings-label' }, 'Chats'),
      el('label', { className: 'settings-option' },
        el('input', {
          type: 'checkbox',
          checked: settings.allowChatAttachments !== false,
          onChange: event => onChange('allowChatAttachments', event.target.checked)
        }),
        el('span', { className: 'settings-option-copy' },
          el('strong', null, 'Allow image uploads in character chats'),
          el('small', null, 'Turn off to remove the attachment button from chats.')
        )
      )
    )
  );
}

function MessageCountModal({ character, count, saving, error, onSave, onClose }) {
  const [value, setValue] = useState(String(count));
  useEffect(() => setValue(String(count)), [count]);

  const submit = async event => {
    event.preventDefault();
    const nextCount = Number(value);
    if (!Number.isSafeInteger(nextCount) || nextCount < 0 || nextCount > 1000000000) return;
    await onSave(nextCount);
  };

  return el(Modal, { onClose: saving ? () => {} : onClose, label: 'Edit reply total' },
    el('div', { className: 'modal-title' }, 'Edit reply total'),
    el('p', { className: 'modal-subtitle' }, 'Set the displayed reply total for ' + (character && character.name || 'this character') + '. Future replies will continue adding to it.'),
    error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
    el('form', { onSubmit: submit },
      el('label', { className: 'bulletin-form-label', htmlFor: 'reply-total-input' }, 'Reply count'),
      el('input', {
        id: 'reply-total-input',
        className: 'bulletin-input',
        type: 'number',
        min: 0,
        max: 1000000000,
        step: 1,
        required: true,
        value,
        onChange: event => setValue(event.target.value)
      }),
      el('div', { className: 'modal-actions' },
        el('button', { type: 'button', className: 'secondary-action', onClick: onClose, disabled: saving }, 'Cancel'),
        el('button', { type: 'submit', className: 'primary-action', disabled: saving }, saving ? 'Saving…' : 'Save total')
      )
    )
  );
}

function BulletinComposerModal({ onPublish, onDelete, existingBulletin, votes, onClose }) {
  const [type, setType] = useState(existingBulletin ? getBulletinType(existingBulletin.type) : 'announcement');
  const [theme, setTheme] = useState(existingBulletin ? getBulletinTheme(existingBulletin.theme) : 'info');
  const [title, setTitle] = useState(existingBulletin ? (existingBulletin.title || '') : '');
  const [pollTitle, setPollTitle] = useState(existingBulletin ? (existingBulletin.pollTitle || '') : '');
  const [text, setText] = useState(existingBulletin ? (existingBulletin.text || '') : '');
  const [optionOne, setOptionOne] = useState(existingBulletin ? (existingBulletin.optionOne || '') : '');
  const [optionTwo, setOptionTwo] = useState(existingBulletin ? (existingBulletin.optionTwo || '') : '');
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const submit = async event => {
    event.preventDefault();
    const payload = {
      type,
      theme,
      title: title.trim(),
      pollTitle: pollTitle.trim(),
      text: text.trim(),
      optionOne: optionOne.trim(),
      optionTwo: optionTwo.trim()
    };
    if (!payload.title || (type === 'announcement' ? !payload.text : (!payload.pollTitle || !payload.optionOne || !payload.optionTwo))) {
      setError(type === 'announcement'
        ? 'Add a title and announcement text.'
        : 'Add a poll title and both options.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onPublish(payload);
    } catch (publishError) {
      console.error('Unable to publish bulletin:', publishError);
      setError('Unable to publish this update. Please try again.');
      setSubmitting(false);
    }
  };

  const remove = async () => {
    if (!existingBulletin || deleting) return;
    setDeleting(true);
    setError('');
    try {
      await onDelete(existingBulletin);
    } catch (deleteError) {
      console.error('Unable to delete bulletin:', deleteError);
      setError('Unable to delete this update. Please try again.');
      setDeleting(false);
    }
  };

  const themeChoices = [
    ['success', 'Green', 'Success'],
    ['info', 'Blue', 'Info'],
    ['warning', 'Yellow', 'Warning']
  ];

  const existingType = existingBulletin ? getBulletinType(existingBulletin.type) : null;
  const existingVotes = (votes || []).filter(vote => existingBulletin && vote.bulletin_id === existingBulletin.id);
  const existingOptions = [
    { key: 'one', label: existingBulletin ? (existingBulletin.optionOne || 'Option one') : '' },
    { key: 'two', label: existingBulletin ? (existingBulletin.optionTwo || 'Option two') : '' }
  ];
  const existingCounts = existingOptions.reduce((result, option) => {
    result[option.key] = existingVotes.filter(vote => vote.option === option.key).length;
    return result;
  }, {});

  return el(Modal, { onClose: submitting || deleting ? () => {} : onClose, label: 'Create poll or announcement' },
    existingBulletin ? el('div', { className: 'bulletin-existing' },
      el('div', { className: 'bulletin-existing-head' },
        el('span', { className: 'bulletin-existing-label' }, existingType === 'poll' ? 'Current poll' : 'Current announcement'),
        el('button', { type: 'button', className: 'bulletin-delete', onClick: remove, disabled: deleting || submitting }, el(Icon, { name: 'trash', size: 14 }), deleting ? 'Deleting…' : 'Delete')
      ),
      el('div', { className: 'bulletin-existing-body' },
        el('strong', { className: 'bulletin-existing-title' }, existingBulletin.title),
        existingType === 'poll'
          ? el('div', { className: 'bulletin-existing-results' },
              existingOptions.filter(option => option.label).map(option => el('div', { key: option.key, className: 'bulletin-existing-result' },
                el('span', { className: 'bulletin-existing-option' }, option.label),
                el('span', { className: 'bulletin-existing-count' }, String(existingCounts[option.key]))
              )),
              el('span', { className: 'bulletin-existing-total' }, String(existingVotes.length) + (existingVotes.length === 1 ? ' vote' : ' votes'))
            )
          : el('p', { className: 'bulletin-existing-text' }, existingBulletin.text || '')
      )
    ) : null,
    el('form', { className: 'bulletin-composer', onSubmit: submit },
      el('div', { className: 'modal-title' }, existingBulletin ? 'Replace the current update' : 'Create an update'),
      el('p', { className: 'modal-subtitle' }, existingBulletin ? 'Publishing a new update will replace the current one.' : 'Share a short announcement or ask the community a question.'),
      el('div', { className: 'bulletin-type-toggle', role: 'tablist', 'aria-label': 'Update type' },
        el('button', {
          type: 'button',
          className: type === 'announcement' ? 'active' : '',
          onClick: () => setType('announcement'),
          role: 'tab',
          'aria-selected': type === 'announcement'
        }, 'Announcement'),
        el('button', {
          type: 'button',
          className: type === 'poll' ? 'active' : '',
          onClick: () => setType('poll'),
          role: 'tab',
          'aria-selected': type === 'poll'
        }, 'Poll')
      ),
      el('div', { className: 'bulletin-theme-field' },
        el('span', { className: 'bulletin-form-label' }, 'Theme'),
        el('div', { className: 'bulletin-theme-options' },
          themeChoices.map(([value, label, description]) => el('button', {
            key: value,
            type: 'button',
            className: 'bulletin-theme-choice ' + value + (theme === value ? ' selected' : ''),
            onClick: () => setTheme(value),
            'aria-pressed': theme === value,
            title: description
          }, el('span', { className: 'bulletin-theme-dot' }), label))
        )
      ),
      el('label', { className: 'bulletin-form-label' }, type === 'poll' ? 'Announcement title' : 'Title'),
      el('input', {
        className: 'bulletin-input',
        type: 'text',
        value: title,
        onChange: event => setTitle(event.target.value),
        placeholder: type === 'poll' ? 'Shown on the homepage panel' : 'A short title',
        maxLength: 120,
        autoFocus: !existingBulletin
      }),
      type === 'announcement'
        ? el(React.Fragment, null,
            el('label', { className: 'bulletin-form-label' }, 'Text'),
            el('textarea', {
              className: 'bulletin-input bulletin-textarea',
              value: text,
              onChange: event => setText(event.target.value),
              placeholder: 'Write your announcement…',
              rows: 4,
              maxLength: 500
            })
          )
        : el('div', { className: 'bulletin-poll-fields' },
            el('label', { className: 'bulletin-form-label' }, 'Poll title'),
            el('input', {
              className: 'bulletin-input',
              type: 'text',
              value: pollTitle,
              onChange: event => setPollTitle(event.target.value),
              placeholder: 'The question to vote on',
              maxLength: 120
            }),
            el('label', { className: 'bulletin-form-label' }, 'Option one'),
            el('input', {
              className: 'bulletin-input',
              type: 'text',
              value: optionOne,
              onChange: event => setOptionOne(event.target.value),
              placeholder: 'First choice',
              maxLength: 80
            }),
            el('label', { className: 'bulletin-form-label' }, 'Option two'),
            el('input', {
              className: 'bulletin-input',
              type: 'text',
              value: optionTwo,
              onChange: event => setOptionTwo(event.target.value),
              placeholder: 'Second choice',
              maxLength: 80
            })
          ),
      error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
      el('div', { className: 'modal-actions' },
        el('button', { type: 'button', className: 'secondary-action', onClick: onClose, disabled: submitting || deleting }, 'Cancel'),
        el('button', { type: 'submit', className: 'primary-action', disabled: submitting || deleting }, submitting ? 'Publishing…' : (existingBulletin ? 'Replace' : 'Publish'))
      )
    )
  );
}

function BulletinPanel({ bulletin, onOpenPoll }) {
  if (!bulletin) return null;
  const type = getBulletinType(bulletin.type);
  const theme = getBulletinTheme(bulletin.theme);
  return el('section', { className: 'bulletin-panel ' + theme, 'aria-label': type === 'poll' ? 'Community poll' : 'Announcement' },
    el('div', { className: 'bulletin-icon' }, el(Icon, { name: type === 'poll' ? 'users' : 'megaphone', size: 17 })),
    el('div', { className: 'bulletin-copy' },
      type === 'poll'
        ? el('button', { type: 'button', className: 'bulletin-title poll-title', onClick: () => onOpenPoll(bulletin) }, bulletin.title)
        : el('h2', { className: 'bulletin-title' }, bulletin.title),
      type === 'poll'
        ? el(React.Fragment, null,
            bulletin.pollTitle ? el('p', { className: 'bulletin-poll-prompt' }, bulletin.pollTitle) : null,
            el('span', { className: 'bulletin-prompt', onClick: () => onOpenPoll(bulletin) }, 'Tap to vote')
          )
        : el('p', null, bulletin.text)
    )
  );
}

function ChangelogComposerPanel({ onPublish }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [date, setDate] = useState(getTodayDateInput);
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleThumbnailUpload = async event => {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(file.name);
    if (!isImage) {
      input.value = '';
      setError('Please upload an image file.');
      return;
    }
    setUploading(true);
    setError('');
    try {
      const url = await uploadImage(file);
      setThumbnailUrl(url);
    } catch (uploadError) {
      console.error('Unable to upload changelog thumbnail:', uploadError);
      setError('Failed to upload the thumbnail. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const submit = async event => {
    event.preventDefault();
    const payload = {
      title: title.trim(),
      text: text.trim(),
      date,
      thumbnailUrl
    };
    if (!payload.title || !payload.text || !payload.date) {
      setError('Add a title, update details, and date.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onPublish(payload);
      setTitle('');
      setText('');
      setDate(getTodayDateInput());
      setThumbnailUrl('');
    } catch (publishError) {
      console.error('Unable to publish changelog:', publishError);
      setError('Unable to publish this changelog. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return el('section', { className: 'changelog-admin-panel card' },
    el('div', { className: 'changelog-admin-heading' },
      el('h2', null, 'Add a changelog')
    ),
    el('form', { className: 'changelog-form', onSubmit: submit },
      el('div', { className: 'changelog-form-fields' },
        el('label', { className: 'changelog-field' },
          el('span', null, 'Title'),
          el('input', {
            type: 'text',
            value: title,
            onChange: event => setTitle(event.target.value),
            placeholder: 'What changed?',
            maxLength: 120,
            required: true
          })
        ),
        el('label', { className: 'changelog-field changelog-date-field' },
          el('span', null, 'Date (day/month/year)'),
          el('input', {
            type: 'date',
            value: date,
            onChange: event => setDate(event.target.value),
            required: true
          })
        )
      ),
      el('label', { className: 'changelog-field' },
        el('span', null, 'Details'),
        el('textarea', {
          value: text,
          onChange: event => setText(event.target.value),
          placeholder: 'Describe the update…',
          rows: 5,
          maxLength: 2000,
          required: true
        })
      ),
      el('div', { className: 'changelog-thumbnail-field' },
        el('span', { className: 'changelog-field-label' }, 'Thumbnail'),
        thumbnailUrl
          ? el('div', { className: 'changelog-thumbnail-preview' },
              el('img', { src: thumbnailUrl, alt: 'Changelog thumbnail preview' }),
              el('button', {
                type: 'button',
                className: 'remove-image',
                onClick: () => setThumbnailUrl(''),
                'aria-label': 'Remove changelog thumbnail'
              }, el(Icon, { name: 'close', size: 16 }))
            )
          : el('label', { className: 'changelog-upload-button' },
              el(Icon, { name: 'image', size: 19 }),
              el('span', null, uploading ? 'Uploading…' : 'Upload a thumbnail'),
              el('small', null, 'PNG, JPG or GIF'),
              el('input', { type: 'file', accept: 'image/*', onChange: handleThumbnailUpload, disabled: uploading })
            )
      ),
      error ? el('div', { className: 'error', role: 'alert' }, error) : null,
      el('div', { className: 'changelog-form-footer' },
        el('button', { type: 'submit', className: 'primary-action', disabled: submitting || uploading },
          submitting ? 'Publishing…' : 'Publish changelog'
        )
      )
    )
  );
}

function ChangelogEntry({ changelog }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const thumbnailUrl = changelog.thumbnail_url || changelog.thumbnailUrl;
  const showPreview = () => {
    if (thumbnailUrl && window.matchMedia('(min-width: 761px)').matches) {
      setPreviewOpen(true);
    }
  };
  const thumbnail = thumbnailUrl
    ? el('img', {
        className: 'changelog-entry-thumbnail',
        src: thumbnailUrl,
        alt: changelog.title
      })
    : el('div', { className: 'changelog-entry-thumbnail changelog-entry-thumbnail-empty' },
        el(Icon, { name: 'document', size: 25 })
      );
  return el(React.Fragment, null,
    el('article', { className: 'changelog-entry card', role: 'button', tabIndex: 0, onClick: showPreview },
      thumbnail,
      el('div', { className: 'changelog-entry-copy' },
        el('time', { className: 'changelog-entry-date' }, formatChangelogDate(changelog)),
        el('h2', null, changelog.title),
        el('p', null, changelog.text || changelog.description || '')
      )
    ),
    previewOpen
      ? el('div', { className: 'modal-overlay', onClick: () => setPreviewOpen(false) },
          el('div', { className: 'changelog-modal', onClick: e => e.stopPropagation() },
            el('button', { className: 'modal-close', 'aria-label': 'Close preview', onClick: () => setPreviewOpen(false) },
              el(Icon, { name: 'close', size: 16 })
            ),
            el('div', { className: 'changelog-modal-body' },
              el('h2', null, changelog.title),
              el('img', { className: 'changelog-modal-image', src: thumbnailUrl, alt: changelog.title })
            )
          )
        )
      : null
  );
}

function CuratorDashboard({ reports, reportsLoading, reportsError, reportActionId, onReportAction, activeBulletin, onManageBulletin, onPublishChangelog }) {
  const reasonLabels = {
    inappropriate: 'Inappropriate content',
    harassment: 'Harassment or hate',
    sexual_content: 'Sexual content',
    spam: 'Spam',
    other: 'Other'
  };
  const openReports = (reports || []).filter(report => report.status === 'open');
  const reportCard = report => el('article', { key: report.id, className: 'dashboard-report-card card' },
    el('div', { className: 'dashboard-report-topline' },
      el('div', null,
        el('strong', { className: 'dashboard-reported-character' }, report.character_name || 'Unknown character'),
        el('span', { className: 'dashboard-report-date' }, formatDate(report.created_at) || '')
      ),
      el('span', { className: 'dashboard-report-status open' }, 'Needs review')
    ),
    el('div', { className: 'dashboard-reporter' },
      el('img', { src: 'https://images.websim.com/avatar/' + (report.username || 'anonymous'), alt: '', loading: 'lazy' }),
      report.username
        ? el('a', { href: 'https://websim.com/@' + encodeURIComponent(report.username), target: '_blank', rel: 'noreferrer' }, '@' + report.username)
        : el('span', null, 'Unknown reporter')
    ),
    el('div', { className: 'dashboard-report-reason' }, reasonLabels[report.reason] || report.reason),
    el('p', { className: 'dashboard-report-explanation' }, report.explanation),
    el('div', { className: 'dashboard-report-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: () => onReportAction(report, 'dismiss'), disabled: reportActionId === report.id }, reportActionId === report.id ? 'Working…' : 'Dismiss'),
      el('button', { type: 'button', className: 'secondary-action danger-action', onClick: () => onReportAction(report, 'remove_character'), disabled: reportActionId === report.id }, 'Remove character')
    )
  );

  return el('section', { className: 'curator-dashboard' },
    el(PageHeading, { title: 'Curator dashboard' }),
    el('section', { className: 'dashboard-announcement card' },
        el('div', { className: 'dashboard-announcement-copy' },
          el('h2', null, 'Announcements'),
          activeBulletin
            ? el(React.Fragment, null,
                el('strong', null, activeBulletin.title || 'Current update'),
                el('p', null, getBulletinType(activeBulletin.type) === 'poll' ? activeBulletin.pollTitle || activeBulletin.text || 'Community poll' : activeBulletin.text || '')
              )
            : el('p', null, 'No announcement or poll is currently published.')
        ),
        el('button', { type: 'button', className: 'secondary-action', onClick: onManageBulletin }, activeBulletin ? 'Manage update' : 'Create update')
      ),
      el(ChangelogComposerPanel, { onPublish: onPublishChangelog }),
      el(AiTestPanel),
      el('section', { className: 'dashboard-reports card' },
        el('div', { className: 'dashboard-section-heading' },
          el('h2', null, 'Character reports'),
          el('span', { className: 'dashboard-report-count' }, String(openReports.length) + ' open')
        ),
        reportsError ? el('div', { className: 'error', role: 'alert' }, reportsError) : null,
        reportsLoading
          ? el('div', { className: 'empty-state compact-empty' }, 'Loading reports…')
          : openReports.length
            ? el('div', { className: 'dashboard-report-list' }, openReports.map(reportCard))
            : el('div', { className: 'empty-state compact-empty' }, 'No open reports.')
      )
  );
}

function ChangelogHistoryModal({ changelogs, loading, onClose }) {
  return el(Modal, { onClose, label: 'Recent changelogs' },
    el('section', { className: 'changelog-history-modal' },
      el('div', { className: 'modal-title' }, 'Recent changelogs'),
      loading
        ? el('div', { className: 'empty-state card compact-empty' }, 'Loading changelog…')
        : changelogs.length
          ? el('div', { className: 'changelog-list' },
              changelogs.slice(0, 10).map(changelog => el(ChangelogEntry, {
                key: changelog.id || changelog.created_at,
                changelog
              }))
            )
          : el('div', { className: 'empty-state card compact-empty' },
              el('div', { className: 'empty-icon' }, el(Icon, { name: 'document', size: 22 })),
              el('h3', null, 'No changelogs yet')
            )
    )
  );
}

function PollModal({ bulletin, votes, currentUser, onVote, onClose }) {
  const options = [
    { key: 'one', label: bulletin.optionOne || 'Option one' },
    { key: 'two', label: bulletin.optionTwo || 'Option two' }
  ];
  const voteRecords = (votes || []).filter(vote => vote.bulletin_id === bulletin.id);
  const myVote = currentUser
    ? voteRecords.find(vote => vote.user_id === currentUser.id)
    : null;
  const counts = options.reduce((result, option) => {
    result[option.key] = voteRecords.filter(vote => vote.option === option.key).length;
    return result;
  }, {});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const choose = async option => {
    if (!currentUser || submitting || myVote) return;
    setSubmitting(true);
    setError('');
    try {
      await onVote(bulletin, option);
    } catch (voteError) {
      console.error('Unable to save poll vote:', voteError);
      setError('Unable to save your vote. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return el(Modal, { onClose: submitting ? () => {} : onClose, label: 'Poll' },
    el('div', { className: 'modal-title' }, bulletin.pollTitle || bulletin.title),
    el('p', { className: 'modal-subtitle' }, myVote ? 'Your vote has been recorded.' : currentUser ? 'Choose one option.' : 'Sign in to vote.'),
    error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
    el('div', { className: 'poll-options' },
      options.map(option => el('button', {
        key: option.key,
        type: 'button',
        className: 'poll-option' + (myVote && myVote.option === option.key ? ' selected' : ''),
        onClick: () => choose(option.key),
        disabled: Boolean(myVote || !currentUser || submitting)
      },
        el('span', { className: 'poll-option-copy' }, option.label),
        myVote ? el('span', { className: 'poll-option-count' }, String(counts[option.key])) : null,
        myVote && myVote.option === option.key ? el(Icon, { name: 'check', size: 16 }) : null
      ))
    ),
    myVote ? el('p', { className: 'poll-total' }, String(voteRecords.length) + (voteRecords.length === 1 ? ' vote' : ' votes')) : null
  );
}

function ProfileMenu({ currentUser, userAvatar, userProfile, onOpenChangelog, onOpenPersona, onOpenSettings, onViewAll }) {
  return el('div', { className: 'profile-menu', role: 'menu', 'aria-label': 'Profile menu' },
    el('div', { className: 'profile-menu-header' },
      el(Avatar, { src: userAvatar, alt: 'Your profile', className: 'profile-menu-avatar' }),
      el('div', null,
        el('strong', null, currentUser ? '@' + currentUser.username : 'Your profile'),
        el('span', null, userProfile.chatName ? 'Chat name: ' + userProfile.chatName : 'Set up your persona')
      )
    ),
    el('button', { type: 'button', className: 'profile-menu-item', onClick: onOpenChangelog, role: 'menuitem' },
      el('span', { className: 'profile-menu-item-icon' }, el(Icon, { name: 'document', size: 16 })),
      el('span', null,
        el('strong', null, 'Changelog'),
        el('small', null, 'See the latest updates')
      ),
      el(Icon, { name: 'arrow', size: 15 })
    ),
    el('button', { type: 'button', className: 'profile-menu-item persona-menu-item', onClick: onOpenPersona, role: 'menuitem' },
      el('span', { className: 'profile-menu-item-icon' }, el(Icon, { name: 'sparkles', size: 16 })),
      el('span', null,
        el('strong', null, 'My personas'),
        el('small', null, userProfile.chatName ? 'Switch or edit your chat identities' : 'Create a chat identity')
      ),
      el(Icon, { name: 'arrow', size: 15 })
    ),
    el('button', { type: 'button', className: 'profile-menu-item', onClick: onOpenSettings, role: 'menuitem' },
      el('span', { className: 'profile-menu-item-icon' }, el(Icon, { name: 'sliders', size: 16 })),
      el('span', null,
        el('strong', null, 'Settings'),
        el('small', null, 'Adjust your chat preferences')
      ),
      el(Icon, { name: 'arrow', size: 15 })
    ),
    el('button', { type: 'button', className: 'profile-menu-item', onClick: onViewAll, role: 'menuitem' },
      el('span', { className: 'profile-menu-item-icon' }, el(Icon, { name: 'user', size: 16 })),
      el('span', null,
        el('strong', null, 'View profile'),
        el('small', null, 'See your bots on CharSim')
      ),
      el(Icon, { name: 'arrow', size: 15 })
    )
  );
}

function PersonaModal({ currentUser, personas, onSave, onDelete, onClose }) {
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const startEditing = persona => {
    setEditingId(persona.id);
    setDraft({ ...persona });
    setError('');
  };

  const startCreating = () => {
    const id = 'persona-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    setEditingId(id);
    setDraft({
      id,
      chatName: '',
      persona: '',
      avatarUrl: '',
      isBase: false
    });
    setError('');
  };

  const uploadAvatar = async event => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file.');
      return;
    }
    setUploading(true);
    setError('');
    try {
      const url = await uploadImage(file);
      setDraft(previous => ({ ...previous, avatarUrl: url }));
    } catch (uploadError) {
      console.error('Unable to upload persona avatar:', uploadError);
      setError('Failed to upload the persona picture. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    if (!draft || !draft.chatName.trim()) {
      setError('Add a chat name for this persona.');
      return;
    }
    await onSave({
      ...draft,
      chatName: draft.chatName.trim(),
      persona: draft.persona.trim()
    });
    setEditingId(null);
    setDraft(null);
  };

  return el(Modal, { onClose, label: 'My personas' },
    editingId && draft
      ? el(React.Fragment, null,
          el('div', { className: 'modal-title' }, draft.isBase ? 'Edit base persona' : (personas.some(persona => persona.id === draft.id) ? 'Edit persona' : 'New persona')),
          el('p', { className: 'modal-subtitle' }, draft.isBase ? 'Your base persona follows your Websim profile picture.' : 'Give this identity a chat name and picture.'),
          el('div', { className: 'persona-editor' },
            el('div', { className: 'persona-avatar-editor' },
              el(Avatar, { src: draft.isBase ? getUserAvatar(currentUser && currentUser.username, currentUser && currentUser.avatar_url) : draft.avatarUrl, alt: draft.chatName || 'Persona', className: 'persona-editor-avatar' }),
              draft.isBase
                ? el('span', { className: 'persona-avatar-note' }, 'Websim profile picture')
                : el('label', { className: 'persona-upload-button' },
                    el(Icon, { name: 'image', size: 15 }),
                    uploading ? 'Uploading…' : (draft.avatarUrl && draft.avatarUrl !== FALLBACK_AVATAR ? 'Change picture' : 'Upload picture'),
                    el('input', { type: 'file', accept: 'image/*', onChange: uploadAvatar, disabled: uploading })
                  )
            ),
            el('label', null, 'Chat name'),
            el('input', {
              type: 'text',
              value: draft.chatName,
              onChange: event => setDraft(previous => ({ ...previous, chatName: event.target.value })),
              placeholder: currentUser ? currentUser.username : 'Your name',
              maxLength: 40
            }),
            el('label', null, 'Persona'),
            el('textarea', {
              value: draft.persona,
              onChange: event => setDraft(previous => ({ ...previous, persona: event.target.value })),
              placeholder: 'A little about you, your interests, or how you like to chat.',
              rows: 4,
              maxLength: 500
            }),
            error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
            el('div', { className: 'modal-actions' },
              el('button', { type: 'button', className: 'secondary-action', onClick: () => { setEditingId(null); setDraft(null); } }, 'Cancel'),
              el('button', { type: 'button', className: 'primary-action', onClick: submit, disabled: uploading }, 'Save persona')
            )
          )
        )
      : el(React.Fragment, null,
          el('div', { className: 'modal-title' }, 'My personas'),
          el('p', { className: 'modal-subtitle' }, 'Add and edit the identities you use in chat.'),
          el('div', { className: 'persona-list' },
            personas.map(persona => el('div', { key: persona.id, className: 'persona-list-row' },
              el('div', { className: 'persona-list-display' },
                el(Avatar, { src: persona.isBase ? getUserAvatar(currentUser && currentUser.username, currentUser && currentUser.avatar_url) : persona.avatarUrl, alt: persona.chatName || 'Unnamed persona', className: 'persona-list-avatar' }),
                el('span', { className: 'persona-list-copy' },
                  el('strong', null, persona.chatName || 'Unnamed persona'),
                  el('small', null, persona.isBase ? 'Base persona · linked to Websim' : 'Custom persona')
                )
              ),
              el('button', { type: 'button', className: 'persona-edit-button', onClick: () => startEditing(persona), 'aria-label': 'Edit ' + (persona.chatName || 'Unnamed persona') }, el(Icon, { name: 'edit', size: 14 })),
              !persona.isBase ? el('button', { type: 'button', className: 'persona-delete-button', onClick: () => onDelete(persona), 'aria-label': 'Delete ' + (persona.chatName || 'Unnamed persona') }, el(Icon, { name: 'trash', size: 14 })) : null
            ))
          ),
          el('button', { type: 'button', className: 'primary-action persona-add-button', onClick: startCreating }, el(Icon, { name: 'plus', size: 16 }), 'Add persona'),
          el('p', { className: 'persona-manager-footer' }, 'To change personas while chatting, open the ellipsis menu in the chat UI.')
        )
  );
}

function PersonaSwitcherModal({ personas, activePersonaId, onSelect, onClose }) {
  return el(Modal, { onClose, label: 'Switch persona' },
    el('div', { className: 'modal-title' }, 'Switch persona'),
    el('p', { className: 'modal-subtitle' }, 'Choose who you are in this chat.'),
    el('div', { className: 'persona-list persona-switcher-list' },
      personas.map(persona => el('button', {
        key: persona.id,
        type: 'button',
        className: 'persona-select-button' + (persona.id === activePersonaId ? ' active' : ''),
        onClick: () => {
          onSelect(persona);
          onClose();
        },
        'aria-pressed': persona.id === activePersonaId
      },
        el(Avatar, { src: persona.avatarUrl, alt: persona.chatName || 'Unnamed persona', className: 'persona-list-avatar' }),
        el('span', { className: 'persona-list-copy' },
          el('strong', null, persona.chatName || 'Unnamed persona'),
          el('small', null, persona.isBase ? 'Base persona · linked to Websim' : 'Custom persona')
        ),
        persona.id === activePersonaId ? el(Icon, { name: 'check', size: 15 }) : null
      ))
    )
  );
}

function EditProfileModal({ initial, onSave, onClose }) {
  const [draft, setDraft] = useState(initial);

  return el(Modal, { onClose, label: 'Edit profile' },
    el('div', { className: 'modal-title' }, 'Edit profile'),
    el('p', { className: 'modal-subtitle' }, 'Write a short description shown on your profile.'),
    el('div', { className: 'profile-menu-form' },
      el('label', null, 'Description'),
      el('textarea', {
        value: draft,
        onChange: event => setDraft(event.target.value),
        placeholder: 'Tell people about yourself\u2026',
        rows: 5,
        maxLength: 200
      }),
      el('div', { className: 'edit-profile-counter' }, String(draft.length) + '/200')
    ),
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: onClose }, 'Cancel'),
      el('button', { type: 'button', className: 'primary-action', onClick: () => onSave(draft) }, 'Save')
    )
  );
}

function ConfirmOverwriteModal({ character, onConfirm, onClose }) {
  return el(Modal, { onClose, label: 'Start a new chat' },
    el('div', { className: 'modal-title' }, 'Start a new chat?'),
    el('p', { className: 'modal-subtitle' }, 'Starting a new chat will overwrite your current chat with ' + (character ? character.name : 'this character') + '. Continue?'),
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: onClose }, 'Cancel'),
      el('button', { type: 'button', className: 'primary-action danger', onClick: onConfirm }, 'Overwrite chat')
    )
  );
}

function CharacterReportModal({ character, onSubmit, onClose }) {
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const submit = async event => {
    event.preventDefault();
    if (submitting || !reason || explanation.trim().length < 10) return;
    setSubmitting(true);
    setError('');
    try {
      await onSubmit({ reason, explanation: explanation.trim() });
      setSubmitted(true);
    } catch (submitError) {
      setError(submitError.message || 'Unable to submit this report.');
    } finally {
      setSubmitting(false);
    }
  };

  return el(Modal, { onClose: submitting ? () => {} : onClose, label: 'Report character' },
    submitted ? el(React.Fragment, null,
      el('div', { className: 'modal-title' }, 'Report submitted'),
      el('p', { className: 'modal-subtitle' }, 'Thanks. I WILL VIEW YOUR REPORT. KEEP YOUR EYES PEELED. TEEHEE.'),
      el('div', { className: 'modal-actions' }, el('button', { type: 'button', className: 'primary-action', onClick: onClose }, 'Close'))
    ) : el('form', { className: 'character-report-form', onSubmit: submit },
      el('div', { className: 'modal-title' }, 'Report ' + (character && character.name || 'character')),
      el('label', { className: 'report-field' },
        el('span', null, 'Reason'),
        el('select', { value: reason, required: true, onChange: event => setReason(event.target.value) },
          el('option', { value: '', disabled: true }, 'Choose a reason'),
          el('option', { value: 'inappropriate' }, 'Inappropriate content'),
          el('option', { value: 'harassment' }, 'Harassment or hate'),
          el('option', { value: 'sexual_content' }, 'Sexual content'),
          el('option', { value: 'spam' }, 'Spam'),
          el('option', { value: 'other' }, 'Other')
        )
      ),
      el('label', { className: 'report-field' },
        el('span', null, 'Brief explanation'),
        el('textarea', {
          value: explanation,
          onChange: event => setExplanation(event.target.value),
          placeholder: 'What should the curator know?',
          minLength: 10,
          maxLength: 500,
          required: true,
          rows: 4
        }),
        el('small', null, explanation.length + '/500')
      ),
      error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
      el('div', { className: 'modal-actions' },
        el('button', { type: 'button', className: 'secondary-action', onClick: onClose, disabled: submitting }, 'Cancel'),
        el('button', { type: 'submit', className: 'primary-action danger', disabled: submitting || !reason || explanation.trim().length < 10, 'aria-busy': submitting }, submitting ? 'Sending…' : 'Submit report')
      )
    )
  );
}

function ConfirmDeleteModal({ character, deleting, error, onConfirm, onClose }) {
  return el(Modal, { onClose: deleting ? () => {} : onClose, label: 'Permanently delete character' },
    el('div', { className: 'modal-danger-icon' }, el(Icon, { name: 'trash', size: 20 })),
    el('div', { className: 'modal-title' }, 'Permanently delete ' + (character ? character.name : 'this character') + '?'),
    el('p', { className: 'modal-subtitle' }, 'This permanently deletes the character, chat totals, and associated reviews. This cannot be undone.'),
    error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: onClose, disabled: deleting }, 'Cancel'),
      el('button', { type: 'button', className: 'primary-action danger', onClick: onConfirm, disabled: deleting, 'aria-busy': deleting },
        el(Icon, { name: 'trash', size: 16 }), deleting ? 'Deleting\u2026' : 'Permanently delete'
      )
    )
  );
}

function DeletedCharacterModal({ character, recovering, error, onRecover, onClose }) {
  return el(Modal, { onClose: recovering ? () => {} : onClose, label: 'Deleted character' },
    el('div', { className: 'modal-danger-icon' }, el(Icon, { name: 'trash', size: 20 })),
    el('div', { className: 'modal-title' }, character ? character.name : 'Deleted character'),
    el('p', { className: 'modal-subtitle' }, 'This character is deleted and cannot be opened or interacted with until it is recovered.'),
    error ? el('div', { className: 'error modal-error', role: 'alert' }, error) : null,
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: onClose, disabled: recovering }, 'Close'),
      el('button', { type: 'button', className: 'primary-action', onClick: onRecover, disabled: recovering, 'aria-busy': recovering },
        recovering ? 'Recovering\u2026' : 'Recover character'
      )
    )
  );
}

function ConfirmDeleteRoomModal({ room, onConfirm, onClose }) {
  const roomTitle = room ? (room.title || getRoomTitle(room.characters) || 'this room') : 'this room';
  return el(Modal, { onClose, label: 'Delete room' },
    el('div', { className: 'modal-danger-icon' }, el(Icon, { name: 'trash', size: 20 })),
    el('div', { className: 'modal-title' }, 'Delete room?'),
    el('p', { className: 'modal-subtitle' }, 'This will permanently remove "' + roomTitle + '" and its messages.'),
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: onClose }, 'Cancel'),
      el('button', { type: 'button', className: 'primary-action danger', onClick: onConfirm },
        el(Icon, { name: 'trash', size: 16 }), 'Delete room'
      )
    )
  );
}

function Sidebar({ currentTab, onHomeClick, onSearchClick, onRoomsClick, onDashboardClick, onCreateClick, logoSrc, userAvatar, currentUser, userProfile, conversations, onSelectCharacter, onViewCharacterCard, onDeleteChat, onClearRecentChats, profileMenuOpen, onToggleProfileMenu, onOpenChangelog, onOpenPersona, onOpenSettings, onViewAll, canManageFeatured = false }) {
  const [optionsChatId, setOptionsChatId] = useState(null);
  const navItem = (tab, label, iconName, onClick) => el('button', {
    type: 'button',
    className: 'sidebar-link' + (currentTab === tab || (tab === 'home' && currentTab === 'collection') ? ' active' : ''),
    onClick
  }, el(Icon, { name: iconName, size: 19 }), el('span', null, label));

  const chatGroups = groupChatsByTime(conversations);
  const hasChats = chatGroups.hour.length || chatGroups.day.length || chatGroups.threeDays.length || chatGroups.older.length;
  const groupLabel = (label, count) => {
    if (!count || !count.length) return null;
    return el('div', { className: 'sidebar-group' },
      el('span', { className: 'side-group-label' }, label),
      count.map(conversation => {
        const characterId = conversation.character.id || conversation.character.name;
        const menuOpen = optionsChatId === characterId;
        return el('div', {
          key: characterId,
          className: 'sidebar-chat-row'
        },
          el('button', {
            type: 'button',
            className: 'sidebar-chat-link',
            title: conversation.character.name,
            onClick: () => onSelectCharacter(conversation.character)
          },
            el(Avatar, { src: conversation.character.avatarUrl, alt: conversation.character.name, className: 'side-chat-avatar' }),
            el('span', { className: 'side-chat-name' }, conversation.character.name)
          ),
          el('div', { className: 'sidebar-chat-options' },
            el('button', {
              type: 'button',
              className: 'sidebar-chat-more',
              'aria-label': 'Chat options for ' + conversation.character.name,
              'aria-expanded': menuOpen,
              onClick: event => { event.stopPropagation(); setOptionsChatId(menuOpen ? null : characterId); }
            }, el(Icon, { name: 'more', size: 16 })),
            menuOpen ? el('div', { className: 'chat-options-menu', onClick: () => setOptionsChatId(null) },
              el('button', { type: 'button', className: 'chat-options-item', onClick: () => onViewCharacterCard(conversation.character) }, el(Icon, { name: 'sparkles', size: 15 }), 'View character'),
              el('button', { type: 'button', className: 'chat-options-item danger', onClick: () => onDeleteChat(conversation.character) }, el(Icon, { name: 'trash', size: 15 }), 'Delete chat')
            ) : null
          )
        );
      })
    );
  };

  return el('aside', { className: 'sidebar' },
    el('div', { className: 'brand-lockup' },
      el('img', { src: logoSrc || 'uploads/charsim_logo.svg', alt: 'CharSim', className: 'site-logo' })
    ),
    el('button', { type: 'button', className: 'sidebar-create', onClick: onCreateClick },
      el(Icon, { name: 'plus', size: 18 }), 'Create character'
    ),
    el('nav', { className: 'sidebar-nav', 'aria-label': 'Main navigation' },
      navItem('home', 'Discover', 'compass', onHomeClick),
      navItem('search', 'Search', 'search', onSearchClick),
      navItem('rooms', 'Rooms', 'users', onRoomsClick),
      canManageFeatured ? navItem('dashboard', 'Dashboard', 'sparkles', onDashboardClick) : null
    ),
    hasChats ? el('nav', { className: 'sidebar-nav sidebar-chats', 'aria-label': 'Recent chats' },
      el('span', { className: 'nav-label' }, 'Recent chats'),
      groupLabel('Past hour', chatGroups.hour),
      groupLabel('Past day', chatGroups.day),
      groupLabel('Past 3 days', chatGroups.threeDays),
      groupLabel('Older', chatGroups.older),
      el('button', {
        type: 'button',
        className: 'clear-recent-chats',
        onClick: onClearRecentChats
      }, el(Icon, { name: 'trash', size: 14 }), 'Clear chats')
    ) : null,
    el('div', { className: 'sidebar-spacer' }),
    profileMenuOpen ? el(ProfileMenu, {
      currentUser,
      userAvatar,
      userProfile,
      onOpenChangelog,
      onOpenPersona,
      onOpenSettings,
      onViewAll
    }) : null,
    el('button', { type: 'button', className: 'sidebar-profile', onClick: onToggleProfileMenu, 'aria-expanded': profileMenuOpen },
      el(Avatar, { src: userAvatar, alt: 'Your profile', className: 'profile-avatar' }),
      el('div', { className: 'profile-copy' },
        el('strong', null, currentUser ? '@' + currentUser.username : 'Your profile'),
        userProfile.chatName ? el('span', null, userProfile.chatName) : null
      ),
      el(Icon, { name: 'arrow', size: 15 })
    )
  );
}

function MobileHeader({ logoSrc, userAvatar, currentUser, userProfile, profileMenuOpen, onToggleProfileMenu, onOpenChangelog, onOpenPersona, onOpenSettings, onViewAll }) {
  return el('header', { className: 'mobile-header' },
    el('img', { src: logoSrc || 'uploads/charsim_logo.svg', alt: 'CharSim', className: 'mobile-brand-logo' }),
    el('div', { className: 'mobile-profile-wrap' },
      profileMenuOpen ? el(ProfileMenu, { currentUser, userAvatar, userProfile, onOpenChangelog, onOpenPersona, onOpenSettings, onViewAll }) : null,
      el('button', { type: 'button', className: 'mobile-profile-button', onClick: onToggleProfileMenu, 'aria-label': 'Open profile menu', 'aria-expanded': profileMenuOpen },
        el(Avatar, { src: userAvatar, alt: 'Your profile', className: 'mobile-avatar' })
      )
    )
  );
}

function RecentChatsPage({ conversations, userChatCounts, countsLoading, onSelectCharacter, onDeleteChat, onClearRecentChats }) {
  const groups = groupChatsByTime(conversations);
  const sections = [
    ['hour', 'Past hour'],
    ['day', 'Past day'],
    ['threeDays', 'Past 3 days'],
    ['older', 'Older']
  ];
  const hasChats = sections.some(([key]) => groups[key].length);
  const renderChat = conversation => {
    const character = conversation.character;
    const characterId = getCharacterKey(character);
    const total = Math.max(1, Number(userChatCounts && userChatCounts[String(characterId)]) || 0);
    return el('div', { className: 'recent-chat-row card', key: String(characterId) },
      el('button', {
        type: 'button',
        className: 'recent-chat-open',
        onClick: () => onSelectCharacter(character),
        'aria-label': 'Open chat with ' + character.name
      },
        el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'recent-chat-avatar' }),
        el('span', { className: 'recent-chat-copy' },
          el('strong', null, character.name),
          el('span', { className: 'recent-chat-total' }, countsLoading ? 'Loading chat total…' : total + (total === 1 ? ' chat' : ' chats'))
        ),
        el(Icon, { name: 'arrow', size: 17, className: 'recent-chat-arrow' })
      ),
      el('button', {
        type: 'button',
        className: 'recent-chat-delete',
        onClick: () => onDeleteChat(character),
        'aria-label': 'Remove ' + character.name + ' from recent chats'
      }, el(Icon, { name: 'trash', size: 17 }))
    );
  };

  return el('section', { className: 'recent-chats-page' },
    el('div', { className: 'page-heading recent-chats-heading' },
      el('h1', null, 'Recent chats'),
      hasChats ? el('button', { type: 'button', className: 'recent-chats-clear', onClick: onClearRecentChats },
        el(Icon, { name: 'trash', size: 15 }), 'Clear chats'
      ) : null
    ),
    !hasChats
      ? el('div', { className: 'empty-state card recent-chats-empty' },
          el('div', { className: 'empty-icon' }, el(Icon, { name: 'message', size: 24 })),
          el('h3', null, 'No recent chats'),
          el('p', null, 'Chats you start will show up here.')
        )
      : el(React.Fragment, null,
          sections.map(([key, label]) => groups[key].length
            ? el('section', { className: 'recent-chat-group', key },
                el('h2', null, label),
                el('div', { className: 'recent-chat-list' }, groups[key].map(renderChat))
              )
            : null
          )
        )
  );
}

function MobileNav({ currentTab, onHomeClick, onSearchClick, onRoomsClick, onRecentClick, onCreateClick }) {
  const navItem = (tab, label, iconName, onClick) => {
    const active = currentTab === tab || (tab === 'home' && currentTab === 'collection');
    return el('button', {
      type: 'button',
      className: 'mobile-nav-item' + (active ? ' active' : ''),
      onClick,
      'aria-label': label,
      'aria-current': active ? 'page' : undefined
    },
      el(Icon, { name: iconName, size: 20 }),
      el('span', null, label)
    );
  };
  return el('nav', { className: 'mobile-nav', 'aria-label': 'Main navigation' },
    navItem('home', 'Discover', 'compass', onHomeClick),
    navItem('search', 'Search', 'search', onSearchClick),
    el('button', { type: 'button', className: 'mobile-nav-create', onClick: onCreateClick, 'aria-label': 'Create character', title: 'Create character' },
      el(Icon, { name: 'plus', size: 25 })
    ),
    navItem('rooms', 'Rooms', 'users', onRoomsClick),
    navItem('recentChats', 'Chats', 'message', onRecentClick)
  );
}

// if this works i give @locksiteup a bigggg kiss

function ErrorScreen({ onRetry }) {
  return el('div', { className: 'error-screen' },
    el('div', { className: 'error-screen-inner' },
      el('div', { className: 'error-screen-icon' }, el(Icon, { name: 'retry', size: 40 })),
      el('h1', { className: 'error-screen-title' }, 'Something went wrong'),
      el('p', { className: 'error-screen-subtitle' }, 'We couldn\u2019t load the characters. Please refresh to try again.'),
      el('button', { type: 'button', className: 'primary-action error-screen-retry', onClick: onRetry }, 'Refresh')
    )
  );
}

function SkeletonLayout() {
  const skeletonCard = (key) => el('div', { key, className: 'skeleton-card card' },
    el('div', { className: 'skeleton skeleton-avatar' }),
    el('div', { className: 'skeleton-lines' },
      el('div', { className: 'skeleton skeleton-line wide' }),
      el('div', { className: 'skeleton skeleton-line' }),
      el('div', { className: 'skeleton skeleton-line short' }),
      el('div', { className: 'skeleton-card-meta' },
        el('div', { className: 'skeleton skeleton-meta-avatar' }),
        el('div', { className: 'skeleton skeleton-line meta-name' }),
        el('div', { className: 'skeleton skeleton-meta-count' })
      )
    )
  );

  const skeletonSection = (key) => el('section', { key, className: 'discover-section explore-section skeleton-explore' },
    el('div', { className: 'section-heading explore-section-heading skeleton-section-heading' },
      el('div', { className: 'skeleton skeleton-section-title' }),
      el('div', { className: 'skeleton skeleton-view-all' })
    ),
    el('div', { className: 'character-grid skeleton-grid' },
      skeletonCard(key + '0'), skeletonCard(key + '1'), skeletonCard(key + '2'), skeletonCard(key + '3')
    )
  );

  return el('div', { className: 'app-shell skeleton-app' },
    el('aside', { className: 'sidebar' },
      el('div', { className: 'brand-lockup' },
        el('div', { className: 'skeleton skeleton-logo' })
      ),
      el('div', { className: 'skeleton skeleton-button' }),
      el('nav', { className: 'sidebar-nav' },
        el('div', { className: 'skeleton skeleton-nav' }),
        el('div', { className: 'skeleton skeleton-nav' }),
        el('div', { className: 'skeleton skeleton-nav' }),
        el('div', { className: 'skeleton skeleton-nav' })
      ),
      el('div', { className: 'sidebar-spacer' }),
      el('div', { className: 'skeleton skeleton-profile' })
    ),
    el('div', { className: 'main-column' },
      el('header', { className: 'mobile-header skeleton-mobile-header' },
        el('div', { className: 'skeleton skeleton-mobile-title' }),
        el('div', { className: 'skeleton skeleton-mobile-avatar' })
      ),
      el('main', { className: 'page-container' },
        el('section', { className: 'featured-section skeleton-featured-section' },
          el('div', { className: 'section-heading skeleton-section-heading' },
            el('div', { className: 'skeleton skeleton-section-title' }),
            el('div', { className: 'skeleton skeleton-featured-count' })
          ),
          el('div', { className: 'featured-carousel skeleton-featured-carousel' },
            el('div', { className: 'skeleton skeleton-featured-arrow' }),
            el('div', { className: 'featured-viewport skeleton-featured-viewport' },
              el('div', { className: 'skeleton skeleton-featured-visual' }),
              el('div', { className: 'skeleton-lines skeleton-featured-lines' },
                el('div', { className: 'skeleton skeleton-line wide' }),
                el('div', { className: 'skeleton skeleton-line' }),
                el('div', { className: 'skeleton skeleton-line short' })
              )
            ),
            el('div', { className: 'skeleton skeleton-featured-arrow' })
          )
        ),
        skeletonSection('trending'),
        skeletonSection('popular'),
        skeletonSection('recent')
      )
    )
  );
}

function App() {
  const [tab, setTab] = useState('home');
  const [characterCollection, setCharacterCollection] = useState('trending');
  const [selectedCharacter, setSelectedCharacter] = useState(null);
  const [selectedUserProfile, setSelectedUserProfile] = useState(null);
  const [characterReturnTab, setCharacterReturnTab] = useState('home');
  const [editingCharacter, setEditingCharacter] = useState(null);
  const [editingCharacterId, setEditingCharacterId] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [currentUserChecked, setCurrentUserChecked] = useState(false);
  const [chatHistory, setChatHistory] = useState(loadChatHistory);
  const [userChatCounts, setUserChatCounts] = useState({});
  const [userChatCountsLoading, setUserChatCountsLoading] = useState(false);
  const [rooms, setRooms] = useState(loadRooms);
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [userProfile, setUserProfile] = useState(loadUserProfile);
  const [personas, setPersonas] = useState(() => loadStoredPersonas());
  const [activePersonaId, setActivePersonaId] = useState(loadActivePersonaId);
  const syncedBaseUserRef = useRef(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appSettings, setAppSettings] = useState(loadAppSettings);
  const activeTheme = ['default', 'light', 'green', 'classic'].includes(appSettings.theme) ? appSettings.theme : 'default';
  const logoSrc = activeTheme === 'light' ? 'uploads/charsim_light_logo.svg' : activeTheme === 'green' ? 'uploads/charsim_green_logo.svg' : activeTheme === 'classic' ? 'uploads/charsim_classic_logo.svg' : 'uploads/charsim_logo.svg';
  const [personaEditing, setPersonaEditing] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [deleteRoom, setDeleteRoom] = useState(null);
  const [deleteCharacter, setDeleteCharacter] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deletingCharacter, setDeletingCharacter] = useState(false);
  const [deletedCharacter, setDeletedCharacter] = useState(null);
  const [recoveringCharacter, setRecoveringCharacter] = useState(false);
  const [recoverError, setRecoverError] = useState('');
  const [featuredActionId, setFeaturedActionId] = useState(null);
  const [messageCountModalOpen, setMessageCountModalOpen] = useState(false);
  const [messageCountAdminValue, setMessageCountAdminValue] = useState(0);
  const [savingMessageCount, setSavingMessageCount] = useState(false);
  const [messageCountAdminError, setMessageCountAdminError] = useState('');
  const [messageCountAdminCharacterId, setMessageCountAdminCharacterId] = useState(null);
  const [bulletinComposerOpen, setBulletinComposerOpen] = useState(false);
  const [selectedPollBulletin, setSelectedPollBulletin] = useState(null);
  const [reportCharacter, setReportCharacter] = useState(null);
  const [adminReports, setAdminReports] = useState([]);
  const [adminReportsLoading, setAdminReportsLoading] = useState(false);
  const [adminReportsError, setAdminReportsError] = useState('');
  const [reportActionId, setReportActionId] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    persona: '',
    scenario: '',
    firstMessage: '',
    visibility: 'public',
    characterImageUrl: '',
    tags: [],
    exampleMessages: [],
    deleted: false
  });
  const [uploadError, setUploadError] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [creatingCharacter, setCreatingCharacter] = useState(false);
  const [createError, setCreateError] = useState('');

  useEffect(() => {
    getCurrentUser().then(user => {
      setCurrentUser(user);
      setCurrentUserChecked(true);
    });
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);

  useEffect(() => {
    if (tab !== 'recentChats') return;
    if (!currentUser || currentUser.username === 'anonymous') {
      setUserChatCounts({});
      setUserChatCountsLoading(false);
      return;
    }
    let active = true;
    setUserChatCountsLoading(true);
    apiJson('/api/chat-sessions')
      .then(response => {
        if (!active) return;
        const nextCounts = {};
        (response.counts || []).forEach(row => {
          nextCounts[String(row.character_id)] = Number(row.count) || 0;
        });
        setUserChatCounts(nextCounts);
      })
      .catch(error => {
        if (active) {
          console.error('Unable to load personal chat totals:', error);
          setUserChatCounts({});
        }
      })
      .finally(() => { if (active) setUserChatCountsLoading(false); });
    return () => { active = false; };
  }, [tab, currentUser]);

  const { data: remotePersonaRecords, refresh: refreshPersonas } = useAppRecords('personas', currentUser && currentUser.id);

  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
  }, [activeTheme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(appSettings));
    } catch (error) {
      console.error('Unable to save app settings:', error);
    }
  }, [appSettings]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(chatHistory));
    } catch (error) {
      console.error('Unable to save chat history:', error);
    }
  }, [chatHistory]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ROOMS_STORAGE_KEY, JSON.stringify(rooms));
    } catch (error) {
      console.error('Unable to save rooms:', error);
    }
  }, [rooms]);

  useEffect(() => {
    if (!currentUser) {
      setPersonas([]);
      setActivePersonaId('none');
      return;
    }
    const localPersonas = loadStoredPersonas(currentUser);
    const legacyProfile = loadUserProfile();
    const remotePersonas = (remotePersonaRecords || []).map(record =>
      normalizePersona(record, currentUser, legacyProfile)
    );
    const localNormalized = localPersonas.map(record =>
      normalizePersona(record, currentUser, legacyProfile)
    );
    const base = remotePersonas.find(persona => persona.isBase) ||
      localNormalized.find(persona => persona.isBase) ||
      makeBasePersona(currentUser, legacyProfile);
    const custom = [...remotePersonas, ...localNormalized]
      .filter(persona => !persona.isBase)
      .reduce((result, persona) => {
        if (!result.some(existing => existing.id === persona.id)) result.push(persona);
        return result;
      }, []);
    const nextPersonas = [base, ...custom];
    setPersonas(nextPersonas);
    setActivePersonaId(previous => {
      const requested = loadActivePersonaId(currentUser) || previous;
      return nextPersonas.some(persona => persona.id === requested) ? requested : base.id;
    });
    if (
      currentUser &&
      currentUser.id &&
      currentUser.username !== 'anonymous' &&
      !remotePersonas.some(persona => persona.isBase) &&
      syncedBaseUserRef.current !== currentUser.id
    ) {
      syncedBaseUserRef.current = currentUser.id;
      saveAppRecord('personas', {
        id: currentUser.id,
        persona_id: currentUser.id,
        user_id: currentUser.id,
        username: currentUser.username || '',
        name: base.name,
        chatName: base.chatName,
        persona: base.persona,
        avatar_url: '',
        is_base: true,
        updated_at: new Date().toISOString()
      }).then(refreshPersonas).catch(error => {
        syncedBaseUserRef.current = null;
        console.error('Unable to create base persona:', error);
      });
    }
  }, [remotePersonaRecords, currentUser, refreshPersonas]);

  useEffect(() => {
    const active = personas.find(persona => persona.id === activePersonaId) || personas[0];
    if (!active) return;
    setUserProfile(previous => previous && previous.id === active.id ? previous : active);
    try {
      window.localStorage.setItem(getPersonaStorageKey(USER_PERSONAS_STORAGE_KEY, currentUser), JSON.stringify(personas));
      window.localStorage.setItem(getPersonaStorageKey(ACTIVE_PERSONA_STORAGE_KEY, currentUser), active.id);
      if (currentUser) {
        window.localStorage.removeItem(USER_PERSONAS_STORAGE_KEY);
        window.localStorage.removeItem(ACTIVE_PERSONA_STORAGE_KEY);
        window.localStorage.removeItem(USER_PERSONA_STORAGE_KEY);
      }
    } catch (error) {
      console.error('Unable to save personas locally:', error);
    }
  }, [personas, activePersonaId, currentUser]);

  const [allCharacters, setAllCharacters] = useState([]);
  const [charactersLoading, setCharactersLoading] = useState(true);

  const [chatCounts, setChatCounts] = useState([]);
  const [countsLoading, setCountsLoading] = useState(true);
  const refreshChatCounts = useCallback(async () => {
    const countResponse = await apiJson('/api/chat-counts');
    setChatCounts(countResponse.counts || []);
    setCountsLoading(false);
  }, []);
  const refreshNewDatabase = useCallback(async () => {
    try {
      const characters = await loadApiCharacters();
      setAllCharacters(characters);

      await refreshChatCounts();
    } catch (error) {
      console.error('Unable to load the new database:', error);

    } finally {
      setCharactersLoading(false);
      setCountsLoading(false);
    }
  }, [refreshChatCounts]);
  useEffect(() => {
    refreshNewDatabase();
    const interval = setInterval(refreshNewDatabase, 30000);
    return () => clearInterval(interval);
  }, [refreshNewDatabase]);
  const { data: allReviews, loading: reviewsLoading, refresh: refreshReviews } = useAppRecords('reviews');
  const { data: featuredRecords, loading: featuredLoading, refresh: refreshFeatured } = useAppRecords('featured');
  const { data: bulletinRecords, loading: bulletinsLoading, refresh: refreshBulletins } = useAppRecords('announcements');
  const { data: bulletinVotes, loading: bulletinVotesLoading, refresh: refreshBulletinVotes } = useAppRecords('poll_votes');
  const { data: changelogRecords, loading: changelogsLoading, refresh: refreshChangelogs } = useAppRecords('changelogs');
  const [appReady, setAppReady] = useState(false);
  useEffect(() => {
    if (charactersLoading || reviewsLoading || featuredLoading || countsLoading || bulletinsLoading || bulletinVotesLoading || changelogsLoading || appReady) return;
    const timer = setTimeout(() => setAppReady(true), 100);
    return () => clearTimeout(timer);
  }, [charactersLoading, reviewsLoading, featuredLoading, countsLoading, bulletinsLoading, bulletinVotesLoading, changelogsLoading, appReady]);
  useEffect(() => {
    // safety net: never hold the skeleton longer than 8s even if a collection stalls
    const fallback = setTimeout(() => setAppReady(true), 8000);
    return () => clearTimeout(fallback);
  }, []);
  const globalCounts = useMemo(() => buildGlobalCounts(chatCounts), [chatCounts]);
  const { data: profileRecords, refresh: refreshProfileDescriptions } = useAppRecords(
    'profile_descriptions',
    selectedUserProfile && selectedUserProfile.id
  );
  const selectedUserDescription = useMemo(() => {
    if (!selectedUserProfile) return '';
    const record = profileRecords && profileRecords[0];
    return (record && record.description) || '';
  }, [profileRecords, selectedUserProfile]);

  const saveUserDescription = useCallback(async (description) => {
    if (!currentUser) return;
    const clean = (description || '').slice(0, 200);
    try {
      await saveAppRecord('profile_descriptions', {
        id: currentUser.id,
        user_id: currentUser.id,
        username: currentUser.username || '',
        description: clean,
        updated_at: new Date().toISOString()
      });
      await refreshProfileDescriptions();
    } catch (error) {
      console.error('Unable to save profile description:', error);
    }
  }, [currentUser, refreshProfileDescriptions]);
  const incrementGlobalCount = async (character, sessionId) => {
    if (!currentUser || !character || !sessionId) return;
    const characterId = character.id || character.name;
    if (!characterId) return;
    try {
      await apiJson('/api/chat-sessions', {
        method: 'POST',
        body: JSON.stringify({ character_id: String(characterId), session_id: sessionId })
      });
      await refreshChatCounts();
    } catch (error) {
      console.error('Unable to record chat session:', error);
    }
  };
  const publicCharacters = useMemo(
    () => (allCharacters || []).filter(character => character.visibility === 'public' && !isCharacterDeleted(character)),
    [allCharacters]
  );
  const exploreCollections = useMemo(
    () => buildExploreCollections(publicCharacters, globalCounts, chatCounts, chatHistory),
    [publicCharacters, globalCounts, chatCounts, chatHistory]
  );
  const canManageFeatured = Boolean(currentUser && currentUser.id === FEATURED_CURATOR_ID);
  const refreshAdminReports = useCallback(async () => {
    if (!canManageFeatured) return;
    setAdminReportsLoading(true);
    setAdminReportsError('');
    try {
      const response = await apiJson('/api/admin/reports');
      setAdminReports(response.reports || []);
    } catch (error) {
      setAdminReportsError(error.message || 'Unable to load reports.');
    } finally {
      setAdminReportsLoading(false);
    }
  }, [canManageFeatured]);
  useEffect(() => {
    if (tab === 'dashboard' && canManageFeatured) refreshAdminReports();
  }, [tab, canManageFeatured, refreshAdminReports]);
  const activeBulletin = useMemo(
    () => [...(bulletinRecords || [])]
      .filter(record => record && record.user_id === FEATURED_CURATOR_ID)
      .sort((a, b) => getActivityTime(b) - getActivityTime(a))[0] || null,
    [bulletinRecords]
  );
  const curatorChangelogs = useMemo(
    () => [...(changelogRecords || [])]
      .filter(record => record && record.user_id === FEATURED_CURATOR_ID)
      .sort((a, b) => getChangelogDateTime(b) - getChangelogDateTime(a) || getActivityTime(b) - getActivityTime(a)),
    [changelogRecords]
  );
  const featuredCharacters = useMemo(() => {
    const publicById = new Map(
      publicCharacters
        .filter(character => character.id)
        .map(character => [character.id, character])
    );
    return (featuredRecords || [])
      .filter(record =>
        record &&
        record.id &&
        record.id.startsWith('featured--') &&
        record.user_id === FEATURED_CURATOR_ID &&
        publicById.has(record.character_id)
      )
      .sort((a, b) => {
        const positionDifference = Number(a.position || 0) - Number(b.position || 0);
        return positionDifference || new Date(a.created_at || 0) - new Date(b.created_at || 0);
      })
      .slice(0, MAX_FEATURED_CHARACTERS)
      .map(record => publicById.get(record.character_id));
  }, [featuredRecords, publicCharacters]);
  const featuredCharacterIds = useMemo(
    () => featuredCharacters.map(character => character.id || character.name),
    [featuredCharacters]
  );
  const ownedCharacters = useMemo(() => {
    if (!allCharacters || !currentUser) return [];
    return allCharacters.filter(character =>
      character.user_id === currentUser.id || character.username === currentUser.username
    );
  }, [allCharacters, currentUser]);
  const myCharacters = useMemo(
    () => ownedCharacters.filter(character => !isCharacterDeleted(character)),
    [ownedCharacters]
  );
  const roomCharacters = useMemo(() => {
    const byKey = new Map();
    (allCharacters || [])
      .filter(character =>
        !isCharacterDeleted(character) &&
        (character.visibility === 'public' || isCharacterOwner(character, currentUser))
      )
      .forEach(character => {
        const key = getCharacterKey(character);
        if (key && !byKey.has(key)) byKey.set(key, character);
      });
    return Array.from(byKey.values());
  }, [allCharacters, currentUser]);
  const visibleChatHistory = useMemo(() => {
    const deletedKeys = new Set(
      (allCharacters || [])
        .filter(isCharacterDeleted)
        .map(character => String(getCharacterKey(character)))
    );
    return Object.fromEntries(
      Object.entries(chatHistory || {}).filter(([, conversation]) => {
        const character = conversation && conversation.character;
        const key = getCharacterKey(character);
        return character && !isCharacterDeleted(character) &&
          (key === null || key === undefined || !deletedKeys.has(String(key)));
      })
    );
  }, [allCharacters, chatHistory]);
  const visibleRooms = useMemo(() => {
    const deletedKeys = new Set(
      (allCharacters || [])
        .filter(isCharacterDeleted)
        .map(character => String(getCharacterKey(character)))
    );
    return (rooms || []).filter(savedRoom =>
      !(savedRoom.characters || []).some(character => {
        const key = getCharacterKey(character);
        return isCharacterDeleted(character) ||
          (key !== null && key !== undefined && deletedKeys.has(String(key)));
      })
    );
  }, [allCharacters, rooms]);

  useEffect(() => {
    if (!selectedCharacter || !allCharacters || !allCharacters.length) return;
    const selectedKey = getCharacterKey(selectedCharacter);
    const storedCharacter = allCharacters.find(character =>
      String(getCharacterKey(character)) === String(selectedKey)
    );
    if (!storedCharacter || !isCharacterDeleted(storedCharacter)) return;
    setSelectedCharacter(null);
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setTab(characterReturnTab || 'home');
  }, [allCharacters, selectedCharacter, characterReturnTab]);

  const goHome = () => {
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('home');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('home');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
    setCharacterCollection('trending');
  };
  const openSearch = () => {
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('search');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('search');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const openCharacterCollection = (collection) => {
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('collection');
    setCharacterCollection(collection);
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('collection');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const goRooms = () => {
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('home');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('rooms');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const goRecentChats = () => {
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('recentChats');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('recentChats');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const openChangelog = () => {
    setProfileMenuOpen(false);
    setChangelogOpen(true);
  };
  const goDashboard = () => {
    if (!canManageFeatured) return;
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('home');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('dashboard');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const openCreate = () => {
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setCharacterReturnTab('home');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setSelectedRoomId(null);
    setTab('create');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const openMine = () => {
    if (!currentUser || !currentUser.username) return;
    openUserProfile(currentUser);
  };
  const openUserProfile = (profile) => {
    const nextProfile = profile && profile.username
      ? {
          id: profile.id || profile.user_id || null,
          username: profile.username,
          avatar_url: getUserAvatar(profile.username, profile.avatar_url)
        }
      : null;
    if (!nextProfile) return;
    setSelectedCharacter(null);
    setSelectedUserProfile(nextProfile);
    setCharacterReturnTab('profile');
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setTab('profile');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const openProfileMenu = () => {
    setProfileMenuOpen(previous => !previous);
    setPersonaEditing(false);
  };
  const openPersona = () => {
    setProfileMenuOpen(false);
    setPersonaEditing(true);
  };
  const openSettings = () => {
    setProfileMenuOpen(false);
    setSettingsOpen(true);
  };
  const updateAppSetting = (key, value) => {
    setAppSettings(previous => ({ ...previous, [key]: value }));
  };
  const closePersona = () => setPersonaEditing(false);
  const selectPersona = useCallback((persona) => {
    if (!persona) return;
    setActivePersonaId(persona.id);
    setUserProfile(persona);
  }, []);
  const savePersona = async (nextPersona) => {
    if (!nextPersona) return;
    const isBase = Boolean(nextPersona.isBase);
    const personaId = isBase
      ? ((currentUser && currentUser.id) || 'base')
      : (nextPersona.id || 'persona-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
    const normalizedPersona = {
      id: personaId,
      user_id: currentUser && currentUser.id ? currentUser.id : null,
      chatName: (nextPersona.chatName || '').trim() || (currentUser && currentUser.username) || 'You',
      persona: (nextPersona.persona || '').trim(),
      avatarUrl: isBase
        ? (currentUser && currentUser.avatar_url) || getUserAvatar(currentUser && currentUser.username)
        : (nextPersona.avatarUrl || getWebsimAvatar(currentUser)),
      isBase
    };
    normalizedPersona.name = normalizedPersona.chatName;
    const nextPersonas = personas.some(persona => persona.id === personaId)
      ? personas.map(persona => persona.id === personaId ? normalizedPersona : persona)
      : [...personas, normalizedPersona];
    setPersonas(nextPersonas);
    selectPersona(normalizedPersona);
    if (currentUser && currentUser.id && currentUser.username !== 'anonymous') {
      try {
        await saveAppRecord('personas', {
          id: personaId,
          persona_id: personaId,
          user_id: currentUser.id,
          username: currentUser.username || '',
          name: normalizedPersona.name,
          chatName: normalizedPersona.chatName,
          persona: normalizedPersona.persona,
          avatar_url: isBase ? '' : normalizedPersona.avatarUrl,
          is_base: isBase,
          updated_at: new Date().toISOString()
        });
        await refreshPersonas();
      } catch (error) {
        console.error('Unable to save persona:', error);
      }
    }
    setPersonaEditing(false);
  };
  const deletePersona = async (persona) => {
    if (!persona || persona.isBase) return;
    if (currentUser && persona.id) {
      try {
        await removeAppRecord('personas', persona.id);
        await refreshPersonas();
      } catch (error) {
        console.error('Unable to delete persona:', error);
        return;
      }
    }
    const nextPersonas = personas.filter(existing => existing.id !== persona.id);
    setPersonas(nextPersonas);
    if (activePersonaId === persona.id) {
      const fallback = nextPersonas.find(existing => existing.isBase) || nextPersonas[0];
      if (fallback) selectPersona(fallback);
    }
  };

  const toggleFeaturedCharacter = async (character) => {
    if (!canManageFeatured || !character || !character.id || featuredActionId) return;
    const characterId = character.id;
    const featuredKey = 'featured--' + characterId;
    const existingRecord = (featuredRecords || []).find(record =>
      record.id === featuredKey
    );
    if (!existingRecord && featuredCharacters.length >= MAX_FEATURED_CHARACTERS) return;

    setFeaturedActionId(characterId);
    try {
      if (existingRecord) {
        await removeAppRecord('featured', existingRecord.id);
        await refreshFeatured();
      } else {
        const curatorRecords = (featuredRecords || []).filter(record =>
          record.id && record.id.startsWith('featured--')
        );
        const nextPosition = curatorRecords.reduce(
          (highest, record) => Math.max(highest, Number(record.position) || 0),
          -1
        ) + 1;
        await saveAppRecord('featured', {
          id: featuredKey,
          character_id: characterId,
          position: nextPosition,
          curator_id: FEATURED_CURATOR_ID,
          user_id: FEATURED_CURATOR_ID,
          username: currentUser && currentUser.username || ''
        });
        await refreshFeatured();
      }
    } catch (error) {
      console.error('Unable to update featured characters:', error);
    } finally {
      setFeaturedActionId(null);
    }
  };

  const openMessageCountAdmin = async (characterId) => {
    if (!canManageFeatured || !characterId) return;
    setMessageCountAdminError('');
    setMessageCountAdminCharacterId(characterId);
    try {
      const response = await apiJson('/api/chat-counts?details=1&character_id=' + encodeURIComponent(characterId));
      setMessageCountAdminValue(response.count || 0);
    } catch (error) {
      setMessageCountAdminError(error.message || 'Unable to load the reply total.');
      setMessageCountAdminValue(0);
    }
    setMessageCountModalOpen(true);
  };

  const saveMessageCount = async count => {
    if (!canManageFeatured || !messageCountAdminCharacterId || savingMessageCount) return;
    setSavingMessageCount(true);
    setMessageCountAdminError('');
    try {
      const response = await apiJson('/api/chat-counts', {
        method: 'PUT',
        body: JSON.stringify({ character_id: messageCountAdminCharacterId, count })
      });
      setMessageCountAdminValue(response.count);
      await refreshChatCounts();
      setMessageCountModalOpen(false);
    } catch (error) {
      setMessageCountAdminError(error.message || 'Unable to update the reply total.');
    } finally {
      setSavingMessageCount(false);
    }
  };


  const publishBulletin = async bulletin => {
    if (!canManageFeatured || !currentUser) return;
    const type = getBulletinType(bulletin.type);
    const existingRecords = [...(bulletinRecords || [])]
      .filter(record => record && record.user_id === FEATURED_CURATOR_ID);
    for (const record of existingRecords) {
      if (record && record.id) {
        try {
          await Promise.all((bulletinVotes || []).filter(vote => vote.bulletin_id === record.id && vote.id)
          .map(vote => removeAppRecord('poll_votes', vote.id)));
        } catch (error) {
          console.error('Unable to clear votes for old bulletin:', error);
        }
        try {
          await removeAppRecord('announcements', record.id);
        } catch (error) {
          console.error('Unable to delete old bulletin:', error);
        }
      }
    }
    await saveAppRecord('announcements', {
      id: 'bulletin--' + Date.now() + '--' + Math.random().toString(36).slice(2, 8),
      type,
      theme: getBulletinTheme(bulletin.theme),
      title: bulletin.title,
      pollTitle: type === 'poll' ? bulletin.pollTitle : '',
      text: type === 'announcement' ? bulletin.text : '',
      optionOne: type === 'poll' ? bulletin.optionOne : '',
      optionTwo: type === 'poll' ? bulletin.optionTwo : '',
      user_id: FEATURED_CURATOR_ID,
      username: currentUser.username || ''
    });
    await Promise.all([refreshBulletins(), refreshBulletinVotes()]);
    setBulletinComposerOpen(false);
  };

  const deleteBulletin = async bulletin => {
    if (!canManageFeatured || !bulletin || !bulletin.id) return;
    try {
      await Promise.all((bulletinVotes || []).filter(vote => vote.bulletin_id === bulletin.id && vote.id)
        .map(vote => removeAppRecord('poll_votes', vote.id)));
    } catch (error) {
      console.error('Unable to clear votes:', error);
    }
    try {
      await removeAppRecord('announcements', bulletin.id);
      await Promise.all([refreshBulletins(), refreshBulletinVotes()]);
    } catch (error) {
      console.error('Unable to delete bulletin:', error);
    }
  };

  const publishChangelog = async changelog => {
    if (!canManageFeatured || !currentUser || currentUser.id !== FEATURED_CURATOR_ID) return;
    await saveAppRecord('changelogs', {
      id: 'changelog--' + Date.now() + '--' + Math.random().toString(36).slice(2, 8),
      title: changelog.title,
      text: changelog.text,
      date: changelog.date,
      thumbnail_url: changelog.thumbnailUrl || '',
      user_id: FEATURED_CURATOR_ID,
      curator_id: FEATURED_CURATOR_ID,
      username: currentUser.username || ''
    });
    await refreshChangelogs();
  };

  const castBulletinVote = async (bulletin, option) => {
    if (!currentUser || !bulletin || !bulletin.id || !['one', 'two'].includes(option)) return;
    await saveAppRecord('poll_votes', {
      id: bulletin.id + '--' + currentUser.id,
      bulletin_id: bulletin.id,
      option,
      user_id: currentUser.id,
      username: currentUser.username || ''
    });
    await refreshBulletinVotes();
  };

  const handleImageUpload = async (event) => {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(file.name);
    if (!isImage) {
      input.value = '';
      setUploadError('Please upload an image file');
      return;
    }
    setUploadingImage(true);
    try {
      const url = await uploadImage(file);
      setFormData(previous => ({ ...previous, characterImageUrl: url }));
      setUploadError('');
    } catch (error) {
      console.error('Error uploading image:', error);
      input.value = '';
      setUploadError('Failed to upload image' + (error && error.message ? ': ' + error.message : ''));
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const characterData = {
      name: formData.name,
      description: formData.description,
      persona: formData.persona,
      scenario: formData.scenario,
      firstMessage: formData.firstMessage,
      visibility: formData.visibility,
      avatarUrl: formData.characterImageUrl || dicebearAvatar(formData.name),
      tags: formData.tags,
      exampleMessages: formData.exampleMessages,
      deleted: false,
      updated_at: new Date().toISOString()
    };
    setCreateError('');
    setCreatingCharacter(true);
    try {
      if (editingCharacter) {
        const characterId = editingCharacterId ?? editingCharacter.id;
        if (characterId === null || characterId === undefined || characterId === '') {
          setUploadError('This character is missing its database ID. Refresh the page and try again.');
          setCreatingCharacter(false);
          return;
        }
        await apiJson('/api/characters/' + encodeURIComponent(characterId), {
          method: 'PUT',
          body: JSON.stringify({ character: { ...characterData, deleted: isCharacterDeleted(editingCharacter) } })
        });
        await refreshNewDatabase();
      } else {
        const response = await apiJson('/api/characters', {
          method: 'POST',
          body: JSON.stringify({ character: characterData })
        });
        const created = response.character;
        await refreshNewDatabase();
        setFormData({
          name: '',
          description: '',
          persona: '',
          scenario: '',
          firstMessage: '',
          visibility: 'public',
          characterImageUrl: '',
          tags: [],
          exampleMessages: [],
          deleted: false
        });
        setUploadError('');
        if (currentUser && currentUser.username) {
          setSelectedUserProfile({
            id: currentUser.id || null,
            username: currentUser.username,
            avatar_url: getUserAvatar(currentUser.username, currentUser.avatar_url)
          });
        }
        setCreatingCharacter(false);
        openCharacterPage(
          created || { ...characterData, created_at: new Date().toISOString() },
          currentUser ? 'profile' : 'home'
        );
        return;
      }
    } catch (error) {
      console.error('Unable to save character:', error);
      setCreatingCharacter(false);
      if (editingCharacter) {
        setUploadError('Failed to save character. Please try again.');
      } else {
        setCreateError(error && error.message ? error.message : 'Something went wrong creating your character. Please refresh the page and try again.');
      }
      return;
    }
    setFormData({
      name: '',
      description: '',
      persona: '',
      scenario: '',
      firstMessage: '',
      visibility: 'public',
      characterImageUrl: '',
      tags: [],
      exampleMessages: [],
      deleted: false
    });
    setUploadError('');
    setCreatingCharacter(false);
    if (editingCharacter) {
      const updatedCharacter = { ...editingCharacter, ...characterData };
      setSelectedCharacter(updatedCharacter);
      setEditingCharacter(null);
      setEditingCharacterId(null);
      setTab('character');
    }
  };

  const handleFormChange = (event) => {
    setFormData(previous => ({ ...previous, [event.target.name]: event.target.value }));
  };
  const toggleTag = (tag) => {
    setFormData(previous => {
      const exists = previous.tags.some(item => item.label === tag.label);
      return {
        ...previous,
        tags: exists ? previous.tags.filter(item => item.label !== tag.label) : [...previous.tags, tag]
      };
    });
  };
  const addExampleMessage = (example) => {
    setFormData(previous => ({
      ...previous,
      exampleMessages: [...previous.exampleMessages, example]
    }));
  };
  const removeExampleMessage = (index) => {
    setFormData(previous => ({
      ...previous,
      exampleMessages: previous.exampleMessages.filter((_, i) => i !== index)
    }));
  };

  const websimUserAvatar = currentUser && currentUser.avatar_url
    ? currentUser.avatar_url
    : (currentUser
        ? `https://images.websim.com/avatar/${currentUser.username}`
        : FALLBACK_AVATAR);
  const userAvatar = userProfile && userProfile.avatarUrl
    ? userProfile.avatarUrl
    : websimUserAvatar;

  const openChat = (character, fresh = false) => {
    if (!character || isCharacterDeleted(character)) return;
    const characterId = character.id || character.name;
    const personaSnapshot = {
      id: userProfile.id || activePersonaId,
      chatName: userProfile.chatName || 'You',
      persona: userProfile.persona || '',
      avatarUrl: userProfile.avatarUrl || userAvatar
    };
    setConfirmOverwrite(false);
    setChatHistory(previous => {
      const prior = previous[characterId];
      const persistedCount = prior && typeof prior.messageCount === 'number'
        ? prior.messageCount
        : (fresh ? 1 : prior && Array.isArray(prior.messages) ? prior.messages.length : null);
      return {
        ...previous,
        [characterId]: fresh || !prior
          ? {
              character,
              messages: [{
                role: 'assistant',
                content: character.firstMessage,
                personaId: personaSnapshot.id,
                personaSnapshot
              }],
              messageCount: persistedCount ?? 1,
              chatSessionId: makeChatSessionId(),
              updatedAt: Date.now()
            }
          : { ...prior, character, chatSessionId: prior.chatSessionId || makeChatSessionId() }
      };
    });
    setSelectedCharacter(character);
    setTab('chat');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
    setDeleteCharacter(null);
  };
  const openRoom = (roomId) => {
    if (!roomId) return;
    setSelectedRoomId(roomId);
    setSelectedCharacter(null);
    setSelectedUserProfile(null);
    setTab('rooms');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const createRoom = (characters, name) => {
    if (!characters || characters.length < 2 || characters.length > MAX_ROOM_CHARACTERS) return;
    const now = Date.now();
    const nextRoom = {
      id: 'room-' + now + '-' + Math.random().toString(36).slice(2, 8),
      title: (name && name.trim()) ? name.trim() : getRoomTitle(characters),
      characters,
      messages: characters.map(character => ({
        role: 'assistant',
        speakerId: getCharacterKey(character),
        speakerName: character.name,
        avatarUrl: character.avatarUrl,
        content: character.firstMessage || 'The room is quiet, waiting for a first word.'
      })),
      createdAt: now,
      updatedAt: now
    };
    setRooms(previous => [nextRoom, ...previous]);
    setSelectedRoomId(nextRoom.id);
    setSelectedCharacter(null);
    setTab('rooms');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const updateRoom = (nextRoom) => {
    if (!nextRoom || !nextRoom.id) return;
    setRooms(previous => previous.map(existing => existing.id === nextRoom.id ? nextRoom : existing));
  };
  const openCharacterPage = (character, returnTab = 'home') => {
    if (!character || isCharacterDeleted(character)) return;
    setSelectedCharacter(character);
    if (returnTab !== 'profile') setSelectedUserProfile(null);
    setCharacterReturnTab(returnTab);
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setTab('character');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
    setDeleteCharacter(null);
  };
  const openEdit = (character) => {
    const persistedCharacter = (allCharacters || []).find(candidate =>
      character && character.id && candidate.id === character.id
    ) || (allCharacters || []).find(candidate =>
      character &&
      !character.id &&
      candidate.name === character.name &&
      candidate.created_at === character.created_at &&
      (candidate.user_id === character.user_id || candidate.username === character.username)
    );
    const characterToEdit = persistedCharacter || character;
    const characterId = characterToEdit && characterToEdit.id;
    if (characterId === null || characterId === undefined || characterId === '') {
      setEditingCharacter(null);
      setEditingCharacterId(null);
      setUploadError('This character is missing its database ID. Refresh the page and try again.');
      return;
    }
    setSelectedCharacter(characterToEdit);
    setEditingCharacter(characterToEdit);
    setEditingCharacterId(characterId);
    setFormData({
      name: characterToEdit.name || '',
      description: characterToEdit.description || '',
      persona: characterToEdit.persona || '',
      scenario: characterToEdit.scenario || '',
      firstMessage: characterToEdit.firstMessage || '',
      visibility: characterToEdit.visibility || 'public',
      characterImageUrl: characterToEdit.avatarUrl || '',
      tags: characterToEdit.tags || [],
      exampleMessages: characterToEdit.exampleMessages || []
    });
    setUploadError('');
    setTab('edit');
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const updateChat = (character, messages, generated = false) => {
    const characterId = character.id || character.name;
    const sessionId = (chatHistory[characterId] && chatHistory[characterId].chatSessionId) || makeChatSessionId();
    setChatHistory(previous => {
      const existing = previous[characterId];
      const currentCount = existing && typeof existing.messageCount === 'number'
        ? existing.messageCount
        : (Array.isArray(existing && existing.messages) ? existing.messages.length : (Array.isArray(messages) ? messages.length : 0));
      const messageCount = currentCount + (generated ? 1 : 0);
      return {
        ...previous,
        [characterId]: { character, messages, messageCount, chatSessionId: existing && existing.chatSessionId || sessionId, updatedAt: Date.now() }
      };
    });
    if (generated) incrementGlobalCount(character, sessionId);
  };
  const deleteChat = (character) => {
    const characterId = character && (character.id || character.name);
    if (!characterId) return;
    setChatHistory(previous => {
      const nextHistory = { ...previous };
      delete nextHistory[characterId];
      return nextHistory;
    });
  };
  const clearRecentChats = () => {
    if (!window.confirm('Clear all recent chats? This cannot be undone.')) return;
    setChatHistory({});
    setSelectedCharacter(null);
    if (tab === 'chat') setTab('home');
  };
  const requestDeleteRoom = (savedRoom) => {
    if (!savedRoom || !savedRoom.id) return;
    setDeleteRoom(savedRoom);
  };
  const confirmDeleteRoom = () => {
    if (!deleteRoom || !deleteRoom.id) return;
    setRooms(previous => previous.filter(savedRoom => savedRoom.id !== deleteRoom.id));
    if (selectedRoomId === deleteRoom.id) {
      setSelectedRoomId(null);
      setTab('rooms');
    }
    setDeleteRoom(null);
  };
  const returnFromCharacter = () => {
    setSelectedCharacter(null);
    setEditingCharacter(null);
    setEditingCharacterId(null);
    setTab(characterReturnTab);
    setProfileMenuOpen(false);
    setPersonaEditing(false);
  };
  const closeReportModal = () => setReportCharacter(null);
  const submitCharacterReport = async report => {
    if (!currentUser || !reportCharacter) throw new Error('Sign in to report a character.');
    await apiJson('/api/character-reports', {
      method: 'POST',
      body: JSON.stringify({ character_id: reportCharacter.id, reason: report.reason, explanation: report.explanation })
    });
  };

  const requestDeleteCharacter = (character) => {
    if (!isCharacterOwner(character, currentUser)) return;
    setDeleteError('');
    setDeleteCharacter(character);
  };
  const requestPermanentDeleteCharacter = (character) => {
    if (!canManageFeatured || !character || !character.id) return;
    setDeleteError('');
    setDeleteCharacter(character);
  };

  const selectedRoom = visibleRooms.find(savedRoom => savedRoom.id === selectedRoomId) || null;
  const confirmDeleteCharacter = async () => {
    if (!deleteCharacter || (!isCharacterOwner(deleteCharacter, currentUser) && !canManageFeatured)) return;
    setDeletingCharacter(true);
    setDeleteError('');
    try {
      const characterPath = '/api/characters/' + encodeURIComponent(deleteCharacter.id);
      await apiJson(characterPath, { method: 'DELETE' });
      await Promise.all([refreshNewDatabase(), refreshFeatured(), refreshReviews()]);
      const characterId = deleteCharacter.id || deleteCharacter.name;
      setChatHistory(previous => {
        const nextHistory = { ...previous };
        delete nextHistory[characterId];
        return nextHistory;
      });
      setDeleteCharacter(null);
      goHome();
    } catch (error) {
      console.error('Unable to delete character:', error);
      setDeleteError('Unable to delete this character. Please try again.');
    } finally {
      setDeletingCharacter(false);
    }
  };

  const requestRecoverCharacter = (character) => {
    if (!isCharacterOwner(character, currentUser)) return;
    setRecoverError('');
    setDeletedCharacter(character);
  };

  const recoverCharacter = async () => {
    if (!deletedCharacter || !isCharacterOwner(deletedCharacter, currentUser) || recoveringCharacter) return;
    setRecoveringCharacter(true);
    setRecoverError('');
    try {
      await apiJson('/api/characters/' + encodeURIComponent(deletedCharacter.id), {
        method: 'PUT',
        body: JSON.stringify({ character: { ...deletedCharacter, deleted: false, updated_at: new Date().toISOString() } })
      });
      await refreshNewDatabase();
      setDeletedCharacter(null);
    } catch (error) {
      console.error('Unable to recover character:', error);
      setRecoverError('Unable to recover this character. Please try again.');
    } finally {
      setRecoveringCharacter(false);
    }
  };

  const handleReportAction = async (report, action) => {
    if (!canManageFeatured || !report || reportActionId) return;
    if (action === 'remove_character' && !window.confirm('Permanently remove "' + (report.character_name || 'this character') + '" and resolve its open reports? This cannot be undone.')) return;
    setReportActionId(report.id);
    setAdminReportsError('');
    try {
      await apiJson('/api/admin/reports/' + encodeURIComponent(report.id) + '/action', {
        method: 'POST',
        body: JSON.stringify({ action })
      });
      if (action === 'remove_character') {
        await Promise.all([refreshNewDatabase(), refreshFeatured(), refreshReviews()]);
      }
      await refreshAdminReports();
    } catch (error) {
      setAdminReportsError(error.message || 'Unable to process this report.');
    } finally {
      setReportActionId(null);
    }
  };

  let body;
  if (tab === 'home' || !tab) {
    body = el(HomePage, {
      featuredCharacters,
      exploreCollections,
      activeBulletin,
      conversations: visibleChatHistory,
      globalCounts,
      userProfile: { ...userProfile, username: currentUser && currentUser.username },
      onSelect: (character) => openCharacterPage(character, 'home'),
      onOpenUser: openUserProfile,
      onViewAll: openCharacterCollection,
      onOpenPoll: setSelectedPollBulletin
    });
  } else if (tab === 'search') {
    body = el(CharacterSearchPage, {
      characters: exploreCollections.popular,
      conversations: visibleChatHistory,
      globalCounts,
      userProfile: { ...userProfile, username: currentUser && currentUser.username },
      onSelect: character => openCharacterPage(character, 'search'),
      onOpenUser: openUserProfile,
      onBack: goHome
    });
  } else if (tab === 'collection') {
    const collectionTitles = {
      trending: ['Trending characters', 'Most chatted with characters from the past week'],
      popular: ['Most popular characters', 'Most chatted with characters of all time'],
      recent: ['Recently created', 'The newest characters on Charsim']
    };
    const collectionCopy = collectionTitles[characterCollection] || collectionTitles.trending;
    body = el(CharacterCollectionPage, {
      title: collectionCopy[0],
      description: collectionCopy[1],
      characters: exploreCollections[characterCollection] || [],
      conversations: visibleChatHistory,
      globalCounts,
      userProfile: { ...userProfile, username: currentUser && currentUser.username },
      onSelect: character => openCharacterPage(character, 'collection'),
      onOpenUser: openUserProfile,
      onBack: goHome
    });
  } else if (tab === 'myCharacters') {
    body = el('section', { className: 'collection-page' },
      el(PageHeading, { title: 'My characters', description: 'Characters you have brought to life.' }),
      myCharacters.length
        ? el(CharacterGrid, { characters: myCharacters, conversations: visibleChatHistory, globalCounts, userProfile: { ...userProfile, username: currentUser && currentUser.username }, onSelect: (character) => openCharacterPage(character, 'myCharacters') })
        : el('div', { className: 'empty-state card' },
            el('div', { className: 'empty-icon' }, el(Icon, { name: 'sparkles', size: 24 })),
            el('h3', null, 'Nothing here yet'),
            el('p', null, 'Create a character and start a new world.'),
            el('button', { type: 'button', onClick: openCreate }, el(Icon, { name: 'plus', size: 17 }), 'Create character')
          )
    );
  } else if (tab === 'recentChats') {
    body = el(RecentChatsPage, {
      conversations: visibleChatHistory,
      userChatCounts,
      countsLoading: userChatCountsLoading,
      onSelectCharacter: openChat,
      onDeleteChat: deleteChat,
      onClearRecentChats: clearRecentChats
    });
  } else if (tab === 'profile' && selectedUserProfile) {
    const isOwnProfile = Boolean(currentUser && currentUser.username === selectedUserProfile.username);
    const profileCharacterSource = isOwnProfile ? ownedCharacters : publicCharacters;
    const profileCharacters = profileCharacterSource.filter(character =>
      character.username === selectedUserProfile.username ||
      (selectedUserProfile.id && character.user_id === selectedUserProfile.id)
    );
    body = el(UserProfilePage, {
      profile: selectedUserProfile,
      characters: profileCharacters,
      conversations: visibleChatHistory,
      globalCounts,
      userProfile: { ...userProfile, username: currentUser && currentUser.username },
      currentUser,
      onSelect: character => openCharacterPage(character, 'profile'),
      onOpenDeleted: requestRecoverCharacter,
      onOpenUser: openUserProfile,
      onBack: goHome,
      onCreate: openCreate,
      description: selectedUserDescription,
      onUpdateProfile: saveUserDescription
    });
  } else if (tab === 'character' && selectedCharacter) {
    const characterId = selectedCharacter.id || selectedCharacter.name;
    body = el('section', { className: 'character-detail-page' },
      el(CharacterPage, {
        character: selectedCharacter,
        currentUser,
        userProfile: { ...userProfile, username: currentUser && currentUser.username },
        reviews: allReviews,
        refreshReviews,
        replyCount: getGlobalReplyCount(globalCounts, selectedCharacter),
        hasConversation: !!chatHistory[characterId],
        onStartChat: () => {
          if (chatHistory[characterId]) setConfirmOverwrite(true);
          else openChat(selectedCharacter, true);
        },
        onContinueChat: () => openChat(selectedCharacter),
        onEdit: isCharacterOwner(selectedCharacter, currentUser) ? () => openEdit(selectedCharacter) : null,
        onDelete: isCharacterOwner(selectedCharacter, currentUser) ? () => requestDeleteCharacter(selectedCharacter) : null,
        onReport: currentUser && currentUser.username !== 'anonymous' && !isCharacterOwner(selectedCharacter, currentUser) ? () => setReportCharacter(selectedCharacter) : null,
        onPermanentDelete: canManageFeatured ? () => requestPermanentDeleteCharacter(selectedCharacter) : null,
        onOpenUser: openUserProfile,
        canManageFeatured,
        featuredActionId,
        isFeatured: featuredCharacterIds.includes(selectedCharacter.id),
        featuredCount: featuredCharacters.length,
        onFeatureToggle: toggleFeaturedCharacter,
        onOpenMessageCounts: () => openMessageCountAdmin(selectedCharacter.id),
        onBack: returnFromCharacter,
        backLabel: characterReturnTab === 'profile'
          ? 'Back to profile'
          : characterReturnTab === 'myCharacters'
            ? 'Back to my characters'
            : characterReturnTab === 'search'
              ? 'Back to search'
              : characterReturnTab === 'collection'
                ? 'Back to ' + ({
                    trending: 'trending characters',
                    popular: 'popular characters',
                    recent: 'recently created'
                  }[characterCollection] || 'characters')
            : 'Back to discover'
      })
    );
  } else if (tab === 'create' || tab === 'edit') {
    body = el(CreatePage, {
      formData,
      uploadError,
      uploadingImage,
      creatingCharacter,
      createError,
      onChange: handleFormChange,
      onImageUpload: handleImageUpload,
      onRemoveImage: () => setFormData(previous => ({ ...previous, characterImageUrl: '' })),
      onToggleTag: toggleTag,
      onAddExampleMessage: addExampleMessage,
      onRemoveExampleMessage: removeExampleMessage,
      onSubmit: handleSubmit,
      onBack: editingCharacter ? () => {
        setEditingCharacter(null);
        setEditingCharacterId(null);
        setTab('character');
      } : goHome,
      isEditing: Boolean(editingCharacter),
      showSignInWarning: currentUserChecked && (!currentUser || currentUser.username === 'anonymous')
    });
  } else if (tab === 'rooms') {
    body = el(RoomsPage, {
      rooms: visibleRooms,
      selectedRoom,
      availableCharacters: roomCharacters,
      globalCounts,
      countsLoading,
      userAvatar,
      userProfile: { ...userProfile, username: currentUser && currentUser.username },
      onOpenRoom: openRoom,
      onCreateRoom: createRoom,
      onUpdateRoom: updateRoom,
      onDeleteRoom: requestDeleteRoom,
      onBack: goRooms
    });
  } else if (tab === 'dashboard' && canManageFeatured) {
    body = el(CuratorDashboard, {
      reports: adminReports,
      reportsLoading: adminReportsLoading,
      reportsError: adminReportsError,
      reportActionId,
      onReportAction: handleReportAction,
      activeBulletin,
      onManageBulletin: () => setBulletinComposerOpen(true),
      onPublishChangelog: publishChangelog
    });
  } else if (tab === 'chat' && selectedCharacter) {
    const characterId = selectedCharacter.id || selectedCharacter.name;
    const conversation = chatHistory[characterId];
    body = el(ChatInterface, {
      character: selectedCharacter,
      allowChatAttachments: appSettings.allowChatAttachments !== false,
      currentTheme: activeTheme,
      userAvatar,
      userProfile: { ...userProfile, username: currentUser && currentUser.username },
      personas,
      activePersonaId,
      onPersonaChange: selectPersona,
      messages: conversation ? conversation.messages : [{
        role: 'assistant',
        content: selectedCharacter.firstMessage,
        personaId: userProfile.id || activePersonaId,
        personaSnapshot: {
          id: userProfile.id || activePersonaId,
          chatName: userProfile.chatName || 'You',
          persona: userProfile.persona || '',
          avatarUrl: userProfile.avatarUrl || userAvatar
        }
      }],
      onMessagesChange: (messages, generated) => updateChat(selectedCharacter, messages, generated),
      onViewProfile: () => openCharacterPage(selectedCharacter),
      onNewChat: () => {
        const characterId = selectedCharacter.id || selectedCharacter.name;
        if (chatHistory[characterId]) setConfirmOverwrite(true);
        else openChat(selectedCharacter, true);
      }
    });
  }

  if (!appReady) return el(SkeletonLayout);

  return el('div', { className: 'app-shell' + (tab === 'chat' || (tab === 'rooms' && selectedRoom) ? ' chat-active' : '') },
    el(Sidebar, {
      currentTab: tab,
      onHomeClick: goHome,
      onSearchClick: openSearch,
      onRoomsClick: goRooms,
      onDashboardClick: goDashboard,
      onCreateClick: openCreate,
      logoSrc,
      canManageFeatured,
      userAvatar,
      currentUser,
      userProfile,
      conversations: visibleChatHistory,
      onSelectCharacter: openChat,
      onViewCharacterCard: openCharacterPage,
      onDeleteChat: deleteChat,
      onClearRecentChats: clearRecentChats,
      profileMenuOpen,
      onToggleProfileMenu: openProfileMenu,
      onOpenChangelog: openChangelog,
      onOpenPersona: openPersona,
      onOpenSettings: openSettings,
      onViewAll: openMine
    }),
    el('div', { className: 'main-column' },
      tab !== 'chat' && !(tab === 'rooms' && selectedRoom) ? el(MobileHeader, {
        logoSrc,
        userAvatar,
        currentUser,
        userProfile,
        profileMenuOpen,
        onToggleProfileMenu: openProfileMenu,
        onOpenChangelog: openChangelog,
        onOpenPersona: openPersona,
        onOpenSettings: openSettings,
        onViewAll: openMine
      }) : null,
      el('main', { className: 'page-container' + (tab === 'chat' || (tab === 'rooms' && selectedRoom) ? ' chat-page' : '') }, body)
    ),
    el(MobileNav, {
      currentTab: tab,
      onHomeClick: goHome,
      onSearchClick: openSearch,
      onRoomsClick: goRooms,
      onRecentClick: goRecentChats,
      onCreateClick: openCreate
    }),
    changelogOpen ? el(ChangelogHistoryModal, {
      changelogs: curatorChangelogs,
      loading: changelogsLoading,
      onClose: () => setChangelogOpen(false)
    }) : null,
    settingsOpen ? el(SettingsModal, {
      settings: appSettings,
      onChange: updateAppSetting,
      onClose: () => setSettingsOpen(false)
    }) : null,
    personaEditing ? el(PersonaModal, {
      currentUser,
      personas,
      onSave: savePersona,
      onDelete: deletePersona,
      onClose: closePersona
    }) : null,
    confirmOverwrite ? el(ConfirmOverwriteModal, {
      character: selectedCharacter,
      onConfirm: () => openChat(selectedCharacter, true),
      onClose: () => setConfirmOverwrite(false)
    }) : null,
    deleteCharacter ? el(ConfirmDeleteModal, {
      character: deleteCharacter,
      deleting: deletingCharacter,
      error: deleteError,
      onConfirm: confirmDeleteCharacter,
      onClose: () => {
        if (!deletingCharacter) {
          setDeleteCharacter(null);
          setDeleteError('');
        }
      }
    }) : null,
    deletedCharacter ? el(DeletedCharacterModal, {
      character: deletedCharacter,
      recovering: recoveringCharacter,
      error: recoverError,
      onRecover: recoverCharacter,
      onClose: () => {
        if (!recoveringCharacter) {
          setDeletedCharacter(null);
          setRecoverError('');
        }
      }
    }) : null,
    deleteRoom ? el(ConfirmDeleteRoomModal, {
      room: deleteRoom,
      onConfirm: confirmDeleteRoom,
      onClose: () => setDeleteRoom(null)
    }) : null,
    messageCountModalOpen ? el(MessageCountModal, {
      character: (allCharacters || []).find(item => String(item.id) === String(messageCountAdminCharacterId)) || selectedCharacter,
      count: messageCountAdminValue,
      saving: savingMessageCount,
      error: messageCountAdminError,
      onSave: saveMessageCount,
      onClose: () => {
        if (!savingMessageCount) {
          setMessageCountModalOpen(false);
          setMessageCountAdminError('');
        }
      }
    }) : null,
    reportCharacter ? el(CharacterReportModal, {
      character: reportCharacter,
      onSubmit: submitCharacterReport,
      onClose: closeReportModal
    }) : null,
    bulletinComposerOpen ? el(BulletinComposerModal, {
      onPublish: publishBulletin,
      onDelete: deleteBulletin,
      existingBulletin: activeBulletin,
      votes: bulletinVotes,
      onClose: () => setBulletinComposerOpen(false)
    }) : null,
    selectedPollBulletin ? el(PollModal, {
      bulletin: selectedPollBulletin,
      votes: bulletinVotes,
      currentUser,
      onVote: castBulletinVote,
      onClose: () => setSelectedPollBulletin(null)
    }) : null
  );
}

function AiTestPanel() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const runTest = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    setResult(null);
    const seed = window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    try {
      const completion = await window.websim.chat.completions.create({
        messages: [{
          role: 'user',
          content: 'Request seed (do not repeat this): ' + seed + '\nReply with exactly this text and nothing else: WEBSIM_AI_TEST_OK'
        }]
      });
      const content = completion && completion.content;
      setResult({
        seed,
        keys: completion && typeof completion === 'object' ? Object.keys(completion) : [],
        contentType: typeof content,
        content: typeof content === 'string' ? content : null
      });
    } catch (requestError) {
      setError(requestError && requestError.message ? requestError.message : String(requestError));
    } finally {
      setLoading(false);
    }
  };

  return el('section', { className: 'dashboard-ai-test card' },
    el('div', { className: 'dashboard-section-heading' }, el('h2', null, 'AI Backend Test')),
    el('button', { type: 'button', className: 'secondary-action', onClick: runTest, disabled: loading }, loading ? 'Testing…' : 'Run test'),
    error ? el('div', { className: 'ai-test-result error', role: 'alert' },
      el('strong', null, 'Request failed'),
      el('pre', null, error)
    ) : null,
    result ? el('div', { className: 'ai-test-result', role: 'status' },
      el('strong', null, result.content && result.content.trim() ? 'Text returned' : 'Request resolved, but no text was returned'),
      el('div', { className: 'ai-test-meta' },
        'content type: ' + result.contentType + ' · response keys: ' + (result.keys.join(', ') || '(none)') + ' · seed: ' + result.seed
      ),
      el('pre', null, result.content === null ? '(content is missing or not a string)' : (result.content.length ? JSON.stringify(result.content) : '(empty string)'))
    ) : null
  );
}

function PageHeading({ title, description }) {
  return el('div', { className: 'page-heading' },
    el('h1', null, title),
    description ? el('p', null, description) : null
  );
}

function UserProfilePage({ profile, characters, conversations, globalCounts, userProfile, currentUser, onSelect, onOpenDeleted, onOpenUser, onBack, onCreate, description, onUpdateProfile }) {
  const isOwnProfile = Boolean(currentUser && profile && currentUser.username === profile.username);
  const [editingProfile, setEditingProfile] = useState(false);
  const visibleCharacters = characters.filter(character => !isCharacterDeleted(character));

  return el('section', { className: 'user-profile-page' },
    el('button', { type: 'button', className: 'text-back-button', onClick: onBack }, el(Icon, { name: 'back', size: 17 }), 'Back to discover'),
    el('div', { className: 'user-profile-header card' },
      el(Avatar, {
        src: getUserAvatar(profile.username, profile.avatar_url),
        alt: '@' + profile.username,
        className: 'user-profile-avatar'
      }),
      el('div', { className: 'user-profile-heading' },
        el('h1', null, '@' + profile.username),
        description ? el('p', { className: 'user-profile-description' }, description) : null
      ),
      isOwnProfile ? el('button', {
        type: 'button',
        className: 'secondary-action user-profile-edit-button',
        onClick: () => setEditingProfile(true)
      }, el(Icon, { name: 'edit', size: 15 }), 'Edit profile') : null
    ),
    editingProfile ? el(EditProfileModal, {
      initial: description || '',
      onSave: async (nextDescription) => {
        await onUpdateProfile(nextDescription);
        setEditingProfile(false);
      },
      onClose: () => setEditingProfile(false)
    }) : null,
    el('section', { className: 'user-profile-bots' },
      el('div', { className: 'section-heading user-profile-bots-heading' },
        el('h2', null, isOwnProfile ? 'Your bots' : 'Bots'),
        el('div', { className: 'user-profile-bots-tools' },
          visibleCharacters.length ? el('span', { className: 'section-count' }, String(visibleCharacters.length)) : null
        )
      ),
      visibleCharacters.length
        ? el(CharacterGrid, {
            characters: visibleCharacters,
            conversations,
            globalCounts,
            userProfile,
            onSelect: character => isCharacterDeleted(character)
              ? onOpenDeleted && onOpenDeleted(character)
              : onSelect(character),
            onOpenUser
          })
        : el('div', { className: 'empty-state card compact-empty' },
            el('div', { className: 'empty-icon' }, el(Icon, { name: 'sparkles', size: 22 })),
            el('h3', null, isOwnProfile ? 'No active bots yet' : 'No public bots yet'),
            isOwnProfile ? el('button', { type: 'button', onClick: onCreate }, el(Icon, { name: 'plus', size: 17 }), 'Create character') : null
          )
    )
  );
}

const PAGE_SIZE = 8;

function HomePage({
  exploreCollections,
  featuredCharacters,
  activeBulletin,
  conversations,
  globalCounts,
  userProfile,
  onSelect,
  onOpenUser,
  onViewAll,
  onOpenPoll
}) {
  return el('section', { className: 'home-page' },
    el(BulletinPanel, { bulletin: activeBulletin, onOpenPoll }),
    featuredCharacters && featuredCharacters.length ? el(FeaturedCarousel, {
      characters: featuredCharacters,
      conversations,
      globalCounts,
      userProfile,
      onSelect,
      onOpenUser
    }) : null,
    el('div', { className: 'explore-sections' },
      el(ExploreCharacterSection, {
        title: 'Trending characters',
        characters: exploreCollections.trending,
        conversations,
        globalCounts,
        userProfile,
        onSelect,
        onOpenUser,
        onViewAll: () => onViewAll('trending')
      }),
      el(ExploreCharacterSection, {
        title: 'Most popular characters',
        characters: exploreCollections.popular,
        conversations,
        globalCounts,
        userProfile,
        onSelect,
        onOpenUser,
        onViewAll: () => onViewAll('popular')
      }),
      el(ExploreCharacterSection, {
        title: 'Recently created',
        characters: exploreCollections.recent,
        conversations,
        globalCounts,
        userProfile,
        onSelect,
        onOpenUser,
        onViewAll: () => onViewAll('recent')
      })
    )
  );
}

function ExploreCharacterSection({ title, characters, conversations, globalCounts, userProfile, onSelect, onOpenUser, onViewAll }) {
  const previewCharacters = (characters || []).slice(0, EXPLORE_PREVIEW_SIZE);
  return el('section', { className: 'discover-section explore-section' },
    el('div', { className: 'section-heading explore-section-heading' },
      el('h2', null, title),
      el('button', { type: 'button', className: 'view-all-button', onClick: onViewAll },
        'View all',
        el(Icon, { name: 'arrow', size: 15 })
      )
    ),
    previewCharacters.length
      ? el(CharacterGrid, {
          characters: previewCharacters,
          conversations,
          globalCounts,
          userProfile,
          onSelect,
          onOpenUser
        })
      : el('div', { className: 'empty-state card compact-empty explore-empty' },
          el('div', { className: 'empty-icon' }, el(Icon, { name: 'sparkles', size: 22 })),
          el('h3', null, 'No characters yet')
        )
  );
}

function CharacterPagination({ currentPage, totalPages, onPageChange }) {
  if (totalPages <= 1) return null;
  return el('div', { className: 'pagination' },
    el('button', {
      type: 'button',
      className: 'page-button',
      onClick: () => onPageChange(Math.max(0, currentPage - 1)),
      disabled: currentPage === 0,
      'aria-label': 'Previous page'
    }, el(Icon, { name: 'back', size: 16 })),
    el('span', { className: 'page-info' }, 'Page ' + (currentPage + 1) + ' of ' + totalPages),
    el('button', {
      type: 'button',
      className: 'page-button',
      onClick: () => onPageChange(Math.min(totalPages - 1, currentPage + 1)),
      disabled: currentPage >= totalPages - 1,
      'aria-label': 'Next page'
    }, el(Icon, { name: 'arrow', size: 16 }))
  );
}

function CharacterCollectionPage({ title, description, characters, conversations, globalCounts, userProfile, onSelect, onOpenUser, onBack }) {
  const [page, setPage] = useState(0);
  const totalPages = Math.max(1, Math.ceil((characters || []).length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageCharacters = (characters || []).slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [title]);

  return el('section', { className: 'collection-page' },
    el('button', { type: 'button', className: 'text-back-button', onClick: onBack }, el(Icon, { name: 'back', size: 17 }), 'Back to discover'),
    el(PageHeading, { title, description }),
    pageCharacters.length
      ? el('div', { className: 'explore-grid-wrap' },
          el(CharacterGrid, { characters: pageCharacters, conversations, globalCounts, userProfile, onSelect, onOpenUser }),
          el(CharacterPagination, { currentPage, totalPages, onPageChange: setPage })
        )
      : el('div', { className: 'empty-state card compact-empty' },
          el('div', { className: 'empty-icon' }, el(Icon, { name: 'sparkles', size: 22 })),
          el('h3', null, 'No characters yet')
        )
  );
}

function CharacterSearchPage({ characters, conversations, globalCounts, userProfile, onSelect, onOpenUser, onBack }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [section, setSection] = useState('characters');
  const [userSort, setUserSort] = useState('chats');
  const publicCharacters = useMemo(() => (characters || []).filter(character =>
    character.visibility !== 'private' && !isCharacterDeleted(character)
  ), [characters]);
  const users = useMemo(() => {
    const byUser = new Map();
    publicCharacters.forEach(character => {
      const username = (character.username || '').trim();
      if (!username) return;
      const key = character.user_id || username.toLowerCase();
      const user = byUser.get(key) || {
        id: character.user_id || null,
        username,
        avatar_url: character.user_avatar_url || getUserAvatar(username),
        botCount: 0,
        chatCount: 0
      };
      user.botCount += 1;
      user.chatCount += getGlobalReplyCount(globalCounts, character);
      byUser.set(key, user);
    });
    return [...byUser.values()].sort((a, b) => {
      const primary = userSort === 'bots' ? b.botCount - a.botCount : b.chatCount - a.chatCount;
      return primary || b.botCount - a.botCount || a.username.localeCompare(b.username);
    });
  }, [publicCharacters, globalCounts, userSort]);
  const filteredCharacters = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return characters || [];
    return (characters || []).filter(character =>
      (character.name || '').toLowerCase().includes(query) ||
      (character.description || '').toLowerCase().includes(query)
    );
  }, [characters, search]);
  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase().replace(/^@/, '');
    return query ? users.filter(user => user.username.toLowerCase().includes(query)) : users;
  }, [users, search]);
  const results = section === 'users' ? filteredUsers : filteredCharacters;
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageResults = results.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [search, section, userSort]);

  return el('section', { className: 'collection-page search-page' },
    el('button', { type: 'button', className: 'text-back-button', onClick: onBack }, el(Icon, { name: 'back', size: 17 }), 'Back to discover'),
    el('div', { className: 'search-page-heading' },
      el('div', { className: 'search-page-titleline' },
        el(PageHeading, { title: 'Search' }),
    el('div', { className: 'search-section-switch', role: 'tablist', 'aria-label': 'Search category' },
      el('button', {
        type: 'button', role: 'tab', 'aria-selected': section === 'characters',
        className: 'search-section-tab' + (section === 'characters' ? ' active' : ''),
        onClick: () => { setSection('characters'); setPage(0); }
      }, 'Characters'),
      el('button', {
        type: 'button', role: 'tab', 'aria-selected': section === 'users',
        className: 'search-section-tab' + (section === 'users' ? ' active' : ''),
        onClick: () => { setSection('users'); setPage(0); }
      }, 'Users')
    ),
      ),
      el('div', { className: 'search-page-controls' },
        el('label', { className: 'search-field search-page-field' },
          el(Icon, { name: 'search', size: 17 }),
          el('input', {
            type: 'search',
            value: search,
            onChange: event => { setSearch(event.target.value); setPage(0); },
            maxLength: 60,
            placeholder: section === 'users' ? 'Search usernames' : 'Search characters',
            'aria-label': section === 'users' ? 'Search usernames' : 'Search characters',
            autoFocus: true
          })
        ),
        section === 'users' ? el('label', { className: 'sort-field user-search-sort' },
          el('select', {
            value: userSort,
            onChange: event => { setUserSort(event.target.value); setPage(0); },
            'aria-label': 'Sort users'
          },
            el('option', { value: 'chats' }, 'Most chatted'),
            el('option', { value: 'bots' }, 'Most bots')
          )
        ) : null
      )
    ),
    pageResults.length
      ? section === 'users'
        ? el('div', { className: 'explore-grid-wrap' },
            el('div', { className: 'user-search-results' }, pageResults.map(user => el('button', {
              type: 'button',
              key: user.id || user.username,
              className: 'user-search-card',
              onClick: () => onOpenUser && onOpenUser(user)
            },
              el(Avatar, { src: user.avatar_url, alt: '@' + user.username, className: 'user-search-avatar' }),
              el('span', { className: 'user-search-identity' },
                el('strong', null, '@' + user.username),
                el('small', null, user.botCount + (user.botCount === 1 ? ' bot' : ' bots'))
              ),
              el('span', { className: 'user-search-stats' },
                el('span', null, formatMessageCount(user.chatCount), el('small', null, 'bot chats')),
                el('span', null, String(user.botCount), el('small', null, 'bots'))
              )
            ))),
            el(CharacterPagination, { currentPage, totalPages, onPageChange: setPage })
          )
        : el('div', { className: 'explore-grid-wrap' },
            el(CharacterGrid, { characters: pageResults, conversations, globalCounts, userProfile, onSelect, onOpenUser }),
            el(CharacterPagination, { currentPage, totalPages, onPageChange: setPage })
          )
      : el('div', { className: 'empty-state card compact-empty' },
          el('div', { className: 'empty-icon' }, el(Icon, { name: 'search', size: 22 })),
          el('h3', null, section === 'users' ? 'No users found' : 'No characters found'),
          el('p', null, search
            ? 'Try another search.'
            : section === 'users' ? 'No creators with public bots are available yet.' : 'No public characters are available yet.')
        )
  );
}

function FeaturedCarousel({ characters, conversations, globalCounts, userProfile, onSelect, onOpenUser }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const safeCharacters = (characters || []).slice(0, MAX_FEATURED_CHARACTERS);

  useEffect(() => {
    setActiveIndex(previous => Math.min(previous, Math.max(0, safeCharacters.length - 1)));
  }, [safeCharacters.length]);

  useEffect(() => {
    if (safeCharacters.length < 2) return;
    const timer = setInterval(() => {
      setActiveIndex(previous => (previous + 1) % safeCharacters.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [safeCharacters.length]);

  if (!safeCharacters.length) return null;

  const currentIndex = Math.min(activeIndex, safeCharacters.length - 1);
  const activeCharacter = safeCharacters[currentIndex];
  const move = (direction) => {
    setActiveIndex(previous => (previous + direction + safeCharacters.length) % safeCharacters.length);
  };

  return el('section', { className: 'featured-section' },
      el('div', { className: 'section-heading' },
      el('h2', null, 'Featured'),
      safeCharacters.length > 1
        ? el('span', { className: 'section-count' }, (currentIndex + 1) + ' / ' + safeCharacters.length)
        : null
    ),
    el('div', { className: 'featured-carousel', role: 'region', 'aria-label': 'Featured characters carousel' },
      el('button', {
        type: 'button',
        className: 'featured-arrow',
        onClick: () => move(-1),
        disabled: safeCharacters.length < 2,
        'aria-label': 'Previous featured character'
      }, el(Icon, { name: 'back', size: 18 })),
      el('div', { className: 'featured-viewport' },
        el('div', { className: 'featured-track', style: { transform: 'translateX(' + (-currentIndex * 100) + '%)' } },
          safeCharacters.map(character => el('article', {
            key: character.id || character.name,
            className: 'featured-slide',
            onClick: () => onSelect(character),
            onKeyDown: event => {
              if (event.key === 'Enter' || event.key === ' ') onSelect(character);
            },
            tabIndex: 0,
            role: 'button'
          },
            el('div', { className: 'featured-visual' },
              el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'featured-avatar' })
            ),
            el('div', { className: 'featured-copy' },
              el('h3', null, character.name),
              el('p', null, interpolateTemplate(character.description || 'A new conversation waiting to happen.', character, userProfile)),
              el('div', { className: 'featured-meta' },
                character.username
                  ? el(UserLink, {
                      username: character.username,
                    avatarUrl: character.user_avatar_url,
                    onClick: () => onOpenUser && onOpenUser(getProfileFromCharacter(character)),
                    className: 'featured-user-link',
                      showAvatar: false,
                      prefix: 'by '
                    })
                  : el('span', null, 'Creator unavailable'),
                el('span', { className: 'message-count', title: 'Replies' }, el(Icon, { name: 'message', size: 12 }), formatMessageCount(getGlobalReplyCount(globalCounts, character)))
              )
            )
          ))
        )
      ),
      el('button', {
        type: 'button',
        className: 'featured-arrow',
        onClick: () => move(1),
        disabled: safeCharacters.length < 2,
        'aria-label': 'Next featured character'
      }, el(Icon, { name: 'arrow', size: 18 }))
    ),
    safeCharacters.length > 1 ? el('div', { className: 'featured-dots', 'aria-label': 'Choose featured character' },
      safeCharacters.map((character, index) => el('button', {
        key: character.id || character.name,
        type: 'button',
        className: 'featured-dot' + (index === currentIndex ? ' active' : ''),
        onClick: () => setActiveIndex(index),
        'aria-label': 'Show ' + character.name,
        'aria-current': index === currentIndex ? 'true' : undefined
      }))
    ) : null
  );
}

function renderInlineMarkdown(text, keyPrefix = 'inline') {
  const nodes = [];
  const source = String(text || '');
  const tokenPattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)|\*[^*\n]+\*|_[^_\n]+_)/g;
  let lastIndex = 0;
  let match;
  let tokenIndex = 0;

  while ((match = tokenPattern.exec(source))) {
    if (match.index > lastIndex) nodes.push(source.slice(lastIndex, match.index));
    const token = match[0];
    const key = keyPrefix + '-' + tokenIndex++;

    if (token[0] === '`') {
      nodes.push(el('code', { key }, token.slice(1, -1)));
    } else if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(el('strong', { key }, token.slice(2, -2)));
    } else if (token.startsWith('~~')) {
      nodes.push(el('del', { key }, token.slice(2, -2)));
    } else if (token[0] === '[' && match[2]) {
      nodes.push(el('a', {
        key,
        href: match[2],
        target: '_blank',
        rel: 'noreferrer'
      }, match[1]));
    } else {
      nodes.push(el('em', { key }, token.slice(1, -1)));
    }
    lastIndex = tokenPattern.lastIndex;
  }

  if (lastIndex < source.length) nodes.push(source.slice(lastIndex));
  return nodes;
}

function getMarkdownBlockMatch(line) {
  return {
    fence: line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/),
    heading: line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/),
    quote: line.match(/^\s{0,3}>\s?(.*)$/),
    unorderedList: line.match(/^(\s*)([-+*])\s+(.+)$/),
    orderedList: line.match(/^(\s*)(\d+)[.)]\s+(.+)$/),
    rule: /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)
  };
}

function parseMarkdownList(lines, startIndex, listMatch, ordered) {
  const baseIndent = listMatch[1].length;
  const items = [];
  let index = startIndex;

  while (index < lines.length) {
    const lineMatch = lines[index].match(ordered
      ? /^(\s*)(\d+)[.)]\s+(.+)$/
      : /^(\s*)([-+*])\s+(.+)$/);
    if (!lineMatch || lineMatch[1].length !== baseIndent) break;

    const item = { text: lineMatch[3], nestedLines: [] };
    index += 1;

    while (index < lines.length) {
      const currentLine = lines[index];
      if (!currentLine.trim()) {
        const following = lines[index + 1] || '';
        const followingMatch = getMarkdownBlockMatch(following);
        const followingList = followingMatch.unorderedList || followingMatch.orderedList;
        if (followingList && followingList[1].length > baseIndent) {
          item.nestedLines.push('');
          index += 1;
          continue;
        }
        break;
      }

      const currentIndent = currentLine.match(/^\s*/)[0].length;
      if (currentIndent <= baseIndent) break;
      item.nestedLines.push(currentLine.slice(Math.min(currentLine.length, baseIndent + 2)));
      index += 1;
    }

    items.push(item);
  }

  return { items, nextIndex: index };
}

function renderMarkdown(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const nodes = [];
  let paragraphLines = [];
  let index = 0;
  let blockIndex = 0;

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    nodes.push(el('p', { key: 'paragraph-' + blockIndex++ }, renderInlineMarkdown(paragraphLines.join('\n'), 'paragraph-' + blockIndex)));
    paragraphLines = [];
  };

  while (index < lines.length) {
    const line = lines[index];
    const match = getMarkdownBlockMatch(line);

    if (!line.trim()) {
      flushParagraph();
      index += 1;
      continue;
    }

    if (match.fence) {
      flushParagraph();
      const marker = match.fence[1];
      const markerCharacter = marker[0];
      const language = match.fence[2].trim().split(/\s+/)[0] || '';
      const codeLines = [];
      index += 1;
      while (index < lines.length) {
        const closingFence = lines[index].match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
        if (closingFence && closingFence[1][0] === markerCharacter && closingFence[1].length >= marker.length) {
          index += 1;
          break;
        }
        codeLines.push(lines[index]);
        index += 1;
      }
      nodes.push(el('pre', { key: 'code-' + blockIndex++ },
        el('code', { className: language ? 'language-' + language.replace(/[^\w-]/g, '') : undefined }, codeLines.join('\n'))
      ));
      continue;
    }

    if (match.heading) {
      flushParagraph();
      const level = match.heading[1].length;
      nodes.push(el('h' + level, { key: 'heading-' + blockIndex++ }, renderInlineMarkdown(match.heading[2], 'heading-' + blockIndex)));
      index += 1;
      continue;
    }

    if (match.rule) {
      flushParagraph();
      nodes.push(el('hr', { key: 'rule-' + blockIndex++ }));
      index += 1;
      continue;
    }

    if (match.quote) {
      flushParagraph();
      const quoteLines = [];
      while (index < lines.length) {
        const quoteMatch = lines[index].match(/^\s{0,3}>\s?(.*)$/);
        if (!quoteMatch) break;
        quoteLines.push(quoteMatch[1]);
        index += 1;
      }
      nodes.push(el('blockquote', { key: 'quote-' + blockIndex++ }, renderMarkdown(quoteLines.join('\n'))));
      continue;
    }

    if (match.unorderedList || match.orderedList) {
      flushParagraph();
      const ordered = Boolean(match.orderedList);
      const listMatch = ordered ? match.orderedList : match.unorderedList;
      const parsedList = parseMarkdownList(lines, index, listMatch, ordered);
      const listItems = parsedList.items.map((item, itemIndex) => el('li', { key: 'list-item-' + blockIndex + '-' + itemIndex },
        renderInlineMarkdown(item.text, 'list-' + blockIndex + '-' + itemIndex),
        item.nestedLines.length ? renderMarkdown(item.nestedLines.join('\n')) : null
      ));
      const listProps = { key: 'list-' + blockIndex++ };
      if (ordered && Number(listMatch[2]) !== 1) listProps.start = Number(listMatch[2]);
      nodes.push(el(ordered ? 'ol' : 'ul', listProps, listItems));
      index = parsedList.nextIndex;
      continue;
    }

    paragraphLines.push(line);
    index += 1;
  }

  flushParagraph();
  return nodes;
}

function CharacterGrid({
  characters,
  conversations,
  globalCounts,
  userProfile,
  onSelect,
  onOpenUser
}) {
  return el('div', { className: 'character-grid' },
    (characters || []).map(character => el('article', {
      key: character.id || character.name,
      className: 'character-card card' + (isCharacterDeleted(character) ? ' character-card-deleted' : ''),
      onClick: () => onSelect(character),
      onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') onSelect(character); },
      tabIndex: 0,
      role: 'button',
      'aria-label': isCharacterDeleted(character) ? character.name + ' (deleted)' : character.name
    },
      el('div', { className: 'character-image-wrap' },
        el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'character-avatar' }),
        isCharacterDeleted(character)
          ? el('span', {
              className: 'character-deleted-badge',
              title: 'Deleted character',
              'aria-label': 'Deleted character'
            }, 'Deleted')
          : character.visibility === 'private'
          ? el('span', {
              className: 'character-privacy-badge',
              title: 'Private character',
              'aria-label': 'Private character',
              role: 'img'
            }, el(Icon, { name: 'eye', size: 15 }))
          : null
      ),
      el('div', { className: 'character-card-body' },
        el('div', { className: 'character-card-title' },
          el('h3', null, character.name)
        ),
        el('p', null, isCharacterDeleted(character)
          ? 'This character is deleted.'
          : interpolateTemplate(character.description || 'A new conversation waiting to happen.', character, userProfile)),
        !isCharacterDeleted(character) && character.tags && character.tags.length ? el('div', { className: 'character-tags' },
          character.tags.slice(0, 2).map(tag => el('span', { key: tag.label, className: 'character-tag' }, tag.emoji + ' ' + tag.label))
        ) : null,
        isCharacterDeleted(character)
          ? el('div', { className: 'character-card-meta character-card-deleted-meta' })
          : el('div', { className: 'character-card-meta' },
          character.username
            ? el(UserLink, {
                username: character.username,
                avatarUrl: character.user_avatar_url,
                onClick: () => onOpenUser && onOpenUser(getProfileFromCharacter(character)),
                className: 'character-card-user-link',
                showAvatar: false
              })
            : el('small', null, 'Creator unavailable'),
          el('span', { className: 'message-count', title: 'Replies' }, el(Icon, { name: 'message', size: 12 }), formatMessageCount(getGlobalReplyCount(globalCounts, character)))
        ))
      )
    ))
  ;
}

function CharacterPage({ character, currentUser, userProfile, reviews, replyCount, hasConversation, onStartChat, onContinueChat, onEdit, onDelete, onReport, onPermanentDelete, onBack, backLabel, onOpenUser, canManageFeatured = false, featuredActionId = null, isFeatured = false, featuredCount = 0, onFeatureToggle, onOpenMessageCounts, refreshReviews }) {
  const [adminOpen, setAdminOpen] = useState(false);
  const [debugOn, setDebugOn] = useState(isDebugMode());
  const [showId, setShowId] = useState(false);
  const toggleDebug = () => {
    setDebugMode(!debugOn);
    setDebugOn(previous => !previous);
  };
  return el('div', { className: 'character-profile' },
    el('button', { type: 'button', className: 'text-back-button character-profile-back', onClick: onBack }, el(Icon, { name: 'back', size: 17 }), backLabel || 'Back to discover'),
    el('div', { className: 'character-profile-layout' },
      el('div', { className: 'character-profile-main' },
    el('div', { className: 'character-page card' },
      el('div', { className: 'character-page-header' },
        el('div', { className: 'detail-avatar-wrap' }, el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'character-page-avatar' })),
        el('div', { className: 'character-page-info' },
          el('h1', null, character.name),
          character.username
            ? el(UserLink, {
                username: character.username,
                avatarUrl: character.user_avatar_url,
                onClick: () => onOpenUser && onOpenUser(getProfileFromCharacter(character)),
                className: 'character-page-creator',
                prefix: 'Created by '
              })
            : el('span', { className: 'character-page-creator' }, 'Creator unavailable'),
          character.tags && character.tags.length ? el('div', { className: 'character-page-tags character-tags' },
            character.tags.map(tag => el('span', { key: tag.label, className: 'character-tag' }, tag.emoji + ' ' + tag.label))
          ) : null
        )
      ),
      el('div', { className: 'character-page-description' },
        el('h2', null, 'About'),
        el('p', { className: 'character-page-desc' }, interpolateTemplate(character.description || 'Start a conversation and see where it goes.', character, userProfile))
      ),
      el('div', { className: 'character-page-actions' },
        el('div', { className: 'character-chat-actions' + (hasConversation ? ' has-continue' : '') },
          el('button', { type: 'button', className: 'primary-action character-start-action', onClick: onStartChat }, el(Icon, { name: 'message', size: 17 }), hasConversation ? 'Start a new chat' : 'Start chat'),
          hasConversation ? el('button', { type: 'button', className: 'secondary-action character-continue-action', onClick: onContinueChat }, 'Continue latest chat', el(Icon, { name: 'arrow', size: 16 })) : null
        ),
        onEdit || onDelete ? el('div', { className: 'character-management-actions' + (onEdit && onDelete ? ' has-two' : '') },
          onEdit ? el('button', { type: 'button', className: 'secondary-action edit-character-action', onClick: onEdit }, 'Edit character') : null,
          onDelete ? el('button', { type: 'button', className: 'secondary-action danger-action', onClick: onDelete }, el(Icon, { name: 'trash', size: 16 }), 'Delete character') : null
        ) : null
      ),
        canManageFeatured && (onFeatureToggle || onOpenMessageCounts || onDelete) ? el('div', { className: 'admin-panel' },
          el('button', { type: 'button', className: 'admin-panel-toggle' + (adminOpen ? ' open' : ''), onClick: () => setAdminOpen(!adminOpen), 'aria-expanded': adminOpen },
            el(Icon, { name: 'sparkles', size: 16 }),
            el('span', null, 'Admin'),
            el(Icon, { name: 'back', size: 15 })
          ),
          adminOpen ? el('div', { className: 'admin-panel-body' }, (() => {
            const isBusy = featuredActionId === character.id;
            const isFull = featuredCount >= MAX_FEATURED_CHARACTERS;
            const disabled = isBusy || (!isFeatured && isFull);
            return el(React.Fragment, null,
              canManageFeatured && onFeatureToggle ? el('div', { className: 'admin-panel-row' },
                el('div', { className: 'admin-panel-copy' },
                  el('strong', null, isFeatured ? 'Featured character' : 'Feature on homepage'),
                  el('p', null, isFeatured ? 'This character is shown in the featured section.' : 'Pin this character to the featured section on the homepage.')
                ),
                el('button', {
                  type: 'button',
                  className: 'feature-toggle' + (isFeatured ? ' featured' : ''),
                  onClick: () => onFeatureToggle(character),
                  disabled,
                  title: isFeatured ? 'Remove from featured characters' : isFull ? 'Featured list is full' : 'Add to featured characters',
                  'aria-label': isFeatured ? 'Remove ' + character.name + ' from featured characters' : 'Feature ' + character.name
                }, el(Icon, { name: isFeatured ? 'close' : 'sparkles', size: 13 }), isBusy ? 'Saving\u2026' : isFeatured ? 'Featured' : 'Feature')
              ) : null,
              el('div', { className: 'admin-panel-row' },
                el('div', { className: 'admin-panel-copy' },
                  el('strong', null, 'Debug mode'),
                  el('p', null, 'Print the AI prompt to the console when this character sends a message.')
                ),
                el('button', { type: 'button', className: 'feature-toggle' + (debugOn ? ' featured debug-toggle' : ''), onClick: toggleDebug, 'aria-pressed': debugOn, 'aria-label': 'Toggle debug mode' }, debugOn ? 'On' : 'Off')
              ),
              el('div', { className: 'admin-panel-row' },
                el('div', { className: 'admin-panel-copy' },
                  el('strong', null, 'Character ID'),
                  el('p', null, showId ? String(character.id || 'n/a') : 'Tap to reveal the character\u2019s ID.')
                ),
                el('button', { type: 'button', className: 'feature-toggle' + (showId ? ' featured' : ''), onClick: () => setShowId(previous => !previous), 'aria-pressed': showId, 'aria-label': 'Show or hide character ID' }, showId ? 'Hide' : 'Show')
              ),
              onOpenMessageCounts ? el('div', { className: 'admin-panel-row admin-message-count-row' },
                el('div', { className: 'admin-panel-copy' },
                  el('strong', null, 'Reply count'),
                  el('p', null, formatMessageCount(replyCount) + (replyCount === 1 ? ' reply' : ' replies') + ' currently counted for this character.')
                ),
                el('button', {
                  type: 'button',
                  className: 'feature-toggle admin-message-count-button',
                  onClick: onOpenMessageCounts
                }, el(Icon, { name: 'message', size: 13 }), 'Edit')
              ) : null,
              onPermanentDelete ? el('div', { className: 'admin-panel-row admin-delete-row' },
                el('div', { className: 'admin-panel-copy' },
                  el('strong', null, 'Permanently delete character'),
                  el('p', null, 'Remove this character and its stored chat totals from the database. This cannot be undone.')
                ),
                el('button', { type: 'button', className: 'feature-toggle danger-toggle', onClick: onPermanentDelete }, el(Icon, { name: 'trash', size: 13 }), 'Delete')
              ) : null
            );
          })()) : null
        ) : null
      )
      ),
      el('aside', { className: 'character-profile-sidebar card' },
        el('h2', null, 'Character details'),
        el('div', { className: 'character-detail-row' },
          el(Icon, { name: 'message', size: 16 }),
          el('span', null, formatMessageCount(replyCount) + ' ' + (replyCount === 1 ? 'reply' : 'replies'))
        ),
        character.created_at ? el('div', { className: 'character-detail-row' },
          el(Icon, { name: 'calendar', size: 16 }),
          el('time', { dateTime: character.created_at }, formatDate(character.created_at))
        ) : null,
        character.updated_at && character.updated_at !== character.created_at ? el('div', { className: 'character-detail-row' },
          el(Icon, { name: 'update', size: 16 }),
          el('span', null, 'Updated ', el('time', { dateTime: character.updated_at }, formatDate(character.updated_at)))
        ) : null,
        onReport ? el('button', { type: 'button', className: 'report-character-action character-details-report', onClick: onReport, 'aria-label': 'Report character', title: 'Report character' }, el(Icon, { name: 'flag', size: 14 }), 'Report') : null
      ),
      el(ReviewSection, { character, currentUser, reviews, onOpenUser, onRefreshReviews: refreshReviews })
    )
  );
}

function ReviewSection({ character, currentUser, reviews, onOpenUser, onRefreshReviews }) {
  const [vote, setVote] = useState(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const characterReviews = (reviews || []).filter(review => review.character_id === character.id);
  const upCount = characterReviews.filter(review => review.vote === 'up').length;
  const downCount = characterReviews.filter(review => review.vote === 'down').length;
  const myReview = currentUser ? characterReviews.find(review => review.user_id === currentUser.id || review.username === currentUser.username) : null;

  useEffect(() => {
    setVote(myReview ? myReview.vote : null);
    setComment(myReview ? (myReview.comment || '') : '');
  }, [myReview, character.id]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!currentUser || (!vote && !comment.trim())) return;
    setSubmitting(true);
    setError('');
    try {
      if (myReview) {
        if (!vote) await removeAppRecord('reviews', myReview.id);
        else await saveAppRecord('reviews', {
          ...myReview,
          character_id: character.id,
          vote,
          comment: comment.trim(),
          user_id: currentUser.id,
          username: currentUser.username || ''
        });
      } else {
        await saveAppRecord('reviews', {
          id: currentUser.id + '-' + character.id,
          character_id: character.id,
          vote,
          comment: comment.trim(),
          user_id: currentUser.id,
          username: currentUser.username || ''
        });
      }
      if (onRefreshReviews) await onRefreshReviews();
    } catch (err) {
      console.error('Error submitting review:', err);
      setError('Failed to submit review. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };
  const commentedReviews = characterReviews.filter(review => review.comment);

  return el('div', { className: 'review-section card' },
    el('div', { className: 'review-heading' }, el('h2', null, 'Reviews')),
    el('form', { onSubmit: handleSubmit, className: 'review-form' },
      el('textarea', { value: comment, onChange: event => setComment(event.target.value), placeholder: currentUser ? 'Leave an optional comment...' : 'Sign in to leave a review', rows: 3, maxLength: 1000, disabled: !currentUser || submitting }),
      error ? el('div', { className: 'error' }, error) : null,
      !currentUser ? el('p', { className: 'review-hint' }, 'Sign in to share your thoughts.') : null,
      el('div', { className: 'review-form-actions' },
        el('div', { className: 'review-counters' },
          el('button', { type: 'button', className: 'vote-button' + (vote === 'up' ? ' selected' : ''), onClick: () => setVote(previous => previous === 'up' ? null : 'up'), 'aria-label': upCount + ' likes', 'aria-pressed': vote === 'up', disabled: !currentUser || submitting }, '\u{1F44D} ' + upCount),
          el('button', { type: 'button', className: 'vote-button down' + (vote === 'down' ? ' selected' : ''), onClick: () => setVote(previous => previous === 'down' ? null : 'down'), 'aria-label': downCount + ' dislikes', 'aria-pressed': vote === 'down', disabled: !currentUser || submitting }, '\u{1F44E} ' + downCount)
        ),
        el('button', { type: 'submit', className: 'primary-action review-submit-action', disabled: submitting || !currentUser || (!vote && !comment.trim()) }, submitting ? 'Saving\u2026' : 'Submit review')
      )
    ),
    commentedReviews.length ? el('div', { className: 'reviews-list' },
      commentedReviews.map(review => el('div', { key: review.id, className: 'review-item card' },
        el(Avatar, { src: 'https://images.websim.com/avatar/' + review.username, alt: '@' + review.username, className: 'review-avatar' }),
        el('div', { className: 'review-item-body' },
          el('div', { className: 'review-meta' },
            review.username
              ? el(UserLink, {
                  username: review.username,
                  onClick: () => onOpenUser && onOpenUser({ username: review.username }),
                  className: 'review-user-link',
                  showAvatar: false
                })
              : el('strong', null, '@user'),
            review.vote ? el('span', null, review.vote === 'up' ? '\u{1F44D}' : '\u{1F44E}') : null,
            review.created_at ? el('span', { className: 'review-date' }, formatDate(review.created_at)) : null
          ),
          el('p', null, review.comment)
        )
      ))
    ) : el('div', { className: 'reviews-empty' }, 'No written reviews yet.')
  );
}

function ExampleMessageModal({ onAdd, onRemove, onClose }) {
  const [userText, setUserText] = useState('');
  const [assistantText, setAssistantText] = useState('');

  const submit = () => {
    const user = userText.trim();
    const assistant = assistantText.trim();
    if (!user || !assistant) return;
    onAdd({ user, assistant });
    setUserText('');
    setAssistantText('');
  };

  return el(Modal, { onClose, label: 'Add example message' },
    el('div', { className: 'modal-title' }, 'Add example message'),
    el('p', { className: 'modal-subtitle' }, 'Show how the conversation should flow: what the user might say, and how the character replies.'),
    el('div', { className: 'example-form' },
      el('label', null, 'What the user says'),
      el('textarea', {
        value: userText,
        onChange: event => setUserText(event.target.value),
        placeholder: 'e.g. ' + 'Hey, long time no see.',
        rows: 2,
        maxLength: 2000
      }),
      el('label', null, 'How the character replies'),
      el('textarea', {
        value: assistantText,
        onChange: event => setAssistantText(event.target.value),
        placeholder: 'e.g. ' + '*turns, a slow smile spreading.* ' + 'I never forgot that night.',
        rows: 3,
        maxLength: 2000
      })
    ),
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'secondary-action', onClick: onClose }, 'Done'),
      el('button', {
        type: 'button',
        className: 'primary-action',
        onClick: submit,
        disabled: !userText.trim() || !assistantText.trim()
      }, 'Add example')
    )
  );
}

function CreatePage({ formData, uploadError, uploadingImage, creatingCharacter, createError, onChange, onImageUpload, onRemoveImage, onToggleTag, onAddExampleMessage, onRemoveExampleMessage, onSubmit, onBack, isEditing, showSignInWarning }) {
  const [exampleModalOpen, setExampleModalOpen] = useState(false);
  const [guidelinesOpen, setGuidelinesOpen] = useState(false);
  const exampleMessages = formData.exampleMessages || [];

  return el('section', { className: 'create-page' },
    showSignInWarning && !isEditing ? el('section', { className: 'bulletin-panel warning', role: 'status', 'aria-label': 'Sign-in notice' },
      el('div', { className: 'bulletin-icon' }, el(Icon, { name: 'info', size: 17 })),
      el('div', { className: 'bulletin-copy' },
        el('h2', { className: 'bulletin-title' }, 'YO BRO.'),
        el('p', null, "We couldn't detect that you're signed in to Websim, so you won't be able to publish a character. If you are signed in, try refreshing your page.")
      )
    ) : null,
    el('button', { type: 'button', className: 'text-back-button', onClick: onBack }, el(Icon, { name: 'back', size: 17 }), 'Back to discover'),
    el('div', { className: 'create-page-heading' },
      el(PageHeading, { title: isEditing ? 'Edit character' : 'Create a character' }),
      !isEditing ? el('button', { type: 'button', className: 'guidelines-button', onClick: () => setGuidelinesOpen(true) }, el(Icon, { name: 'document', size: 15 }), 'Character creation guidelines') : null
    ),
    el('form', { className: 'card create-card', onSubmit },
      el('div', { className: 'create-form-grid' },
        el('div', { className: 'form-column' },
          el('div', { className: 'form-group image-form-group' },
            el('label', null, 'Character image'),
            el('div', { className: 'image-upload' },
              formData.characterImageUrl
                ? el('div', { className: 'preview' }, el(Avatar, { src: formData.characterImageUrl, alt: 'Character preview', className: 'character-image-preview' }), el('button', { type: 'button', className: 'remove-image', onClick: onRemoveImage, 'aria-label': 'Remove image' }, el(Icon, { name: 'close', size: 16 })))
                : uploadingImage
                  ? el('div', { className: 'uploading-box' },
                      el(Icon, { name: 'spinner', size: 20, className: 'spin' }),
                      el('span', null, 'Uploading image...'),
                      el('div', { className: 'upload-progress' }, el('div', { className: 'upload-progress-bar' }))
                    )
                  : el('label', { className: 'file-upload-button' }, el(Icon, { name: 'image', size: 20 }), el('span', null, 'Upload an image'), el('small', null, 'PNG, JPG or GIF'), el('input', { type: 'file', accept: 'image/*', onChange: onImageUpload })),
              uploadError ? el('div', { className: 'error' }, uploadError) : null
            )
          ),
          el('div', { className: 'form-group' }, el('label', null, 'Character name'), el('input', { type: 'text', name: 'name', value: formData.name, onChange, required: true, maxLength: 60, placeholder: 'eg. Vale' })),
          el('div', { className: 'form-group' }, el('label', null, 'Short description'), el('textarea', { name: 'description', value: formData.description, onChange, maxLength: 500, required: true, placeholder: 'What makes this character worth meeting?', rows: 4 })),
          el('div', { className: 'form-group' }, el('label', null, 'Tags'), el('div', { className: 'tag-selector' }, TAG_OPTIONS.map(tag => el('button', { key: tag.label, type: 'button', className: 'tag-pill' + (formData.tags.some(item => item.label === tag.label) ? ' selected' : ''), onClick: () => onToggleTag(tag) }, tag.emoji + ' ' + tag.label))))
        ),
        el('div', { className: 'form-column' },
          el('div', { className: 'form-group' }, el('label', null, 'Persona'), el('textarea', { name: 'persona', value: formData.persona, onChange, required: true, maxLength: 2000, placeholder: 'Personality traits, background, and behavior patterns.', rows: 6 })),
          el('div', { className: 'form-group' }, el('label', null, 'Scenario'), el('textarea', { name: 'scenario', value: formData.scenario, onChange, maxLength: 2000, placeholder: 'Optional: the setting and context where the conversation begins.', rows: 5 })),
          el('div', { className: 'form-group' }, el('label', null, 'First message'), el('textarea', { name: 'firstMessage', value: formData.firstMessage, onChange, required: true, maxLength: 2000, placeholder: 'The opening message your character will send.', rows: 5 })),
          el('div', { className: 'form-group example-messages-group' },
            el('label', null, 'Example messages'),
            el('p', { className: 'form-hint' }, 'Optional example exchanges that help ' + (formData.name || 'the character') + ' STAY IN CHARACTER.'),
            el('div', { className: 'example-messages-list' },
              exampleMessages.map((example, index) => el('div', { key: index, className: 'example-message-item' },
                el('div', { className: 'example-message-item-body' },
                  el('span', { className: 'example-message-speaker user' }, 'You'),
                  el('span', { className: 'example-message-text' }, example.user),
                  el('span', { className: 'example-message-speaker assistant' }, formData.name || 'Character'),
                  el('span', { className: 'example-message-text' }, example.assistant)
                ),
                el('button', { type: 'button', className: 'example-message-remove', onClick: () => onRemoveExampleMessage(index), 'aria-label': 'Remove example' }, el(Icon, { name: 'close', size: 14 }))
              ))
            ),
            el('button', { type: 'button', className: 'secondary-action example-add-button', onClick: () => setExampleModalOpen(true) },
              el(Icon, { name: 'plus', size: 16 }), exampleMessages.length ? 'Add another example' : 'Add example message'
            )
          ),
          el('div', { className: 'form-group visibility-group' }, el('label', null, 'Visibility'), el('select', { name: 'visibility', value: formData.visibility, onChange }, el('option', { value: 'public' }, 'Public — anyone can discover it'), el('option', { value: 'private' }, 'Private — only you can see it')))
        )
      ),
      el('div', { className: 'form-footer' }, el('button', { type: 'button', className: 'secondary-action', onClick: onBack, disabled: creatingCharacter }, 'Cancel'), el('button', { type: 'submit', className: 'primary-action create-submit-action', disabled: creatingCharacter, 'aria-busy': creatingCharacter, 'aria-live': 'polite' }, creatingCharacter ? el(Icon, { name: 'spinner', size: 17, className: 'spin' }) : el(Icon, { name: isEditing ? 'message' : 'sparkles', size: 17 }), creatingCharacter ? (isEditing ? 'Saving changes...' : 'Creating...') : (isEditing ? 'Save changes' : 'Create character'))),
      !creatingCharacter && createError ? el('div', { className: 'error create-error' }, createError) : null
    ),
    exampleModalOpen ? el(ExampleMessageModal, {
      onAdd: onAddExampleMessage,
      onClose: () => setExampleModalOpen(false)
    }) : null,
    guidelinesOpen ? el(CharacterGuidelinesModal, { onClose: () => setGuidelinesOpen(false) }) : null
  );
}

function CharacterGuidelinesModal({ onClose }) {
  const rules = [
    { icon: 'check', title: 'No offensive content', text: 'Keep your character appropriate for the whole community.' },
    { icon: 'lock', title: 'Adult themes stay private', text: 'Any character with adult or mature themes must be set to private.' },
    { icon: 'user', title: 'Enforcement', text: 'Characters that violate these guidelines will be removed without notice.' },
    { icon: 'eye', title: 'Repeated violations', text: 'Repeated violations of these guidelines will result in a ban.' }
  ];
  return el(Modal, { onClose, label: 'Character creation guidelines' },
    el('div', { className: 'modal-title' }, 'Character creation guidelines'),
    el('div', { className: 'guidelines-list' },
      rules.map(rule => el('div', { key: rule.title, className: 'guideline-item' },
        el('div', { className: 'guideline-icon' }, el(Icon, { name: rule.icon, size: 18 })),
        el('div', { className: 'guideline-copy' },
          el('strong', null, rule.title),
          el('p', null, rule.text)
        )
      ))
    ),
    el('div', { className: 'modal-actions' },
      el('button', { type: 'button', className: 'primary-action', onClick: onClose }, 'Got it')
    )
  );
}

function RoomSetup({ characters, globalCounts, countsLoading, onCreate, onBack, canGoBack }) {
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('chats');
  const [page, setPage] = useState(0);
  const [roomName, setRoomName] = useState('');
  const selectedCharacters = selectedKeys
    .map(key => (characters || []).find(character => getCharacterKey(character) === key))
    .filter(Boolean);

  const toggleCharacter = (character) => {
    const key = getCharacterKey(character);
    if (!key) return;
    setSelectedKeys(previous => previous.includes(key)
      ? previous.filter(item => item !== key)
      : previous.length >= MAX_ROOM_CHARACTERS ? previous : [...previous, key]
    );
  };

  const sortedCharacters = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = (characters || []).filter(character =>
      !query ||
      (character.name || '').toLowerCase().includes(query) ||
      (character.description || '').toLowerCase().includes(query)
    );
    const sorted = [...filtered];
    if (sortBy === 'chats') {
      sorted.sort((a, b) => getGlobalReplyCount(globalCounts, b) - getGlobalReplyCount(globalCounts, a));
    } else if (sortBy === 'newest') {
      sorted.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    } else if (sortBy === 'az') {
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }
    return sorted;
  }, [characters, search, sortBy, globalCounts]);

  const totalPages = Math.max(1, Math.ceil(sortedCharacters.length / PAGE_SIZE));
  const currentPage = page >= totalPages ? totalPages - 1 : page;
  const pageCharacters = sortedCharacters.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);
  const needsCounts = sortBy === 'chats';
  const countsReady = !countsLoading && (characters || []).length > 0 && Object.keys(globalCounts || {}).length > 0;
  const shouldDefer = needsCounts && !countsReady;
  const renderedCharacters = shouldDefer ? [] : pageCharacters;
  const changeSort = (mode) => {
    setSortBy(mode);
    setPage(0);
  };

  return el('section', { className: 'rooms-page' },
    el('div', { className: 'rooms-heading' },
      el('div', null,
        el('h1', null, 'Bring characters together'),
        el('p', null, 'Choose 2–' + MAX_ROOM_CHARACTERS + ' characters to bring into a group chat!')
      ),
      canGoBack ? el('button', { type: 'button', className: 'secondary-action', onClick: onBack }, el(Icon, { name: 'back', size: 16 }), 'Back to rooms') : null
    ),
    el('div', { className: 'room-setup-card card' },
      el('div', { className: 'room-setup-header' },
        el('div', null,
          el('h2', null, 'Choose your cast'),
          el('span', { className: 'room-selection-count' }, selectedCharacters.length + ' of ' + MAX_ROOM_CHARACTERS + ' selected')
        ),
        el('div', { className: 'discover-tools' },
          el('label', { className: 'search-field' },
            el(Icon, { name: 'search', size: 17 }),
            el('input', { type: 'search', value: search, onChange: event => { setSearch(event.target.value); setPage(0); }, maxLength: 60, placeholder: 'Search characters', 'aria-label': 'Search characters' })
          ),
          el('label', { className: 'sort-field' },
            el('select', { value: sortBy, onChange: event => changeSort(event.target.value), 'aria-label': 'Sort characters' },
              el('option', { value: 'chats' }, 'Most chatted'),
              el('option', { value: 'newest' }, 'Newest'),
              el('option', { value: 'az' }, 'Name (A\u2013Z)')
            )
          )
        )
      ),
      characters && characters.length
        ? el('div', { className: 'room-character-grid' },
            renderedCharacters.map(character => {
              const key = getCharacterKey(character);
              const selected = selectedKeys.includes(key);
              const unavailable = !selected && selectedKeys.length >= MAX_ROOM_CHARACTERS;
              return el('button', {
                key,
                type: 'button',
                className: 'room-character-option' + (selected ? ' selected' : ''),
                onClick: () => toggleCharacter(character),
                disabled: unavailable,
                'aria-pressed': selected
              },
                el('span', { className: 'room-character-check' }, selected ? '✓' : ''),
                el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'room-character-avatar' }),
                el('span', { className: 'room-character-option-copy' },
                  el('strong', null, character.name),
                  el('small', null, interpolateTemplate(character.description || 'Ready to join the conversation.', character).slice(0, 65))
                )
              );
            }),
            !shouldDefer && totalPages > 1 ? el('div', { className: 'pagination' },
              el('button', { type: 'button', className: 'page-button', onClick: () => setPage(Math.max(0, currentPage - 1)), disabled: currentPage === 0, 'aria-label': 'Previous page' }, el(Icon, { name: 'back', size: 16 })),
              el('span', { className: 'page-info' }, 'Page ' + (currentPage + 1) + ' of ' + totalPages),
              el('button', { type: 'button', className: 'page-button', onClick: () => setPage(Math.min(totalPages - 1, currentPage + 1)), disabled: currentPage >= totalPages - 1, 'aria-label': 'Next page' }, el(Icon, { name: 'arrow', size: 16 }))
            ) : null
          )
        : el('div', { className: 'room-empty-characters' },
            el('div', { className: 'empty-icon' }, el(Icon, { name: 'users', size: 22 })),
            el('h3', null, search ? 'No characters found' : 'No characters available yet'),
            el('p', null, search ? 'Try another search.' : 'Create a character or discover one before starting a room.')
          ),
      el('div', { className: 'room-name-field' },
        el('label', { htmlFor: 'room-name-input' }, 'Room name'),
        el('input', {
          id: 'room-name-input',
          type: 'text',
          value: roomName,
          onChange: event => setRoomName(event.target.value),
          maxLength: 60,
          placeholder: selectedCharacters.length ? selectedCharacters.map(character => character.name).join(' · ') : 'Name this room...',
          'aria-label': 'Room name'
        })
      ),
      el('div', { className: 'room-setup-footer' },
        el('span', { className: 'room-setup-hint' }, selectedCharacters.length < 2 ? 'Select at least 2 characters to start.' : 'You can choose up to ' + MAX_ROOM_CHARACTERS + ' characters.'),
        el('button', {
          type: 'button',
          className: 'primary-action',
          disabled: selectedCharacters.length < 2,
          onClick: () => onCreate(selectedCharacters, roomName)
        }, el(Icon, { name: 'users', size: 17 }), 'Create room')
      )
    )
  );
}

function RoomList({ rooms, onOpenRoom, onCreateRoom, onDeleteRoom }) {
  return el('section', { className: 'rooms-page' },
    el('div', { className: 'rooms-heading rooms-list-heading' },
      el('div', null,
        el('h1', null, 'Rooms'),
      ),
      el('button', { type: 'button', className: 'primary-action', onClick: onCreateRoom }, el(Icon, { name: 'plus', size: 17 }), 'New room')
    ),
    el('div', { className: 'room-list' },
      rooms.map(savedRoom => el('div', {
        key: savedRoom.id,
        className: 'room-list-item'
      },
        el('button', {
          type: 'button',
          className: 'room-list-open',
          onClick: () => onOpenRoom(savedRoom.id)
        },
          el('span', { className: 'room-avatar-stack' },
            (savedRoom.characters || []).slice(0, 4).map((character, index) => el(Avatar, {
              key: getCharacterKey(character),
              src: character.avatarUrl,
              alt: character.name,
              className: 'room-list-avatar',
              style: { zIndex: 5 - index }
            }))
          ),
          el('span', { className: 'room-list-copy' },
            el('strong', null, savedRoom.title || getRoomTitle(savedRoom.characters)),
            el('small', null, (savedRoom.characters || []).length + ' characters · ' + (savedRoom.messages || []).length + ' messages')
          ),
          el('span', { className: 'room-list-arrow' }, el(Icon, { name: 'arrow', size: 17 }))
        ),
        el('button', {
          type: 'button',
          className: 'room-delete-button',
          onClick: () => onDeleteRoom(savedRoom),
          title: 'Delete room',
          'aria-label': 'Delete room ' + (savedRoom.title || getRoomTitle(savedRoom.characters))
        }, el(Icon, { name: 'trash', size: 16 }))
      ))
    )
  );
}

function RoomsPage({ rooms, selectedRoom, availableCharacters, globalCounts, countsLoading, userAvatar, userProfile, onOpenRoom, onCreateRoom, onUpdateRoom, onDeleteRoom, onBack }) {
  const [creating, setCreating] = useState(!(rooms || []).length);

  useEffect(() => {
    if (selectedRoom) setCreating(false);
    else if (!(rooms || []).length) setCreating(true);
  }, [selectedRoom, rooms]);

  if (selectedRoom) {
    return el(RoomChatInterface, {
      room: selectedRoom,
      userAvatar,
      userProfile,
      onRoomChange: onUpdateRoom,
      onBack
    });
  }

  return creating
    ? el(RoomSetup, {
        characters: availableCharacters,
        globalCounts,
        countsLoading,
        onCreate: onCreateRoom,
        onBack: () => setCreating(false),
        canGoBack: Boolean((rooms || []).length)
      })
    : el(RoomList, {
        rooms,
        onOpenRoom,
        onCreateRoom: () => setCreating(true),
        onDeleteRoom
      });
}

function RoomChatInterface({ room, userAvatar, userProfile, onRoomChange, onBack }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [speakingId, setSpeakingId] = useState(null);
  const [streamingId, setStreamingId] = useState(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const titleRef = useRef(null);
  const messagesRef = useRef(null);
  const messages = Array.isArray(room.messages) ? room.messages : [];
  const participants = Array.isArray(room.characters) ? room.characters : [];
  const lastMessageIndex = messages.length - 1;
  const scrollMessagesToBottom = useCallback(() => {
    const messagesElement = messagesRef.current;
    if (messagesElement) messagesElement.scrollTop = messagesElement.scrollHeight;
  }, []);

  useEffect(() => {
    scrollMessagesToBottom();
  }, [messages, speakingId, streamingId, scrollMessagesToBottom]);

  const stopStreaming = useCallback(() => setStreamingId(null), []);
  const startEditTitle = () => {
    setTitleDraft(room.title || getRoomTitle(participants));
    setEditingTitle(true);
    setTimeout(() => { const input = titleRef.current; if (input) { input.focus(); input.select(); } }, 0);
  };
  const commitTitle = () => {
    if (!editingTitle) return;
    const nextTitle = titleDraft.trim();
    const currentTitle = room.title || getRoomTitle(participants);
    setEditingTitle(false);
    if (nextTitle && nextTitle !== currentTitle) {
      onRoomChange({ ...room, title: nextTitle, updatedAt: Date.now() });
    }
  };
  const getSpeakerName = (message) => message.role === 'user'
    ? (message.speakerName || userProfile.chatName || 'You')
    : (message.speakerName || 'Character');

  const runCompletion = async (character) => {
    const roomMessages = buildRoomMessages({ character, participants, messages, userProfile, getCharacterKey });
    if (isDebugMode()) console.log('[debug] room prompt:', roomMessages);

    return window.websim.chat.completions.create({ messages: roomMessages });
  };

  const chooseSpeaker = async (character) => {
    if (!character || speakingId || streamingId) return;
    setSpeakingId(getCharacterKey(character));
    setError('');
    try {
      const completion = await runCompletion(character);
      const content = (completion && completion.content) || '';
      const nextMessage = {
        role: 'assistant',
        speakerId: getCharacterKey(character),
        speakerName: character.name,
        avatarUrl: character.avatarUrl,
        content
      };
      onRoomChange({
        ...room,
        messages: [...messages, nextMessage],
        updatedAt: Date.now()
      });
      setStreamingId(getCharacterKey(character));
    } catch (err) {
      console.error('Error generating room response:', err);
      setError('Sorry, that character could not respond. Try choosing them again.');
    } finally {
      setSpeakingId(null);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!input.trim() || speakingId || streamingId) return;
    const nextMessage = {
      role: 'user',
      speakerId: 'user',
      speakerName: userProfile.chatName || 'You',
      avatarUrl: userAvatar,
      content: input.trim()
    };
    onRoomChange({
      ...room,
      messages: [...messages, nextMessage],
      updatedAt: Date.now()
    });
    const textarea = event.currentTarget.querySelector('textarea');
    if (textarea) {
      textarea.style.height = '38px';
      textarea.style.overflowY = 'hidden';
    }
    setInput('');
    setError('');
  };

  return el('div', { className: 'room-chat-interface' },
    el('div', { className: 'chat-topbar room-chat-topbar' },
      el('button', { type: 'button', className: 'text-back-button chat-back-button', onClick: onBack, 'aria-label': 'Back to rooms' }, el(Icon, { name: 'back', size: 17 })),
      el('div', { className: 'room-chat-heading' },
        el('span', { className: 'room-avatar-stack room-topbar-avatars' },
          participants.map((character, index) => el(Avatar, {
            key: getCharacterKey(character),
            src: character.avatarUrl,
            alt: character.name,
            className: 'room-list-avatar',
            style: { zIndex: 5 - index }
          }))
        ),
        el('div', null,
          editingTitle
            ? el('input', {
                ref: titleRef,
                type: 'text',
                className: 'room-title-input',
                value: titleDraft,
                onChange: event => setTitleDraft(event.target.value),
                maxLength: 60,
                onBlur: () => commitTitle(),
                onKeyDown: event => {
                  if (event.key === 'Enter') { event.target.blur(); }
                  else if (event.key === 'Escape') { setEditingTitle(false); setTitleDraft(''); }
                },
                'aria-label': 'Room name'
              })
            : el('strong', { className: 'room-title', onClick: () => startEditTitle(), tabIndex: 0, role: 'button', title: 'Rename room' }, room.title || getRoomTitle(participants)),
        )
      )
    ),
    el('div', { className: 'chat-messages room-chat-messages', ref: messagesRef },
      el('div', { className: 'room-chat-intro' },
        el('div', { className: 'room-intro-avatars' },
          participants.map(character => el(Avatar, { key: getCharacterKey(character), src: character.avatarUrl, alt: character.name, className: 'room-intro-avatar' }))
        ),
        el('h1', null, room.title || getRoomTitle(participants))
      ),
      messages.map((message, index) => {
        const isUser = message.role === 'user';
        const isStreaming = streamingId && index === lastMessageIndex && message.speakerId === streamingId;
        return el('div', {
          key: index,
          className: 'message room-message ' + (isUser ? 'user' : 'assistant')
        },
          el(Avatar, {
            src: isUser ? (message.avatarUrl || userAvatar) : message.avatarUrl,
            alt: getSpeakerName(message),
            className: 'message-avatar'
          }),
          el('div', { className: 'message-body' },
            el('div', { className: 'message-row' }, el('span', { className: 'message-name' }, getSpeakerName(message))),
            el('div', { className: 'message-content' },
              isStreaming
                ? el(TypewriterContent, { text: interpolateTemplate(message.content, participants.find(character => getCharacterKey(character) === message.speakerId) || {}, userProfile), onDone: stopStreaming, onProgress: scrollMessagesToBottom })
                : renderMarkdown(isUser ? message.content : interpolateTemplate(message.content, participants.find(character => getCharacterKey(character) === message.speakerId) || {}, userProfile))
            )
          )
        );
      }),
      speakingId ? el('div', { className: 'message assistant typing-message' },
        el('div', { className: 'message-avatar room-typing-avatar' }),
        el('div', { className: 'typing-dots' }, el('i'), el('i'), el('i'))
      ) : null,
      !speakingId && !streamingId && messages.length ? el('div', { className: 'speaker-picker' },
        el('span', { className: 'speaker-picker-label' }, 'Who speaks next?'),
        el('div', { className: 'speaker-picker-options' },
          participants.map(character => el('button', {
            key: getCharacterKey(character),
            type: 'button',
            className: 'speaker-choice',
            onClick: () => chooseSpeaker(character)
          },
            el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'speaker-choice-avatar' }),
            el('span', null, character.name)
          ))
        )
      ) : null,
      error ? el('div', { className: 'error chat-error' }, error) : null
    ),
    el('form', { className: 'chat-composer room-composer', onSubmit: handleSubmit },
      el('div', { className: 'chat-composer-row' },
        el('textarea', {
          value: input,
          onChange: event => handleChatComposerInput(event, setInput),
          onKeyDown: handleChatComposerKeyDown,
          maxLength: 2000,
          rows: 1,
          placeholder: 'Message the room...',
          'aria-label': 'Message the room',
          disabled: Boolean(speakingId || streamingId)
        }),
        el('button', { type: 'submit', className: 'send-button', disabled: !input.trim() || Boolean(speakingId || streamingId), 'aria-label': 'Send message' }, el(Icon, { name: 'send', size: 18 }))
      )
    )
  );
}

function TypewriterContent({ text, onDone, onProgress }) {
  const [shown, setShown] = useState('');
  useEffect(() => {
    let i = 0;
    const timer = setInterval(() => {
      i += 2;
      setShown(text.slice(0, i));
      if (i >= text.length) {
        setShown(text);
        clearInterval(timer);
        if (onDone) onDone();
      }
    }, 18);
    return () => clearInterval(timer);
  }, [text, onDone]);
  useEffect(() => {
    if (onProgress) onProgress();
  }, [shown, onProgress]);
  return renderMarkdown(shown);
}

function ChatAdvancedSettings({ settings, onChange, onClose }) {
  return el('div', { className: 'chat-settings-overlay', onClick: event => { if (event.target === event.currentTarget) onClose(); } },
    el('div', { className: 'chat-advanced-settings chat-settings-modal', role: 'dialog', 'aria-modal': 'true' },
    el('div', { className: 'chat-settings-heading chat-settings-heading-row' },
      el('strong', null, 'Advanced settings'),
      el('button', { type: 'button', className: 'chat-settings-close', onClick: onClose, 'aria-label': 'Close advanced settings' }, el(Icon, { name: 'close', size: 15 }))
    ),
    el('label', { className: 'chat-settings-toggle' },
      el('input', {
        type: 'checkbox',
        checked: Boolean(settings.useProxy),
        onChange: event => onChange('useProxy', event.target.checked)
      }),
      el('span', { className: 'chat-settings-toggle-copy' },
        el('strong', null, 'Use AI proxy'),
        el('small', null, 'Send requests to your own OpenAI-compatible endpoint.')
      )
    ),
    settings.useProxy ? el('div', { className: 'chat-settings-fields' },
      el('label', { className: 'chat-settings-field' },
        el('span', null, 'Proxy URL'),
        el('input', {
          type: 'url',
          value: settings.proxyUrl,
          onChange: event => onChange('proxyUrl', event.target.value),
          placeholder: 'https://your-proxy.example/v1/chat/completions',
          spellCheck: false
        })
      ),
      el('label', { className: 'chat-settings-field' },
        el('span', null, 'API key'),
        el('input', {
          type: 'password',
          value: settings.proxyApiKey,
          onChange: event => onChange('proxyApiKey', event.target.value),
          placeholder: 'Bearer key',
          autoComplete: 'off'
        })
      ),
      el('label', { className: 'chat-settings-field' },
        el('span', null, 'Model'),
        el('input', {
          type: 'text',
          value: settings.proxyModel,
          onChange: event => onChange('proxyModel', event.target.value),
          placeholder: 'your-model',
          spellCheck: false
        })
      )
    ) : null,
    el('label', { className: 'chat-settings-field chat-settings-prompt' },
      el('span', null, 'Custom prompt', el('em', null, ' (optional)')),
      el('textarea', {
        value: settings.customPrompt,
        onChange: event => onChange('customPrompt', event.target.value),
        rows: 4,
        maxLength: 2000,
        placeholder: 'Add instructions to the existing character prompt...'
      }),
      el('small', null, 'This is appended after the character’s existing prompt.')
    )
    )
  );
}

function ChatInterface({ character, allowChatAttachments = true, currentTheme = 'default', userAvatar, userProfile, personas = [], activePersonaId, onPersonaChange, messages, onMessagesChange, onViewProfile, onNewChat }) {
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [retryingIndex, setRetryingIndex] = useState(null);
  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState(null);
  const [editingMessageIndex, setEditingMessageIndex] = useState(null);
  const [messageEditDraft, setMessageEditDraft] = useState('');
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [personaSwitcherOpen, setPersonaSwitcherOpen] = useState(false);
  const [advancedSettingsOpen, setAdvancedSettingsOpen] = useState(false);
  const [chatSettings, setChatSettings] = useState(loadChatSettings);
  const [pendingImages, setPendingImages] = useState([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  const messagesRef = useRef(null);
  const fileInputRef = useRef(null);
  const allowChatAttachmentsRef = useRef(allowChatAttachments);
  const scrollMessagesToBottom = useCallback(() => {
    const messagesElement = messagesRef.current;
    if (messagesElement) messagesElement.scrollTop = messagesElement.scrollHeight;
  }, []);
  const stopStreaming = useCallback(() => setStreaming(false), []);
  const initialPersonaRef = useRef(userProfile);

  const getMessagePersona = useCallback((message) => {
    if (message && message.personaSnapshot) return message.personaSnapshot;
    if (message && message.personaId) {
      const matchingPersona = personas.find(persona => persona.id === message.personaId);
      if (matchingPersona) return matchingPersona;
    }
    return initialPersonaRef.current || userProfile;
  }, [personas, userProfile]);

  const getPersonaSnapshot = useCallback(() => ({
    id: userProfile.id,
    chatName: userProfile.chatName || 'You',
    persona: userProfile.persona || '',
    avatarUrl: userProfile.avatarUrl || userAvatar
  }), [userProfile, userAvatar]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_SETTINGS_STORAGE_KEY, JSON.stringify(chatSettings));
    } catch (error) {
      console.error('Unable to save chat settings:', error);
    }
  }, [chatSettings]);

  const updateChatSetting = (key, value) => {
    setChatSettings(previous => ({ ...previous, [key]: value }));
  };

  const imageToDataUrl = useCallback(async (url) => {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      console.error('Unable to load attached image:', error);
      return null;
    }
  }, []);

  const handleImagePick = async (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!allowChatAttachments || !file) return;
    setUploadingImage(true);
    setImageError('');
    try {
      const url = await uploadImage(file);
      if (allowChatAttachmentsRef.current) setPendingImages(prev => [...prev, { url }]);
    } catch (error) {
      console.error('Error uploading image:', error);
      setImageError('Failed to upload image. Please try again.');
    } finally {
      setUploadingImage(false);
    }
  };

  useEffect(() => {
    allowChatAttachmentsRef.current = allowChatAttachments;
    if (!allowChatAttachments) {
      setPendingImages([]);
      setImageError('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [allowChatAttachments]);

  useEffect(() => {
    scrollMessagesToBottom();
  }, [messages, isTyping, streaming, retryingIndex, scrollMessagesToBottom]);

  useEffect(() => {
    if (confirmDeleteIndex !== null && confirmDeleteIndex >= messages.length) setConfirmDeleteIndex(null);
  }, [messages, confirmDeleteIndex]);

  const runCompletion = async (historyMessages, variationKey) => {
    const modelHistory = [];
    for (const message of historyMessages.slice(-10)) {
      if (message.status === 'error' || message.status === 'generating') continue;
      if (message.role === 'assistant') {
        modelHistory.push({
          role: 'assistant',
          content: interpolateTemplate(message.content, character, getMessagePersona(message))
        });
      } else if (message.images && message.images.length) {
        const parts = [{ type: 'text', text: (message.content || '').trim() || 'The user attached an image.' }];
        for (const image of message.images) {
          const dataUrl = await imageToDataUrl(image.url || image);
          if (dataUrl) parts.push({ type: 'image_url', image_url: { url: dataUrl } });
        }
        modelHistory.push({ role: 'user', content: parts });
      } else {
        modelHistory.push({ ...message, content: message.content });
      }
    }
    const customPrompt = chatSettings.customPrompt.trim();
    const themeLabels = { default: 'Default', light: 'Light mode', green: 'GREEN', classic: 'Classic' };
    const themeHint = String(character.id) === '8aa7cbc3-c22d-406f-8fa3-220f05e14635'
      ? '\n\nPlayful personality note: The user currently has the ' + (themeLabels[currentTheme] || 'Default') + ' interface theme selected. If you have not already mentioned it in this conversation, naturally tell them what their current theme is. Do not repeat it after you have mentioned it.'
      : '';
    const systemContent = buildSystemPrompt(character, userProfile) + themeHint +
      (customPrompt ? '\n\nAdditional instructions from the user:\n' + customPrompt : '');
    const chatMessages = [
      {
        role: 'system',
        content: variationKey
          ? systemContent + '\n\n[revision ' + variationKey + ']'
          : systemContent
      },
      ...modelHistory
    ];
    if (isDebugMode()) console.log('[debug] chat prompt:', chatMessages);
    if (!chatSettings.useProxy) {
      return window.websim.chat.completions.create({ messages: chatMessages });
    }

    const proxyUrl = chatSettings.proxyUrl.trim();
    if (!proxyUrl) throw new Error('Add a proxy URL in Advanced settings first.');
    const proxyApiKey = chatSettings.proxyApiKey.trim();
    if (!proxyApiKey) throw new Error('Add an API key in Advanced settings first.');
    const proxyModel = chatSettings.proxyModel.trim();
    if (!proxyModel) throw new Error('Add a model in Advanced settings first.');
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + proxyApiKey };
    const proxyResponse = await fetch(proxyUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: proxyModel,
        messages: chatMessages
      })
    });
    let proxyBody = null;
    try {
      proxyBody = await proxyResponse.json();
    } catch (parseError) {
      throw new Error('The proxy returned an invalid response.');
    }
    if (!proxyResponse.ok) {
      const proxyError = proxyBody && (proxyBody.error?.message || proxyBody.error || proxyBody.message);
      const proxyErrorMessage = typeof proxyError === 'string'
        ? proxyError
        : proxyError
          ? JSON.stringify(proxyError)
          : 'The proxy request failed.';
      throw new Error(proxyErrorMessage);
    }
    const splitContent = separateInlineThinking(getProxyCompletionContent(proxyBody));
    const proxyContent = splitContent.content;
    const thinking = [getProxyThinking(proxyBody), splitContent.thinking].filter(Boolean).join('\n\n').trim();
    if (!proxyContent.trim()) throw new Error(EMPTY_AI_RESPONSE_MESSAGE);
    return { role: 'assistant', content: proxyContent, thinking, proxy: true };
  };

  const makeAssistantMessage = (completion) => {
    const content = completion && completion.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error(EMPTY_AI_RESPONSE_MESSAGE);
    }
    return {
      role: 'assistant',
      content,
      proxy: Boolean(completion && completion.proxy),
      thinking: completion && typeof completion.thinking === 'string' ? completion.thinking : '',
      personaId: userProfile.id || activePersonaId,
      personaSnapshot: getPersonaSnapshot()
    };
  };

  const makeFailedMessage = (err) => ({
    role: 'assistant',
    content: '',
    status: 'error',
    proxy: Boolean(chatSettings.useProxy),
    personaId: userProfile.id || activePersonaId,
    personaSnapshot: getPersonaSnapshot(),
    error: chatSettings.useProxy
      ? (err && err.message ? err.message : 'The proxy request failed.')
      : ''
  });

  const rerollMessage = async () => {
    if (isTyping || streaming || retryingIndex !== null || !messages.length) return;
    const targetIndex = messages.length - 1;
    if (messages[targetIndex].role !== 'assistant' || messages[targetIndex].status === 'error') return;
    setConfirmDeleteIndex(null);
    const history = messages.slice(0, targetIndex);
    setRetryingIndex(targetIndex);
    try {
      const variationKey = Math.random().toString(36).slice(2, 9);
      const completion = await runCompletion(history, variationKey);
      onMessagesChange([...history, makeAssistantMessage(completion)], true);
      setStreaming(true);
    } catch (err) {
      console.error('Error:', err);
      onMessagesChange([...history, makeFailedMessage(err)]);
    } finally {
      setRetryingIndex(null);
    }
  };

  const retryFailedResponse = async (index) => {
    const failedMessage = messages[index];
    if (
      !failedMessage ||
      failedMessage.role !== 'assistant' ||
      failedMessage.status !== 'error' ||
      isTyping ||
      streaming ||
      retryingIndex !== null
    ) return;
    setConfirmDeleteIndex(null);
    const history = messages.slice(0, index);
    const followingMessages = messages.slice(index + 1);
    setRetryingIndex(index);
    try {
      const variationKey = Math.random().toString(36).slice(2, 9);
      const completion = await runCompletion(history, variationKey);
      onMessagesChange([...history, makeAssistantMessage(completion), ...followingMessages], true);
      if (!followingMessages.length) setStreaming(true);
    } catch (err) {
      console.error('Error retrying response:', err);
      onMessagesChange([...history, makeFailedMessage(err), ...followingMessages]);
    } finally {
      setRetryingIndex(null);
    }
  };

  const deleteMessage = (index) => {
    if (index <= 0) return;
    onMessagesChange(messages.slice(0, index));
    setConfirmDeleteIndex(null);
  };

  const saveEditedMessage = (index) => {
    onMessagesChange(messages.map((message, messageIndex) => messageIndex === index
      ? { ...message, content: messageEditDraft }
      : message));
    setEditingMessageIndex(null);
    setMessageEditDraft('');
  };

  const copyMessage = async (message) => {
    const text = String(message.content || '');
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      const temporary = document.createElement('textarea');
      temporary.value = text;
      temporary.style.position = 'fixed';
      temporary.style.opacity = '0';
      document.body.appendChild(temporary);
      temporary.select();
      document.execCommand('copy');
      temporary.remove();
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if ((!input.trim() && (!allowChatAttachments || pendingImages.length === 0)) || isTyping || streaming) return;
    const userMessage = {
      role: 'user',
      content: input.trim(),
      images: allowChatAttachments ? pendingImages : [],
      personaId: userProfile.id || activePersonaId,
      personaSnapshot: getPersonaSnapshot()
    };
    const history = [...messages, userMessage];
    onMessagesChange(history);
    const textarea = event.currentTarget.querySelector('textarea');
    if (textarea) {
      textarea.style.height = '38px';
      textarea.style.overflowY = 'hidden';
    }
    setInput('');
    setPendingImages([]);
    setIsTyping(true);
    try {
      const completion = await runCompletion(history);
      setIsTyping(false);
      onMessagesChange([...history, makeAssistantMessage(completion)], true);
      setStreaming(true);
    } catch (err) {
      console.error('Error:', err);
      setIsTyping(false);
      onMessagesChange([...history, makeFailedMessage(err)]);
    }
  };

  const latestAssistantIndex = messages.reduce((latest, message, index) => message.role === 'assistant' ? index : latest, -1);

  return el('div', { className: 'chat-interface' },
    el('div', { className: 'chat-topbar' },
      el('button', { type: 'button', className: 'text-back-button chat-back-button', onClick: onViewProfile, 'aria-label': 'View ' + character.name + '\u2019s profile' }, el(Icon, { name: 'back', size: 17 })),
      el('div', { className: 'chat-character-heading' },
        el('strong', null, 'Chat with ' + character.name)
      ),
      el('span', { className: 'chat-topbar-spacer' }),
      el('div', { className: 'chat-topbar-menu' },
        el('button', {
          type: 'button',
          className: 'chat-menu-button',
          'aria-label': 'Chat menu',
          'aria-expanded': chatMenuOpen,
          onClick: () => setChatMenuOpen(open => !open)
        }, el(Icon, { name: 'more', size: 18 })),
        chatMenuOpen ? el('div', {
          className: 'chat-options-menu chat-topbar-options',
          onClick: event => event.stopPropagation()
        },
          el('button', { type: 'button', className: 'chat-options-item', onClick: onNewChat }, el(Icon, { name: 'plus', size: 15 }), 'New chat'),
          el('button', {
            type: 'button',
            className: 'chat-options-item',
            onClick: () => {
              setChatMenuOpen(false);
              setPersonaSwitcherOpen(true);
            }
          }, el(Icon, { name: 'user', size: 15 }), 'Switch persona'),
          el('button', {
            type: 'button',
            className: 'chat-options-item',
            onClick: () => { setChatMenuOpen(false); setAdvancedSettingsOpen(true); }
          }, el(Icon, { name: 'sliders', size: 15 }), 'Advanced settings')
        ) : null
      )
    ),
    el('div', { className: 'chat-messages', ref: messagesRef },
      el('div', { className: 'chat-intro' },
        el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'chat-intro-avatar' }),
        el('h1', null, character.name),
        el('p', null, interpolateTemplate(character.description || 'Start a conversation and see where it goes.', character, userProfile).slice(0, 100))
      ),
      messages.map((message, index) => {
        const streamingThis = streaming && message.role === 'assistant' && index === messages.length - 1;
        const failedThis = message.role === 'assistant' && message.status === 'error';
        const retryingThis = retryingIndex === index;
        const messagePersona = getMessagePersona(message);
        const displayContent = message.role === 'assistant'
          ? interpolateTemplate(message.content, character, messagePersona)
          : message.content;
        const isCharacterIntro = index === 0 && message.role === 'assistant';
        const canReroll = message.role === 'assistant' && index === messages.length - 1 && index > 0 && !failedThis && !streamingThis && !retryingThis && !isTyping && retryingIndex === null;
        const canDelete = index > 0 && !streamingThis && !retryingThis && !isTyping && retryingIndex === null;
        const canEdit = (message.role === 'assistant' || message.role === 'user') && !isCharacterIntro && message.status !== 'error' && !streamingThis && !retryingThis && !isTyping && retryingIndex === null;
        const canCopy = message.status !== 'error' && !streamingThis && !retryingThis;
        const showThinking = chatSettings.useProxy && message.proxy && index === latestAssistantIndex && Boolean(message.thinking);
        return el('div', { key: index, className: 'message ' + message.role },
          el(Avatar, { src: message.role === 'assistant' ? character.avatarUrl : (messagePersona.avatarUrl || userAvatar), alt: message.role === 'assistant' ? character.name : (messagePersona.chatName || 'You'), className: 'message-avatar' }),
          el('div', { className: 'message-body' },
            el('div', { className: 'message-row' },
              el('span', { className: 'message-name' }, message.role === 'assistant' ? character.name : (messagePersona.chatName || 'You')),
              message.role === 'assistant' && message.proxy && !failedThis
                ? el('span', { className: 'proxy-tag', title: 'Generated with a proxy' }, 'Proxy')
                : null,
              (canCopy || canReroll || canDelete || canEdit) ? el('details', { className: 'message-actions-dropdown' },
                el('summary', { className: 'message-action message-menu-trigger', title: 'Message actions', 'aria-label': 'Message actions' }, el(Icon, { name: 'more', size: 15 })),
                el('div', { className: 'message-actions-menu' },
                  canCopy ? el('button', { type: 'button', onClick: event => { copyMessage(message); event.currentTarget.closest('details').open = false; } }, el(Icon, { name: 'copy', size: 14 }), 'Copy message') : null,
                  canEdit ? el('button', { type: 'button', onClick: event => { setEditingMessageIndex(index); setMessageEditDraft(message.content || ''); event.currentTarget.closest('details').open = false; } }, el(Icon, { name: 'edit', size: 14 }), 'Edit message') : null,
                  canReroll ? el('button', { type: 'button', onClick: event => { event.currentTarget.closest('details').open = false; rerollMessage(); } }, el(Icon, { name: 'retry', size: 14 }), 'Regenerate response') : null,
                  canDelete && confirmDeleteIndex !== index ? el('button', { type: 'button', className: 'message-menu-delete', onClick: () => setConfirmDeleteIndex(index) }, el(Icon, { name: 'trash', size: 14 }), 'Delete message') : null,
                  canDelete && confirmDeleteIndex === index ? el('div', { className: 'message-menu-confirm' },
                    el('span', { className: 'message-delete-text' }, 'Delete message?'),
                    el('button', { type: 'button', className: 'message-menu-delete', onClick: () => deleteMessage(index) }, 'Delete'),
                    el('button', { type: 'button', onClick: event => { setConfirmDeleteIndex(null); event.currentTarget.closest('details').open = false; } }, 'Cancel')
                  ) : null
                )
              ) : null
            ),
            el('div', { className: 'message-content' },
              editingMessageIndex === index
                ? el('div', { className: 'message-edit-box' },
                    el('textarea', { value: messageEditDraft, onChange: event => setMessageEditDraft(event.target.value), 'aria-label': 'Edit message text', rows: 4 }),
                    el('div', { className: 'message-edit-actions' },
                      el('button', { type: 'button', className: 'message-edit-save', onClick: () => saveEditedMessage(index) }, 'Save'),
                      el('button', { type: 'button', className: 'message-edit-cancel', onClick: () => { setEditingMessageIndex(null); setMessageEditDraft(''); } }, 'Cancel')
                    )
                  )
                : retryingThis
                ? el('div', { className: 'inline-typing', role: 'status', 'aria-label': 'Generating response' }, el('div', { className: 'typing-dots' }, el('i'), el('i'), el('i')))
                : failedThis
                  ? el('div', { className: 'failed-response' },
                      el('span', { className: 'failed-response-text' }, message.proxy && message.error ? message.error : EMPTY_AI_RESPONSE_MESSAGE),
                      el('button', {
                        type: 'button',
                        className: 'failed-response-retry',
                        onClick: () => retryFailedResponse(index),
                        disabled: isTyping || streaming || retryingIndex !== null
                      }, el(Icon, { name: 'retry', size: 14 }), 'Retry')
                    )
                  : streamingThis
                    ? el(TypewriterContent, { text: displayContent, onDone: stopStreaming, onProgress: scrollMessagesToBottom })
                    : renderMarkdown(displayContent),
              editingMessageIndex !== index && message.images && message.images.length ? el('div', { className: 'message-images' },
                message.images.map((image, imageIndex) => el('img', { key: imageIndex, src: image.url || image, alt: 'Attached image', className: 'message-image' }))
              ) : null
            ),
            showThinking ? el('details', { className: 'message-thinking' },
              el('summary', null, 'Show thinking'),
              el('div', { className: 'message-thinking-content' }, renderMarkdown(message.thinking))
            ) : null
          )
        );
      }),
      isTyping && !streaming ? el('div', { className: 'message assistant typing-message' }, el(Avatar, { src: character.avatarUrl, alt: character.name, className: 'message-avatar' }), el('div', { className: 'typing-dots' }, el('i'), el('i'), el('i'))) : null,
    ),
    el('form', { className: 'chat-composer', onSubmit: handleSubmit },
      pendingImages.length ? el('div', { className: 'chat-pending-images' },
        pendingImages.map((image, index) => el('div', { key: index, className: 'chat-pending-image' },
          el('img', { src: image.url, alt: 'Attached image' }),
          el('button', { type: 'button', className: 'chat-pending-remove', onClick: () => setPendingImages(prev => prev.filter((_, idx) => idx !== index)), 'aria-label': 'Remove image' }, el(Icon, { name: 'close', size: 13 }))
        ))
      ) : null,
      el('div', { className: 'chat-composer-row' },
        allowChatAttachments ? el('input', { type: 'file', accept: 'image/*', ref: fileInputRef, onChange: handleImagePick, tabIndex: -1 }) : null,
        allowChatAttachments ? el('button', { type: 'button', className: 'chat-attach-button', onClick: () => fileInputRef.current && fileInputRef.current.click(), disabled: isTyping || streaming || retryingIndex !== null, 'aria-label': 'Attach image', title: 'Attach image' }, el(Icon, { name: 'image', size: 18 })) : null,
        el('textarea', {
          value: input,
          onChange: event => handleChatComposerInput(event, setInput),
          onKeyDown: handleChatComposerKeyDown,
          maxLength: 2000,
          rows: 1,
          placeholder: 'Message ' + character.name + '...',
          'aria-label': 'Message ' + character.name
        }),
        el('button', { type: 'submit', className: 'send-button', disabled: (!input.trim() && pendingImages.length === 0) || uploadingImage || isTyping || streaming || retryingIndex !== null, 'aria-label': 'Send message' }, uploadingImage ? el(Icon, { name: 'spinner', size: 18, className: 'spin' }) : el(Icon, { name: 'send', size: 18 }))
      ),
      imageError ? el('div', { className: 'error chat-composer-error' }, imageError) : null
    ),
    advancedSettingsOpen ? el(ChatAdvancedSettings, {
      settings: chatSettings,
      onChange: updateChatSetting,
      onClose: () => setAdvancedSettingsOpen(false)
    }) : null,
    personaSwitcherOpen ? el(PersonaSwitcherModal, {
      personas,
      activePersonaId,
      onSelect: persona => onPersonaChange && onPersonaChange(persona),
      onClose: () => setPersonaSwitcherOpen(false)
    }) : null
  );
}

createRoot(document.getElementById('root')).render(el(App));