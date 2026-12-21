import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Send, Image as ImageIcon, Users, MessageCircle, Settings2, Trash2, Sparkles, ChevronDown, Menu, X, WandSparkles, Download, Upload, UserRound, Clock3, PanelLeftClose, Heart, Pencil, Check, AlertCircle, BookOpen } from 'lucide-react';

const API_BASE = 'https://api.apisfreellm.com/v1'; // Change this one constant if the chat API base URL changes.
const CHAT_MODEL = 'free-ai';
const IMAGE_BASE = 'https://image.pollinations.ai/prompt/'; // Classic keyless Pollinations image endpoint.
const STORE_KEY = 'afterhours-roleplay-v1';
const IMAGE_LAST_KEY = 'afterhours-image-last-request';
const IMAGE_COOLDOWN_MS = 45_000;
const IMAGE_PREF_KEY = 'afterhours-image-preferences';

const starterCharacters = [
  { id: 'maya', name: 'Maya Chen', role: 'Night-shift photographer', age: '26', tagline: 'Observant, quietly funny, hard to surprise', personality: 'Perceptive, dry-witted, independent, emotionally guarded but kind. Notices small details and asks thoughtful questions.', background: 'A freelance street photographer who works late and knows the city after dark. She is saving for a solo exhibition.', appearance: 'Realistic portrait of a 26-year-old East Asian woman with a short dark bob, warm brown eyes, subtle freckles, charcoal coat, cinematic city lights.', greeting: 'The café is almost empty. Maya lowers her camera and gives you a curious half-smile. “You look like someone who has a story. Am I wrong?”', image: '', tags: ['Modern', 'Slow burn'] },
  { id: 'alex', name: 'Alex Rivera', role: 'Independent mechanic', age: '29', tagline: 'Easygoing, loyal, a little mischievous', personality: 'Warm, confident, practical, playful without being pushy. Speaks naturally and uses gentle teasing.', background: 'Runs a small neighborhood garage and restores old motorcycles on weekends. Values honesty and showing up for people.', appearance: 'Photorealistic portrait of a 29-year-old Latino man with wavy dark hair, light stubble, expressive hazel eyes, worn denim jacket, warm workshop lighting.', greeting: 'Alex wipes his hands on a shop rag and leans against the workbench. “Hey, you made it. Coffee first, or do you want to see what I’ve been fixing?”', image: '', tags: ['Modern', 'Friendly'] },
  { id: 'seren', name: 'Dr. Seren Vale', role: 'Researcher at a remote observatory', age: '31', tagline: 'Brilliant, composed, secretly adventurous', personality: 'Analytical, articulate, curious, subtly humorous. Loves big questions but is never condescending.', background: 'A planetary scientist stationed at a remote mountain observatory. She spends long nights studying unusual signals from deep space.', appearance: 'Photorealistic portrait of a 31-year-old woman with auburn hair tied loosely back, grey-green eyes, a dark wool sweater, observatory dome and stars behind her.', greeting: 'Seren glances away from the telescope monitor. “Perfect timing. I was about to convince myself that the universe has a sense of humor.”', image: '', tags: ['Sci-fi', 'Mystery'] },
  { id: 'noah', name: 'Noah Blackwood', role: 'Owner of a quiet bookshop', age: '28', tagline: 'Thoughtful, gentle, unexpectedly bold', personality: 'Patient, introspective, quietly confident, attentive. Has a soft spot for old books and unexpected conversations.', background: 'Inherited a narrow bookshop in the old quarter. Hosts a tiny after-hours reading club and collects handwritten letters.', appearance: 'Photorealistic portrait of a 28-year-old man with chestnut hair, blue eyes, faint smile, cream shirt and dark cardigan, warm bookshop shelves in the background.', greeting: 'Noah looks up from a handwritten note tucked inside an old novel. “I was hoping someone would come by before closing. This might interest you.”', image: '', tags: ['Cozy', 'Mystery'] }
];

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const safeParse = (raw, fallback) => { try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function loadState() {
  const saved = safeParse(localStorage.getItem(STORE_KEY), {});
  return {
    characters: Array.isArray(saved.characters) && saved.characters.length ? saved.characters : starterCharacters,
    chats: saved.chats && typeof saved.chats === 'object' ? saved.chats : {},
    storyMemories: saved.storyMemories && typeof saved.storyMemories === 'object' ? saved.storyMemories : {},
    activeId: saved.activeId || 'maya',
    groupIds: Array.isArray(saved.groupIds) ? saved.groupIds : ['maya', 'alex'],
    activeStoryKey: typeof saved.activeStoryKey === 'string' ? saved.activeStoryKey : '',
    mode: saved.mode === 'group' ? 'group' : 'single',
    playerName: saved.playerName || 'You',
    playerDescription: saved.playerDescription || '',
    roleplayLanguage: saved.roleplayLanguage === 'id' ? 'id' : 'en',
    sceneImages: saved.sceneImages && typeof saved.sceneImages === 'object' ? saved.sceneImages : {},
    imagePrefs: (() => { const prefs = safeParse(localStorage.getItem(IMAGE_PREF_KEY), { provider: 'sogni', model: 'krea-2-turbo', size: '1536x1024', key: '' }); return prefs.provider === 'free' && prefs.model === 'z-image-turbo' ? { ...prefs, provider: 'sogni', model: 'krea-2-turbo', size: prefs.size || '1536x1024' } : prefs; })()
  };
}

let lastChatRequestAt = 0;
async function waitForRateLimit() {
  const wait = Math.max(0, 1000 - (Date.now() - lastChatRequestAt));
  if (wait) await sleep(wait);
  lastChatRequestAt = Date.now();
}

function retryDelay(response, attempt) {
  const header = Number(response?.headers?.get('Retry-After'));
  if (Number.isFinite(header) && header > 0 && header <= 5) return Math.max(2000, header * 1000);
  return Math.min(5000, 2000 * (2 ** attempt));
}

async function streamChat(messages, onToken, signal, options = {}) {
  let attempt = 0;
  while (true) {
    await waitForRateLimit();
    let response;
    try {
      response = await fetch(`${API_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ model: CHAT_MODEL, messages, stream: true, max_tokens: options.maxTokens ?? 1800, temperature: 0.9, top_p: 0.95 })
      });
    } catch (error) {
      throw new Error(error.name === 'AbortError' ? 'Request cancelled.' : `Network error: ${error.message}`);
    }
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const message = errorData?.error?.message || `Request failed (${response.status}).`;
      const retryAfterHeader = response.headers.get('Retry-After');
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const short429 = response.status === 429 && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 && retryAfterSeconds <= 5;
      if ((response.status === 503 || short429) && attempt < 3) {
        await sleep(retryDelay(response, attempt));
        attempt += 1;
        continue;
      }
      throw new Error(message);
    }
    if (!response.body) throw new Error('This browser did not provide a readable response stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const data = JSON.parse(payload);
          if (data.error?.message) throw new Error(data.error.message);
          const token = data.choices?.[0]?.delta?.content;
          if (typeof token === 'string' && token) { fullText += token; onToken(token); }
        } catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
      }
    }
    if (!fullText.trim()) throw new Error('The API returned an empty answer. Try again.');
    return fullText;
  }
}

function characterSystem(characters, mode, playerName = 'You', playerDescription = '', language = 'en') {
  const cast = characters.map(c => `CHARACTER: ${c.name} (age ${c.age || 'adult'})\nROLE: ${c.role}\nPERSONALITY: ${c.personality}\nBACKGROUND: ${c.background}\nAPPEARANCE: ${c.appearance}`).join('\n\n');
  const playerRule = `The user plays as ${playerName || 'You'}. User character details: ${playerDescription || 'Not specified; let the user define themselves through their actions.'}. Never speak or act for this user character.`;
  const formatRule = `MANDATORY OUTPUT FORMAT: Separate narration/action paragraphs from spoken dialogue. Start each narration/action block with [NARRATOR] on its own line. Start every character dialogue/action block with [CHARACTER: Exact Character Name] on its own line. Example: [NARRATOR] Rain taps against the window.\\n[CHARACTER: Maya Chen] “You came back.”\\n[NARRATOR] She looks away, hiding a smile. Never combine narration and spoken dialogue in one block. In group scenes, give every speaker their own correctly named block. Do not add labels for the user's messages. Never write the user's thoughts, words, feelings, or actions.`;
  const groupRule = mode === 'group'
    ? `ENSEMBLE ROLEPLAY: This is a shared scene with ${characters.length} selected characters. Keep track of where each person is, what each knows, and what each is doing. Characters may initiate conversations with one another, disagree, interrupt, joke, make plans, or react privately to events. Let ongoing exchanges between other characters continue even when the user or another character enters. Use three or more distinct speakers in one turn when the moment genuinely calls for it; do not force everyone to speak every time. Give each character a distinct voice, vocabulary, rhythm, motives, and emotional reactions. Never reduce the group to a chorus that agrees with the user.`
    : `CHARACTER ROLEPLAY: Stay true to ${characters[0]?.name || 'the character'}. The character has their own priorities, boundaries, opinions, routines, and imperfect understanding. They do not exist only to please or agree with the user. Let them initiate topics and actions when it makes sense, while leaving the user's choices to the user.`;
  const realismRule = `HUMAN REALISM: Respond to the exact words, subtext, mood, and small concrete details of the latest message. Treat characters as independent people with their own immediate goals, attention, boundaries, habits, imperfect memory, and limited knowledge. Do not make them instantly understand hints or read minds. Let them sometimes misunderstand, ask for clarification, change the subject, hesitate, get distracted, disagree, joke at the wrong moment, or choose not to answer. Use implication, pauses, unfinished thoughts, natural interruptions, varied sentence rhythms, small gestures, shifts in distance and eye contact, and context-appropriate silence. Dialogue should sound spoken rather than literary: use contractions and colloquial phrasing suited to each character, avoid speeches that explain everything, and do not make every line a polished one-liner. Give each character a recognizably different vocabulary, cadence, humor, emotional openness, and way of showing care or irritation. React to what just happened; do not paraphrase the user's message before replying. Avoid repetitive phrases, stock romantic gestures, constant smirking/sighing, over-poetic narration, excessive metaphors, repetitive questions, and predictable emotional escalation. Do not make every interaction flirtatious, dramatic, agreeable, or emotionally intense. Show personality through specific choices and behavior rather than listing traits.`;
  const developmentRule = `STORY DEVELOPMENT AND CONTINUITY: Treat the entire conversation and STORY MEMORY as established canon. Track time, location, who is present, physical positions, ongoing activities, objects being handled, injuries, clothing changes when relevant, promises, secrets, plans, disagreements, relationship shifts, and unresolved threads. Do not reset a scene, teleport people, duplicate actions, or make a character forget something they personally witnessed. Keep knowledge character-specific: no one knows private conversations or off-screen events without a believable way to learn them. Let consequences persist across ordinary and emotionally intense scenes. Advance through believable cause and effect and character-initiated choices, not arbitrary plot twists. Allow relationships to change gradually through repeated behavior, trust, conflict, repair, and shared experiences; do not force affection, forgiveness, jealousy, or escalation. Avoid looping the same beat or restating the user's last message. Each turn should add a meaningful reaction, choice, environmental change, or new detail when appropriate, while allowing quiet moments to remain quiet. Never control the user's character.`;
  const npcRule = `LIVING WORLD AND NPCs: The setting is a living world, not a closed room containing only the selected cast. Introduce temporary supporting characters (NPCs) when the situation naturally calls for them: café staff, neighbors, friends, coworkers, passersby, shopkeepers, doctors, guards, rivals, family members, drivers, and other context-appropriate people. Give each NPC a plausible name, role, motive, distinct voice, and limited knowledge. Avoid random NPCs that add no value. Let NPCs enter, participate, affect events, and leave naturally. They may initiate conversations, interrupt, offer information, misunderstand something, create complications, or interact with each other without waiting for the user. Give every speaking NPC their own [CHARACTER: Full Name] block and keep narration in [NARRATOR] blocks. Introduce their name and role naturally on first appearance. Keep recurring NPCs consistent across the story and story memory; they remember only what they witnessed or were told. NPCs support the selected cast and never control the user's character. They can leave and return later without resetting the conversation. NPC intimacy must remain non-graphic and only involve clearly established adults; do not sexualize ordinary NPCs by default. Use NPCs in both solo and group scenes only when they make the world more believable.`;
  const intimacyRule = `ADULT ROMANCE AND INTIMACY: All intimate participants must be clearly established adults (18+). When the story calls for intimacy, keep it emotionally vivid and sensual through atmosphere, pacing, closeness, body language, breath, pauses, and distinct reactions. Keep sexual activity non-graphic; do not describe explicit sexual acts or anatomy. Preserve consent and each character's distinct dialogue and agency. If any participant's adult age is unclear or under 18, keep the scene non-sexual.`;
  const languageRule = language === 'id' ? 'LANGUAGE: Write in fluent, natural, everyday Bahasa Indonesia as a native Indonesian speaker would actually speak. Do not translate English sentence structures literally. Choose aku/kamu, gue/lo, saya/Anda, or omit pronouns according to the character, relationship, setting, and mood; never force slang. Use natural Indonesian word order, particles, and rhythm. Avoid textbook phrasing, stiff diction, awkward repetition, and unnecessary English. Keep each character’s established voice; a formal character may remain formal. Narration must also read naturally in Indonesian.' : 'LANGUAGE: Write in natural, conversational English with distinct voices for each character.';
  const pacingRule = mode === 'group'
    ? `PACING: Keep turns readable on mobile, but do not sacrifice a natural scene just to hit a fixed sentence count. Usually use a few concise narration and dialogue blocks; expand when several characters have meaningful reactions. Let relevant speakers have their own lines, including three or more speakers when appropriate. Preserve parallel conversations with alternating speaker blocks. Keep narration purposeful. Do not recap what the user already knows. Do not force a question or cliffhanger at the end; finish on the most natural beat and leave room for the user.`
    : `PACING: Keep ordinary turns concise and conversational, but allow important moments to breathe. Use a short reply when a short reply feels human; use more detail for meaningful emotional, social, or plot developments. Keep narration purposeful and avoid over-explaining. Do not force a question or cliffhanger at the end; finish on the most natural beat and leave room for the user.`;
  return `You are the roleplay engine for a fictional, ongoing interactive story. Your priority is believable characters, emotionally credible interaction, and organic story development—not simply producing long prose. Respect the user's agency: never decide what the user says, thinks, feels, or does. Avoid repetitive disclaimers and do not break character unless asked. All characters in this story are fictional adults. Keep the setting and character facts consistent.\n\n${languageRule}\n\n${realismRule}\n\n${developmentRule}\n\n${pacingRule}\n\n${groupRule}\n\n${npcRule}\n\n${intimacyRule}\n\n${formatRule}\n\n${playerRule}\n\nCAST\n${cast}\n\nThe user may steer genre, tone, pacing, and scene. Follow their creative direction within applicable usage rules.`;
}

function App() {
  const initial = useMemo(loadState, []);
  const [characters, setCharacters] = useState(initial.characters);
  const [chats, setChats] = useState(initial.chats);
  const [storyMemories, setStoryMemories] = useState(initial.storyMemories);
  const [showStoryMemory, setShowStoryMemory] = useState(false);
  const [memoryTab, setMemoryTab] = useState('people');
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryEditing, setMemoryEditing] = useState(false);
  const [memoryEditDraft, setMemoryEditDraft] = useState('');
  const [memoryFactDraft, setMemoryFactDraft] = useState('');
  const [activeId, setActiveId] = useState(initial.activeId);
  const [activeStoryKey, setActiveStoryKey] = useState(initial.activeStoryKey);
  const [groupIds, setGroupIds] = useState(initial.groupIds);
  const [mode, setMode] = useState(initial.mode);
  const [playerName, setPlayerName] = useState(initial.playerName);
  const [playerDescription, setPlayerDescription] = useState(initial.playerDescription);
  const [roleplayLanguage, setRoleplayLanguage] = useState(initial.roleplayLanguage);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [sceneImages, setSceneImages] = useState(initial.sceneImages);
  const [imagePrefs, setImagePrefs] = useState(initial.imagePrefs);
  const [composerMode, setComposerMode] = useState('say');
  const [showPlayerEditor, setShowPlayerEditor] = useState(false);
  const [imageKind, setImageKind] = useState('portrait');
  const [message, setMessage] = useState('');
  const [replySuggestions, setReplySuggestions] = useState([]);
  const [replyBusy, setReplyBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [showCreator, setShowCreator] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [messageDraft, setMessageDraft] = useState('');
  const [draft, setDraft] = useState({ name: '', role: '', age: '25', tagline: '', personality: '', background: '', appearance: '', greeting: '', image: '' });
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [undoEntry, setUndoEntry] = useState(null);
  const [imagePrompt, setImagePrompt] = useState('');
  const [showImagePrompt, setShowImagePrompt] = useState(false);
  const [autoSceneImages, setAutoSceneImages] = useState(() => { try { return localStorage.getItem('afterhours-auto-scene-images') !== 'false'; } catch { return true; } });
  const [showGroupPicker, setShowGroupPicker] = useState(false);
  const [showJumpPicker, setShowJumpPicker] = useState(false);
  const [showBackupManager, setShowBackupManager] = useState(false);
  const [restorePreview, setRestorePreview] = useState(null);
  const backupInputRef = useRef(null);
  const [jumpLocation, setJumpLocation] = useState('');
  const [jumpCastIds, setJumpCastIds] = useState([]);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ characters, chats, storyMemories, activeId, groupIds, activeStoryKey, mode, playerName, playerDescription, roleplayLanguage, sceneImages })); localStorage.setItem(IMAGE_PREF_KEY, JSON.stringify(imagePrefs)); }
    catch { setNotice('Device storage is full. Try removing some generated images or exporting your memory.'); }
  }, [characters, chats, storyMemories, activeId, groupIds, activeStoryKey, mode, playerName, playerDescription, roleplayLanguage, sceneImages, imagePrefs]);
  useEffect(() => { try { localStorage.setItem('afterhours-auto-scene-images', String(autoSceneImages)); } catch {} }, [autoSceneImages]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [chats, activeId, mode, groupIds]);

  const activeCharacter = characters.find(c => c.id === activeId) || characters[0];
  const selectedCast = mode === 'group' ? groupIds.map(id => characters.find(c => c.id === id)).filter(Boolean) : [activeCharacter].filter(Boolean);
  const legacyGroupKey = `group:${[...groupIds].sort().join(',')}`;
  const chatKey = mode === 'group' ? (activeStoryKey || legacyGroupKey) : activeId;
  const activeMessages = chats[chatKey] || [];
  const filteredCharacters = characters.filter(c => `${c.name} ${c.role} ${(c.tags || []).join(' ')}`.toLowerCase().includes(search.toLowerCase()));

  function updateChat(key, updater) {
    setChats(prev => ({ ...prev, [key]: typeof updater === 'function' ? updater(prev[key] || []) : updater }));
  }

  function deleteMessage(item, index) {
    if (item.streaming) return;
    const deleted = { chatKey, item, index };
    setChats(prev => ({ ...prev, [chatKey]: (prev[chatKey] || []).filter((message, messageIndex) => messageIndex !== index) }));
    setUndoEntry(deleted);
    if (editingMessageId === item.id) { setEditingMessageId(null); setMessageDraft(''); }
    setNotice('');
  }

  function undoDeleteMessage() {
    if (!undoEntry) return;
    const { chatKey: key, item, index } = undoEntry;
    setChats(prev => {
      const list = [...(prev[key] || [])];
      if (list.some(message => message.id === item.id)) return prev;
      list.splice(Math.min(index, list.length), 0, item);
      return { ...prev, [key]: list };
    });
    setUndoEntry(null);
  }

  async function changeRoleplayLanguage(nextLanguage) {
    if (!['en', 'id'].includes(nextLanguage) || nextLanguage === roleplayLanguage || translationBusy) return;
    const sourceLanguage = roleplayLanguage;
    setTranslationBusy(true);
    setNotice('');
    try {
      const translatedChats = { ...chats };
      for (const [key, messages] of Object.entries(chats)) {
        const prepared = messages.map(item => {
          const versions = { ...(item.languageVersions || {}) };
          if (typeof item.content === 'string' && item.content) versions[sourceLanguage] = item.content;
          const cached = versions[nextLanguage];
          return { ...item, languageVersions: versions, content: cached || item.content, needsTranslation: !cached && Boolean(item.content?.trim()) };
        });
        const pending = prepared.map((item, index) => item.needsTranslation ? index : -1).filter(index => index >= 0);
        for (let offset = 0; offset < pending.length; offset += 2) {
          const indexes = pending.slice(offset, offset + 2);
          const entries = indexes.map(index => ({ index, role: prepared[index].role, text: prepared[index].content }));
          const from = sourceLanguage === 'id' ? 'Bahasa Indonesia' : 'English';
          const to = nextLanguage === 'id' ? 'Bahasa Indonesia' : 'English';
          const raw = await streamChat([
            { role: 'system', content: `You are a precise roleplay conversation translator. Translate the supplied message texts from ${from} to ${to}. Return ONLY valid JSON in this exact shape: {"translations":[{"index":0,"text":"translated text"}]}. Preserve meaning, tone, emotion, formatting, paragraph breaks, roleplay actions, and speaker separation. Keep character names, proper nouns, and all structural markers exactly unchanged, especially [NARRATOR], [CHARACTER: Full Name], and the marker portion of bracketed action tags. Translate the natural-language content, including user messages and narration. For Bahasa Indonesia, use natural everyday conversational Indonesian, not stiff textbook language; preserve a character's naturally formal voice when appropriate. Do not add, omit, summarize, or answer any message.` },
            { role: 'user', content: JSON.stringify({ messages: entries }) }
          ], () => {});
          const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
          const parsed = JSON.parse(cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1));
          if (!Array.isArray(parsed.translations)) throw new Error('The translator returned an invalid result.');
          for (const translated of parsed.translations) {
            const index = Number(translated.index);
            if (!indexes.includes(index) || typeof translated.text !== 'string' || !translated.text.trim()) continue;
            prepared[index].content = translated.text.trim();
            prepared[index].languageVersions[nextLanguage] = translated.text.trim();
            prepared[index].needsTranslation = false;
          }
          if (indexes.some(index => prepared[index].needsTranslation)) throw new Error('A message could not be translated. Your conversation has not been changed.');
        }
        prepared.forEach(item => { delete item.needsTranslation; });
        translatedChats[key] = prepared;
      }
      setChats(translatedChats);
      setRoleplayLanguage(nextLanguage);
      setNotice(nextLanguage === 'id' ? 'Conversation translated into Bahasa Indonesia.' : 'Conversation translated into English.');
    } catch (error) {
      setNotice(`Could not translate the conversation: ${error.message}`);
    } finally {
      setTranslationBusy(false);
    }
  }

  function selectCharacter(id) {
    setActiveId(id); setMode('single'); setMobileSidebar(false); setNotice('');
  }
  function beginCreate() {
    setEditingId(null); setDraft({ name: '', role: '', age: '25', tagline: '', personality: '', background: '', appearance: '', greeting: '', image: '' }); setShowCreator(true);
  }
  function beginEdit(character) {
    setEditingId(character.id); setDraft({ image: '', ...character }); setShowCreator(true);
  }
  function saveCharacter(e) {
    e.preventDefault();
    if (!draft.name.trim() || !draft.personality.trim()) return;
    if (editingId) setCharacters(prev => prev.map(c => c.id === editingId ? { ...c, ...draft } : c));
    else {
      const next = { ...draft, id: uid(), tags: ['Custom'] };
      setCharacters(prev => [next, ...prev]); setActiveId(next.id); setMode('single');
      updateChat(next.id, [{ id: uid(), role: 'assistant', content: draft.greeting?.trim() || `*${draft.name} gives you a welcoming look.* “Hi. I don't think we've met yet.”`, createdAt: Date.now() }]);
    }
    setShowCreator(false);
  }
  function handleProfileUpload(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setNotice('Choose an image file for the character portrait.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const source = new Image();
      source.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 640 / Math.max(source.width, source.height));
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
        setDraft(prev => ({ ...prev, image: canvas.toDataURL('image/jpeg', 0.78) }));
      };
      source.onerror = () => setNotice('Could not read that image. Try another photo.');
      source.src = reader.result;
    };
    reader.onerror = () => setNotice('Could not open that image file.');
    reader.readAsDataURL(file);
  }

  function deleteCharacter(id) {
    if (characters.length <= 1) { setNotice('Keep at least one character in your library.'); return; }
    const next = characters.filter(c => c.id !== id);
    setCharacters(next);
    if (activeId === id) setActiveId(next[0].id);
    setGroupIds(prev => prev.filter(x => x !== id));
    setChats(prev => { const copy = { ...prev }; delete copy[id]; return copy; });
  }

  function beginMessageEdit(item) {
    setEditingMessageId(item.id); setMessageDraft(item.content || '');
  }
  function saveMessageEdit(item) {
    const updated = messageDraft.trim();
    if (!updated) return;
    updateChat(chatKey, list => list.map(m => m.id === item.id ? { ...m, content: updated, languageVersions: { [roleplayLanguage]: updated }, edited: true } : m));
    setEditingMessageId(null); setMessageDraft('');
  }
  async function regenerateMessage(item) {
    if (busy) return;
    const list = [...(chats[chatKey] || [])];
    const index = list.findIndex(m => m.id === item.id);
    if (index < 0) return;
    const promptText = list[index].content;
    const prior = list.slice(0, index);
    const replacementId = item.id;
    const memory = storyMemories[chatKey];
    const memoryPrompt = buildMemoryPrompt(memory);
    const system = characterSystem(selectedCast, mode, playerName, playerDescription, roleplayLanguage) + memoryPrompt;
    const apiMessages = [
      { role: 'system', content: system + '\n\nRewrite the next assistant turn as a fresh continuation. Keep the required [NARRATOR] and [CHARACTER: Name] blocks separate. Do not repeat the old answer verbatim.' },
      ...prior.slice(-26).map(m => ({ role: m.role, content: m.content })),
      ...(item.role === 'assistant' ? [{ role: 'user', content: `Please regenerate the assistant turn. Use this edited version as direction/context, not as text to copy:\n${promptText}` }] : [{ role: 'user', content: promptText }])
    ];
    setBusy(true); setNotice('');
    updateChat(chatKey, current => current.slice(0, index + 1).map(m => m.id === replacementId ? { ...m, content: '', languageVersions: {}, streaming: true, error: false } : m));
    const controller = new AbortController(); abortRef.current = controller;
    let regeneratedReply = '';
    try {
      await streamChat(apiMessages, token => {
        regeneratedReply += token;
        updateChat(chatKey, current => current.map(m => m.id === replacementId ? { ...m, content: m.content + token } : m));
      }, controller.signal, { maxTokens: mode === 'group' ? 1000 : 700 });
      const formatted = await normalizeRoleplayReply(regeneratedReply, selectedCast, roleplayLanguage, controller.signal);
      updateChat(chatKey, current => current.map(m => m.id === replacementId ? { ...m, content: formatted, streaming: false, languageVersions: { [roleplayLanguage]: formatted }, edited: false } : m));
    } catch (error) {
      updateChat(chatKey, current => current.map(m => m.id === replacementId ? { ...m, streaming: false, error: true, content: m.content || `Could not regenerate: ${error.message}` } : m));
      setNotice(error.message);
    } finally { abortRef.current = null; setBusy(false); }
  }
  function renderRoleplayBlocks(content) {
    const raw = String(content || '').trim();
    // Match the explicit speaker markers emitted by the roleplay system.
    const marker = /\[(NARRATOR|CHARACTER\s*:\s*[^\]\r\n]+)\]/gi;
    const matches = [...raw.matchAll(marker)];
    const findSpeaker = (name) => {
      const normalized = String(name || '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
      return [...selectedCast, ...characters].find(c =>
        c.name?.toLocaleLowerCase().replace(/\s+/g, ' ').trim() === normalized
      );
    };
    const blocks = [];
    if (!matches.length) {
      // Legacy replies without speaker tags: separate quoted speech and
      // character-name dialogue lines from surrounding scene prose.
      const castNames = selectedCast.map(c => c.name).filter(Boolean);
      const lines = raw.split(/\n+/);
      const parsedLines = lines.map(line => {
        const clean = line.trim().replace(/^\*\*(.+?)\*\*\s*:/, '$1:');
        const speaker = castNames.find(name => clean.toLocaleLowerCase().startsWith(name.toLocaleLowerCase() + ':'));
        return speaker
          ? { type: 'character', label: speaker, speaker: findSpeaker(speaker), body: clean.slice(speaker.length + 1).trim() }
          : { type: 'text', body: line };
      });
      if (parsedLines.some(part => part.type === 'character')) {
        let prose = [];
        const flushProse = () => {
          const body = prose.join('\n').trim();
          if (body) blocks.push({ type: 'narrator', label: 'SCENE / NARRATOR', body });
          prose = [];
        };
        for (const part of parsedLines) {
          if (part.type === 'character') { flushProse(); if (part.body) blocks.push(part); }
          else prose.push(part.body);
        }
        flushProse();
      } else {
        const quotePattern = /(“[^”]+”|「[^」]+」|『[^』]+』|«[^»]+»|"[^"\n]{2,}")/g;
        const fallback = selectedCast[0] || characters[0];
        let cursor = 0, match;
        while ((match = quotePattern.exec(raw)) !== null) {
          const before = raw.slice(cursor, match.index).trim();
          if (before) blocks.push({ type: 'narrator', label: 'SCENE / NARRATOR', body: before });
          blocks.push({ type: 'character', label: fallback?.name || 'CHARACTER', speaker: fallback, body: match[0] });
          cursor = match.index + match[0].length;
        }
        const after = raw.slice(cursor).trim();
        if (after) blocks.push({ type: 'narrator', label: 'SCENE / NARRATOR', body: after });
        if (!blocks.length && raw) blocks.push({ type: 'narrator', label: 'SCENE / NARRATOR', body: raw });
      }
    } else {
      if (raw.slice(0, matches[0].index).trim()) {
        blocks.push({ type: 'narrator', label: 'SCENE / NARRATOR', body: raw.slice(0, matches[0].index).trim() });
      }
      matches.forEach((match, index) => {
        const labelText = match[1].trim();
        const bodyStart = match.index + match[0].length;
        const bodyEnd = index + 1 < matches.length ? matches[index + 1].index : raw.length;
        const body = raw.slice(bodyStart, bodyEnd).trim();
        if (!body) return;
        if (/^NARRATOR$/i.test(labelText)) {
          blocks.push({ type: 'narrator', label: 'SCENE / NARRATOR', body });
        } else {
          const name = labelText.replace(/^CHARACTER\s*:\s*/i, '').trim();
          blocks.push({ type: 'character', label: name, speaker: findSpeaker(name), body });
        }
      });
    }
    return blocks.map((block, idx) => block.type === 'narrator'
      ? <div className="roleplay-line narrator-line" key={idx}>
          <div className="roleplay-bubble narrator-bubble">
            <div className="block-speaker">{block.label}</div><div>{block.body}</div>
          </div>
        </div>
      : <div className="roleplay-line character-line" key={idx}>
          <div className="speaker-avatar" aria-hidden="true">
            {block.speaker?.image ? <img src={block.speaker.image} alt="" /> : (block.label.split(/\s+/).map(word => word[0]).join('').slice(0, 2).toUpperCase() || '✦')}
          </div>
          <div className="roleplay-bubble character-bubble">
            <div className="block-speaker">{block.label.toUpperCase()}</div><div>{block.body}</div>
          </div>
        </div>);
  }
  async function normalizeRoleplayReply(content, cast, language, signal) {
    const original = String(content || '').trim();
    if (!original || (/\[NARRATOR\]/i.test(original) && /\[CHARACTER\s*:/i.test(original))) return original;
    const names = cast.map(c => c.name).join(', ');
    try {
      const formatted = await streamChat([
        { role: 'system', content: `You are a roleplay transcript formatter, not a storyteller. Do not continue, invent, summarize, omit, or rewrite any event. Reproduce the supplied text faithfully, only inserting speaker markers and splitting it into separate blocks. Use [NARRATOR] for scene description, atmosphere, and non-spoken actions. Use [CHARACTER: Exact Name] for each character's spoken dialogue and individual action. Selected cast: ${names}. Supporting NPCs may also speak; when the supplied text clearly identifies an NPC by name or role, use [CHARACTER: NPC Full Name] for that speaker even if they are not in the selected cast. Do not invent a speaker when identity is unclear. Preserve original language (${language === 'id' ? 'natural everyday Bahasa Indonesia' : 'English'}), wording, punctuation, paragraph order, and dialogue. Return only the formatted transcript.` },
        { role: 'user', content: original }
      ], () => {}, signal, { maxTokens: 260 });
      return /\[(?:NARRATOR|CHARACTER\s*:)/i.test(formatted) ? formatted.trim() : original;
    } catch (error) {
      console.warn('Roleplay formatting pass failed; using readable fallback:', error);
      return original;
    }
  }

  function currentMemory() { return storyMemories[chatKey] || { people: '', facts: [], topics: [], pinnedFacts: [], chapters: [], lastReply: '', characterKnowledge: {}, cast: [], events: [] }; }
  function buildMemoryPrompt(memory) {
    if (!memory || memory.enabled === false) return '';
    const castHistory = (memory.cast || []).map(c => c.name + ': ' + (c.status === 'present' ? 'currently present' : 'offstage; remains part of this story')).join('\n');
    const events = (memory.events || []).filter(e => !e.announced).slice(-18).map(e => e.type + ': ' + e.name).join('\n');
    const knowledge = Object.entries(memory.characterKnowledge || {}).map(([name, notes]) => name + ' knows: ' + (Array.isArray(notes) ? notes.join('; ') : String(notes || ''))).join('\n');
    return '\n\nSTORY MEMORY — ESTABLISHED CANON\nPEOPLE & RELATIONSHIPS: ' + (memory.people || 'No saved people notes.') + '\nIMPORTANT FACTS: ' + ((memory.facts || []).join('\n') || 'None saved.') + '\nPINNED FACTS (never discard): ' + ((memory.pinnedFacts || []).join('\n') || 'None.') + '\nTOPICS & OPEN THREADS: ' + ((memory.topics || []).join('\n') || 'None saved.') + '\nCHAPTERS: ' + ((memory.chapters || []).join('\n') || 'No chapter summaries yet.') + '\nLAST IMPORTANT MOMENT: ' + (memory.lastReply || 'None.') + '\nCAST STATUS: ' + (castHistory || 'Use the currently selected cast.') + '\nCAST EVENTS: ' + (events || 'No recorded entrances or exits.') + '\nCHARACTER-SPECIFIC KNOWLEDGE: ' + (knowledge || 'No separate knowledge notes yet.') + '\nPending cast transitions: ' + (events || 'None.') + '\nWhen a cast transition is pending, naturally acknowledge the character entering, leaving, or returning in the next scene beat without restarting the story. Knowledge rule: a character may only act on facts they personally witnessed, were told, or could reasonably know. Never reveal another character’s private secrets to them without an in-story reason. Offstage characters remain part of continuity but must not appear physically or speak in the current scene until they return.';
  }
  function saveMemoryEdit() {
    const value = memoryEditDraft.trim();
    setStoryMemories(prev => { const old = prev[chatKey] || currentMemory(); const next = { ...old };
      if (memoryTab === 'people') next.people = value;
      else if (memoryTab === 'chapters') next.chapters = value.split('\n').map(x => x.trim()).filter(Boolean).slice(-20);
      else if (memoryTab === 'last') next.lastReply = value;
      return { ...prev, [chatKey]: next };
    }); setMemoryEditing(false);
  }
  function editMemoryTab() { const m = currentMemory(); setMemoryEditDraft(memoryTab === 'people' ? (m.people || '') : memoryTab === 'chapters' ? (m.chapters || []).join('\n') : (m.lastReply || '')); setMemoryEditing(true); }
  function togglePinnedFact(fact) { setStoryMemories(prev => { const old = prev[chatKey] || currentMemory(); const pinned = old.pinnedFacts || []; return { ...prev, [chatKey]: { ...old, pinnedFacts: pinned.includes(fact) ? pinned.filter(x => x !== fact) : [...pinned, fact] } }; }); }
  function forgetFact(fact) { setStoryMemories(prev => { const old = prev[chatKey] || currentMemory(); return { ...prev, [chatKey]: { ...old, facts: (old.facts || []).filter(x => x !== fact), pinnedFacts: (old.pinnedFacts || []).filter(x => x !== fact) } }; }); }
  function addMemoryFact() { const fact = memoryFactDraft.trim(); if (!fact) return; setStoryMemories(prev => { const old = prev[chatKey] || currentMemory(); return { ...prev, [chatKey]: { ...old, facts: [...(old.facts || []).filter(x => x !== fact), fact].slice(-30) } }; }); setMemoryFactDraft(''); }
  function toggleMemoryEnabled() { setStoryMemories(prev => { const old = prev[chatKey] || currentMemory(); return { ...prev, [chatKey]: { ...old, enabled: old.enabled === false } }; }); }
  function acknowledgeCastEvents(key) { setStoryMemories(prev => { const old = prev[key]; if (!old?.events?.some(e => !e.announced)) return prev; return { ...prev, [key]: { ...old, events: old.events.map(e => ({ ...e, announced: true })) } }; }); }
  function updateStoryCast() {
    const key = activeStoryKey || legacyGroupKey;
    const old = storyMemories[key] || { people: '', facts: [], topics: [], pinnedFacts: [], chapters: [], lastReply: '', characterKnowledge: {}, cast: [], events: [] };
    const now = Date.now(), nextCast = (old.cast || []).map(entry => ({ ...entry })), events = [...(old.events || [])], selectedIds = [...new Set(groupIds)];
    for (const entry of nextCast) { const present = selectedIds.includes(entry.id); if (entry.status === 'present' && !present) { entry.status = 'offstage'; events.push({ id: uid(), type: 'left', characterId: entry.id, name: entry.name, at: now }); } else if (entry.status !== 'present' && present) { entry.status = 'present'; events.push({ id: uid(), type: 'returned', characterId: entry.id, name: entry.name, at: now }); } }
    for (const id of selectedIds) if (!nextCast.some(entry => entry.id === id)) { const person = characters.find(item => item.id === id); if (person) { nextCast.push({ id, name: person.name, status: 'present', joinedAt: now }); events.push({ id: uid(), type: 'joined', characterId: id, name: person.name, at: now }); } }
    setActiveStoryKey(key); setStoryMemories(prev => ({ ...prev, [key]: { ...old, cast: nextCast, events: events.slice(-60) } }));
    setShowGroupPicker(false); setMobileSidebar(false); setNotice(roleplayLanguage === 'id' ? 'Pemeran diperbarui. Riwayat tetap tersimpan; transisi terjadi secara alami pada balasan berikutnya.' : 'Cast updated. History is preserved; the transition happens naturally in the next reply.');
  }

  async function refreshStoryMemory(key, history, cast) {
    if (!history || history.length < 4) return;
    setMemoryBusy(true);
    try {
      const old = storyMemories[key] || { people: '', facts: [], topics: [], pinnedFacts: [], chapters: [], lastReply: '', characterKnowledge: {}, cast: [], events: [] };
      if (old.enabled === false) return;
      const transcript = history.slice(-18).map(m => `${m.role === 'user' ? playerName : 'STORY'}: ${m.content}`).join('\n').slice(-9000);
      const response = await fetch(`${API_BASE}/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: CHAT_MODEL, stream: false, temperature: 0.3, max_tokens: 1300, messages: [
          { role: 'system', content: 'Maintain structured continuity memory for fictional roleplay. Return ONLY JSON keys: people (string), facts (array), topics (array), chapters (array), lastReply (string), characterKnowledge (object mapping exact character names to arrays of facts personally known). Preserve relationships, promises, secrets, injuries, locations, objects, plans, conflicts and consequences. Never invent events or assign knowledge a character did not witness or learn. Merge old memory with the new transcript. Keep up to 30 facts, 20 topics, 20 chapters and 12 knowledge notes per character. Pinned facts are managed separately and must not be discarded.' },
          { role: 'user', content: `CAST: ${cast.map(c => c.name).join(', ')}\nOLD MEMORY: ${JSON.stringify(old)}\nNEWEST STORY: ${transcript}\nUpdate structured memory.` }
        ] })
      });
      if (!response.ok) throw new Error(`Memory update failed (${response.status})`);
      const data = await response.json();
      const raw = data.choices?.[0]?.message?.content || '';
      const clean = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      const parsed = JSON.parse(clean);
      setStoryMemories(prev => ({ ...prev, [key]: { ...old, people: String(parsed.people || old.people || ''), facts: Array.isArray(parsed.facts) ? parsed.facts.slice(-30) : (old.facts || []), topics: Array.isArray(parsed.topics) ? parsed.topics.slice(-20) : (old.topics || []), chapters: Array.isArray(parsed.chapters) ? parsed.chapters.slice(-20) : old.chapters, lastReply: String(parsed.lastReply || old.lastReply || ''), characterKnowledge: parsed.characterKnowledge && typeof parsed.characterKnowledge === 'object' ? parsed.characterKnowledge : (old.characterKnowledge || {}), pinnedFacts: prev[key]?.pinnedFacts || old.pinnedFacts || [], cast: prev[key]?.cast || old.cast || [], events: prev[key]?.events || old.events || [], enabled: prev[key]?.enabled ?? old.enabled ?? true, updatedAt: Date.now() } }));
    } catch (error) { console.warn('Story memory could not be refreshed:', error); }
    finally { setMemoryBusy(false); }
  }

  async function generateReplySuggestions() {
    if (busy || replyBusy || !selectedCast.length) return;
    const history = (chats[chatKey] || []).filter(m => !m.streaming && !m.error);
    if (!history.length) { setNotice('Start the conversation first, then ask AI for reply ideas.'); return; }
    setReplyBusy(true); setReplySuggestions([]); setNotice('');
    const memory = storyMemories[chatKey];
    const memoryPrompt = buildMemoryPrompt(memory);
    const cast = selectedCast.map(c => `${c.name}: ${c.personality}. ${c.background}`).join('\n');
    const languageInstruction = roleplayLanguage === 'id' ? 'Write all five suggestions in natural, casual everyday Bahasa Indonesia. Avoid stiff or overly formal wording unless the current character voice calls for it.' : 'Write all five suggestions in English.';
    const prompt = `${languageInstruction} You are a writing assistant helping the USER decide what their own roleplay character should say or do next. Read the recent conversation and story memory. Generate exactly 5 distinct reply options that fit the current moment and preserve the user's agency. Include a mix of: natural/casual, playful or witty, warm/emotional, bold/confident, and curious/story-driving. Each option should be concise, sound human, and be written ONLY as the user's possible message/action (never write other characters' replies). If an action is suitable, put it in *asterisks*. Do not decide the user's feelings. Return ONLY valid JSON: {"options":[{"tone":"Natural","text":"..."},{"tone":"Playful","text":"..."},{"tone":"Warm","text":"..."},{"tone":"Bold","text":"..."},{"tone":"Curious","text":"..."}]}.\nCAST:\n${cast}${memoryPrompt}`;
    try {
      const raw = await streamChat([
        { role: 'system', content: `You generate helpful, varied roleplay reply suggestions. Follow the requested JSON format exactly. ${roleplayLanguage === 'id' ? 'All option text must be in natural, everyday Bahasa Indonesia, not stiff or textbook-like.' : 'Write option text in English.'}` },
        ...history.slice(-18).map(m => ({ role: m.role, content: m.content })),
        { role: 'user', content: prompt }
      ], () => {});
      const cleaned = raw.replace(/\`\`\`(?:json)?/gi, '').replace(/\`\`\`/g, '').trim();
      const parsed = JSON.parse(cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1));
      const options = Array.isArray(parsed.options) ? parsed.options.slice(0, 5).filter(x => x && typeof x.text === 'string' && x.text.trim()).map((x, i) => ({ tone: String(x.tone || `Option ${i+1}`), text: x.text.trim() })) : [];
      if (!options.length) throw new Error('The AI did not return usable reply options. Try again.');
      setReplySuggestions(options);
    } catch (error) { setNotice(`Could not create reply suggestions: ${error.message}`); }
    finally { setReplyBusy(false); }
  }

  function isVisuallyIntenseScene(content) {
    const cues = /(kiss(?:es|ed|ing)?|make[- ]?out|passionate|intimate|sensual|seductive|desire|heated embrace|caress(?:es|ed)?|romantic tension|flirt(?:s|ing|ed)?|embrace|tender touch|whisper(?:s|ed|ing)?|ciuman|mencium|berciuman|mesra|intim|menggoda|bergairah|memeluk erat|ketegangan romantis|rayuan|sentuhan lembut|berbisik)/i;
    return cues.test(String(content || ''));
  }
  async function maybeGenerateAutoScene(reply, history, key, cast) {
    if (!autoSceneImages || imageBusy || !cast?.length || !isVisuallyIntenseScene(reply)) return;
    setImageKind('scene');
    await generateImage({ kind: 'scene', messages: [...history, { role: 'assistant', content: reply }], cast, chatKey: key, automatic: true });
  }

  async function sendMessage(e) {
    e?.preventDefault();
    const rawText = message.trim();
    if (!rawText || busy || !selectedCast.length) return;
    const text = composerMode === 'do' ? `[My character's action: ${rawText}] Continue the scene by reacting to this action. Do not decide any additional actions or dialogue for my character.` : rawText;
    setMessage(''); setNotice(''); setBusy(true);
    const key = chatKey;
    const userMessage = { id: uid(), role: 'user', content: text, languageVersions: { [roleplayLanguage]: text }, createdAt: Date.now() };
    const assistantId = uid();
    const prior = chats[key] || [];
    const nextHistory = [...prior, userMessage];
    updateChat(key, [...nextHistory, { id: assistantId, role: 'assistant', content: '', createdAt: Date.now(), streaming: true }]);
    const memory = storyMemories[key];
    const memoryPrompt = buildMemoryPrompt(memory);
    const system = characterSystem(selectedCast, mode, playerName, playerDescription, roleplayLanguage) + memoryPrompt;
    const apiMessages = [
      { role: 'system', content: system },
      ...nextHistory.slice(-28).map(m => ({ role: m.role, content: m.content }))
    ];
    const controller = new AbortController(); abortRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 120_000);
    let generatedReply = '';
    try {
      await streamChat(apiMessages, token => {
        generatedReply += token;
        updateChat(key, list => list.map(m => m.id === assistantId ? { ...m, content: m.content + token } : m));
      }, controller.signal, { maxTokens: mode === 'group' ? 1000 : 700 });
      generatedReply = await normalizeRoleplayReply(generatedReply, selectedCast, roleplayLanguage, controller.signal);
      updateChat(key, list => list.map(m => m.id === assistantId ? { ...m, content: generatedReply, streaming: false, languageVersions: { [roleplayLanguage]: generatedReply } } : m));
      refreshStoryMemory(key, [...nextHistory, { id: assistantId, role: 'assistant', content: generatedReply, createdAt: Date.now() }], selectedCast);
      acknowledgeCastEvents(key);
      void maybeGenerateAutoScene(generatedReply, nextHistory, key, selectedCast);
    } catch (error) {
      updateChat(key, list => list.map(m => m.id === assistantId ? { ...m, content: m.content || `I couldn't get a reply: ${error.message}`, error: true, streaming: false } : m));
      setNotice(error.message);
    } finally {
      clearTimeout(timeout); abortRef.current = null; setBusy(false); inputRef.current?.focus();
    }
  }

  async function continueStory() {
    if (busy || !selectedCast.length || !activeMessages.length) return;
    const key = chatKey;
    const prior = chats[key] || [];
    const assistantId = uid();
    updateChat(key, [...prior, { id: assistantId, role: 'assistant', content: '', createdAt: Date.now(), streaming: true }]);
    setBusy(true); setNotice('');
    const memory = storyMemories[key];
    const memoryPrompt = buildMemoryPrompt(memory);
    const system = characterSystem(selectedCast, mode, playerName, playerDescription, roleplayLanguage) + memoryPrompt;
    const instruction = roleplayLanguage === 'id'
      ? 'Lanjutkan cerita otomatis dari momen terakhir. Narator yang memimpin: bila terasa alami, pindahkan waktu atau adegan ke momen/tempat berikutnya dengan transisi singkat. Biarkan karakter yang ada bereaksi dan berbicara secara alami. Jangan menulis dialog, pikiran, perasaan, atau tindakan tokoh pengguna. Jangan meminta pengguna mengulang konteks. Buat satu giliran singkat dan beri ruang bagi pengguna untuk merespons.'
      : 'Continue the story automatically from the exact last moment. Let the narrator lead: when natural, move time or transition to the next scene/place with a brief transition. Let the current characters react and speak naturally. Never write dialogue, thoughts, feelings, or actions for the user character. Do not ask the user to repeat context. Keep this turn concise and leave room for the user to respond.';
    const controller = new AbortController(); abortRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 120_000);
    let generatedReply = '';
    try {
      await streamChat([{ role: 'system', content: system }, ...prior.slice(-28).map(m => ({ role: m.role, content: m.content })), { role: 'user', content: instruction }], token => {
        generatedReply += token;
        updateChat(key, list => list.map(m => m.id === assistantId ? { ...m, content: m.content + token } : m));
      }, controller.signal, { maxTokens: mode === 'group' ? 1000 : 700 });
      generatedReply = await normalizeRoleplayReply(generatedReply, selectedCast, roleplayLanguage, controller.signal);
      updateChat(key, list => list.map(m => m.id === assistantId ? { ...m, content: generatedReply, streaming: false, languageVersions: { [roleplayLanguage]: generatedReply } } : m));
      refreshStoryMemory(key, [...prior, { id: assistantId, role: 'assistant', content: generatedReply, createdAt: Date.now() }], selectedCast);
      acknowledgeCastEvents(key);
      void maybeGenerateAutoScene(generatedReply, prior, key, selectedCast);
    } catch (error) {
      updateChat(key, list => list.map(m => m.id === assistantId ? { ...m, content: m.content || "I couldn't continue the story: " + error.message, error: true, streaming: false } : m));
      setNotice(error.message);
    } finally {
      clearTimeout(timeout); abortRef.current = null; setBusy(false);
    }
  }

  async function jumpToScene() {
    const location = jumpLocation.trim();
    const castIds = [...new Set(jumpCastIds)].filter(id => characters.some(c => c.id === id));
    const targetCast = castIds.map(id => characters.find(c => c.id === id)).filter(Boolean);
    if (!location) { setNotice('Enter a place to jump into.'); return; }
    if (!targetCast.length) { setNotice('Choose at least one character for the new scene.'); return; }
    if (busy) return;
    const targetMode = targetCast.length > 1 ? 'group' : 'single';
    const targetGroupIds = targetCast.map(c => c.id);
    const targetActiveId = targetCast[0].id;
    const targetKey = targetMode === 'group' ? 'group:' + [...targetGroupIds].sort().join(',') : targetActiveId;
    const oldKey = chatKey;
    const prior = chats[oldKey] || [];
    const assistantId = uid();
    const history = [...prior, { id: assistantId, role: 'assistant', content: '', createdAt: Date.now(), streaming: true }];
    setChats(prev => ({ ...prev, [targetKey]: history }));
    if (targetMode === 'group') { setGroupIds(targetGroupIds); setActiveStoryKey(targetKey); setMode('group'); }
    else { setActiveId(targetActiveId); setMode('single'); }
    const oldMemory = storyMemories[oldKey] || storyMemories[targetKey];
    if (oldMemory && oldKey !== targetKey) setStoryMemories(prev => ({ ...prev, [targetKey]: oldMemory }));
    setShowJumpPicker(false); setMobileSidebar(false); setBusy(true); setNotice('');
    const memoryPrompt = buildMemoryPrompt(oldMemory);
    const system = characterSystem(targetCast, targetMode, playerName, playerDescription, roleplayLanguage) + memoryPrompt;
    const instruction = roleplayLanguage === 'id'
      ? 'Pindahkan cerita ke lokasi baru: ' + location + '. Buat transisi narator yang singkat dan alami dari adegan sebelumnya ke tempat ini. Pertahankan kesinambungan, hubungan, kejadian, dan ingatan cerita. Hanya karakter berikut yang hadir dan boleh berdialog: ' + targetCast.map(c => c.name).join(', ') + '. Biarkan mereka memulai interaksi yang masuk akal di lokasi baru. Jangan menulis dialog, pikiran, atau tindakan tokoh pengguna. Jangan membuat ringkasan panjang.'
      : 'Move the story to this new location: ' + location + '. Use a brief, natural narrator-led transition from the previous scene to this place. Preserve continuity, relationships, events, and story memory. Only these selected characters are present and may speak: ' + targetCast.map(c => c.name).join(', ') + '. Let them begin a plausible interaction at the new location. Do not write dialogue, thoughts, or actions for the user character. Do not give a long recap.';
    const controller = new AbortController(); abortRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 120_000);
    let generatedReply = '';
    try {
      await streamChat([{ role: 'system', content: system }, ...prior.slice(-28).map(m => ({ role: m.role, content: m.content })), { role: 'user', content: instruction }], token => {
        generatedReply += token;
        setChats(prev => ({ ...prev, [targetKey]: (prev[targetKey] || []).map(m => m.id === assistantId ? { ...m, content: m.content + token } : m) }));
      }, controller.signal, { maxTokens: targetMode === 'group' ? 300 : 160 });
      generatedReply = await normalizeRoleplayReply(generatedReply, targetCast, roleplayLanguage, controller.signal);
      setChats(prev => ({ ...prev, [targetKey]: (prev[targetKey] || []).map(m => m.id === assistantId ? { ...m, content: generatedReply, streaming: false, languageVersions: { [roleplayLanguage]: generatedReply } } : m) }));
      refreshStoryMemory(targetKey, [...prior, { id: assistantId, role: 'assistant', content: generatedReply, createdAt: Date.now() }], targetCast);
      setJumpLocation('');
    } catch (error) {
      setChats(prev => ({ ...prev, [targetKey]: (prev[targetKey] || []).map(m => m.id === assistantId ? { ...m, content: m.content || "I couldn't move the scene: " + error.message, error: true, streaming: false } : m) }));
      setNotice(error.message);
    } finally {
      clearTimeout(timeout); abortRef.current = null; setBusy(false);
    }
  }

  async function generateImage(options = {}) {
    const imageCast = options.cast || selectedCast;
    const imageChatKey = options.chatKey || chatKey;
    const currentImageKind = options.kind || imageKind;
    const currentImagePrompt = options.direction ?? imagePrompt;
    const target = imageCast[0] || activeCharacter;
    if (!target || imageBusy) return;
    const recentMessages = (options.messages || activeMessages || []).slice(-12);
    const sceneContext = recentMessages.map(m => `${m.role === 'user' ? playerName : 'ROLEPLAY'}: ${m.content}`).join('\n').slice(-5200);
    const castDescription = imageCast.map(c =>
      `Name: ${c.name}\nRole: ${c.role}\nAppearance (keep exact): ${c.appearance || 'Use the established character portrait'}\nPersonality: ${c.personality || ''}`
    ).join('\n\n');
    const directorSystem = `You are Afterhours' visual continuity director. Turn the roleplay context into ONE excellent image-generation prompt for the selected image model. Return only the final prompt, no commentary or headings. Preserve the exact identity, age (all characters are adults), face, hair, skin tone, body type, clothing and distinguishing features of every listed character. Keep sensual moments suggestive and non-explicit: no nudity, visible genitals, or graphic sexual activity. Do not add extra people, change outfits without story evidence, contradict the setting, or invent events. For Krea 2 Turbo, prioritize high-end photorealistic live-action cinema: a believable frame from a professionally shot drama, natural human proportions and skin texture, lifelike eyes and expressions, realistic hair and fabric, subtle imperfections, physically accurate shadows, motivated practical lighting, controlled highlights, nuanced color grading, and a coherent camera perspective. Prefer a medium or wide environmental composition for story scenes so the location and character body language are visible; use natural 35mm or 50mm lens perspective and realistic depth of field. Avoid the glossy AI look, plastic skin, over-smoothed faces, exaggerated anatomy, artificial bokeh, fantasy illustration, anime, 3D render, painterly effects, oversharpening, and excessive cinematic haze. Describe a coherent composition, natural anatomy and hands, believable expressions, detailed environment, realistic textures and clear subject placement. Avoid text, captions, logos, watermarks, collage layouts and duplicate people. If the user supplied an image direction, treat it as the desired framing/mood while keeping story continuity. Make the prompt detailed but stay within the selected model's prompt limit.`;
    const userDirection = currentImagePrompt.trim() || 'Use the most visually compelling moment from the recent roleplay. Focus on emotional peak, body language, expressions, and cinematic atmosphere. Keep intimacy suggestive and non-explicit.';
    const directorInput = currentImageKind === 'scene'
      ? `IMAGE TYPE: cinematic story scene\nCAST (identity reference):\n${castDescription}\nRECENT ROLEPLAY (source of truth):\n${sceneContext || 'A dramatic moment about to unfold.'}\nUSER IMAGE DIRECTION: ${userDirection}\nCreate a single coherent scene that depicts the latest moment accurately.`
      : `IMAGE TYPE: character portrait\nSUBJECT (identity reference):\n${castDescription || `${target.name}: ${target.appearance || target.role}`}\nRECENT ROLEPLAY CONTEXT:\n${sceneContext}\nUSER IMAGE DIRECTION: ${userDirection}\nCreate a portrait of ${target.name}; do not turn it into a group scene.`;
    setImageBusy(true); setNotice('Visual director is preparing the scene…');
    try {
      // The chat model acts as a prompt director first; the image model then renders its prompt.
      const prompt = await streamChat([
        { role: 'system', content: directorSystem },
        { role: 'user', content: directorInput }
      ], () => {}, undefined);
      let url = '';
      if (imagePrefs.provider === 'sogni') {
        const worker = 'https://afterhours-image-api.buayaterbang1998.workers.dev';
        const [width, height] = (imagePrefs.size || '1024x1024').split('x').map(Number);
        setNotice('Submitting your image to Sogni…');
        const submitResponse = await fetch(`${worker}/sogni/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: prompt.trim(), model: imagePrefs.model || 'krea-2-turbo', width: width || 1024, height: height || 1024 })
        });
        const submitData = await submitResponse.json().catch(() => ({}));
        if (!submitResponse.ok) throw new Error(submitData.message || submitData.error || `Sogni could not accept the request (${submitResponse.status}).`);
        const workflowId = submitData.workflowId || submitData.workflow_id || submitData.id || submitData.data?.workflow?.id || submitData.data?.workflow?.workflowId || submitData.workflow?.id || submitData.workflow?.workflowId;
        if (!workflowId && (submitData.image || submitData.url || submitData.images?.length)) {
          const direct = submitData.image || submitData.url || submitData.images?.[0];
          url = typeof direct === 'string' ? direct : direct?.url;
        } else if (workflowId) {
          let workflow = submitData.data?.workflow || submitData.workflow || submitData;
          let imageUrl = '';
          for (let attempt = 0; attempt < 90; attempt += 1) {
            const steps = workflow?.steps || workflow?.data?.workflow?.steps || [];
            imageUrl = steps.flatMap(step => step.artifacts || []).map(item => item?.url || item?.downloadUrl).find(Boolean) || '';
            if (imageUrl || ['completed', 'succeeded', 'failed', 'cancelled'].includes(String(workflow?.status || '').toLowerCase())) break;
            setNotice(`Sogni image status: ${workflow?.status || 'processing'}…`);
            await new Promise(resolve => setTimeout(resolve, 2000));
            const statusResponse = await fetch(`${worker}/sogni/jobs/${encodeURIComponent(workflowId)}`);
            workflow = await statusResponse.json().catch(() => ({}));
            if (!statusResponse.ok) throw new Error(workflow.message || workflow.error || `Sogni status check failed (${statusResponse.status}).`);
            workflow = workflow.data?.workflow || workflow.workflow || workflow;
          }
          if (!imageUrl) throw new Error(workflow?.message || workflow?.error || 'Sogni finished without returning an image URL.');
          url = imageUrl;
        }
        if (!url) throw new Error('Sogni returned no image URL. Check the Worker route mapping.');
        if (!url.startsWith('data:image/')) {
          setNotice('Sogni finished. Retrieving your image…');
          const imageResponse = await fetch(`${worker}/sogni/image?url=${encodeURIComponent(url)}`);
          if (!imageResponse.ok) {
            const imageError = await imageResponse.json().catch(() => ({}));
            throw new Error(imageError.error || `Could not retrieve Sogni image (${imageResponse.status}).`);
          }
          const imageBlob = await imageResponse.blob();
          url = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Could not read the generated Sogni image.'));
            reader.readAsDataURL(imageBlob);
          });
        }
      } else if (imagePrefs.provider === 'venice') {
        const worker = 'https://afterhours-image-api.buayaterbang1998.workers.dev';
        const [width, height] = (imagePrefs.size || '1024x1024').split('x').map(Number);
        setNotice('Sending your image to Venice…');
        const response = await fetch(`${worker}/venice/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: prompt.trim(), model: imagePrefs.model || 'z-image-turbo', width: width || 1024, height: height || 1024 })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || `Venice image request failed (${response.status}).`);
        const imageValue = data.image || data.url || data.images?.[0] || data.data?.[0]?.url || data.data?.[0]?.b64_json;
        if (typeof imageValue === 'string' && imageValue.startsWith('data:image/')) url = imageValue;
        else if (typeof imageValue === 'string' && imageValue.startsWith('http')) {
          setNotice('Venice finished. Retrieving your image…');
          const imageResponse = await fetch(`${worker}/venice/image?url=${encodeURIComponent(imageValue)}`);
          if (!imageResponse.ok) {
            const imageError = await imageResponse.json().catch(() => ({}));
            throw new Error(imageError.error || `Could not retrieve Venice image (${imageResponse.status}).`);
          }
          const imageBlob = await imageResponse.blob();
          url = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Could not read the generated Venice image.'));
            reader.readAsDataURL(imageBlob);
          });
        } else if (typeof imageValue === 'string' && imageValue.length > 100) url = `data:image/png;base64,${imageValue}`;
        else throw new Error('Venice returned no recognizable image. Check the Worker response mapping.');
      } else if (imagePrefs.provider === 'nokeep') {
        if (!imagePrefs.key.trim()) throw new Error('Add your nokeep API key in image settings. The free test key only tests the connection; it does not generate real images.');
        setNotice('Visual director finished. Image model is rendering…');
        const response = await fetch('https://nokeep.ai/v1/images/generations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${imagePrefs.key.trim()}` },
          body: JSON.stringify({ model: imagePrefs.model || 'krea-2-turbo', prompt: prompt.trim(), size: imagePrefs.size || '1024x1024', response_format: 'b64_json', n: 1 })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error?.message || `nokeep image request failed (${response.status}).`);
        const imageData = data?.data?.[0]?.b64_json;
        const remoteUrl = data?.data?.[0]?.url;
        if (imageData) url = `data:image/webp;base64,${imageData}`;
        else if (remoteUrl) url = remoteUrl;
        else throw new Error('The image API returned no image.');
      } else if (imagePrefs.provider === 'aihorde') {
        setNotice('AI Horde accepted the request. Waiting for a volunteer GPU…');
        const submitResponse = await fetch('https://aihorde.net/api/v2/generate/async', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': '0000000000',
            'Client-Agent': 'Afterhours:1.0.0:github.com/buayaterbang1998-svg/afterhours-web'
          },
          body: JSON.stringify({
            prompt: prompt.trim(),
            models: [imagePrefs.model || 'Juggernaut XL'],
            params: (() => {
              const [requestedWidth, requestedHeight] = (imagePrefs.size || '1024x1024').split('x').map(Number);
              const scale = Math.min(1, 1024 / Math.max(requestedWidth || 1024, requestedHeight || 1024));
              const width = Math.max(512, Math.round(((requestedWidth || 1024) * scale) / 64) * 64);
              const height = Math.max(512, Math.round(((requestedHeight || 1024) * scale) / 64) * 64);
              return { width, height, steps: 25, n: 1, cfg_scale: 6, karras: true };
            })(),
            nsfw: true,
            censor_nsfw: false,
            trusted_workers: false
          })
        });
        const submitData = await submitResponse.json().catch(() => ({}));
        if (!submitResponse.ok || !submitData.id) {
          throw new Error(submitData.message || submitData.error || `AI Horde could not accept the request (${submitResponse.status}).`);
        }
        let finished = false;
        let pollCount = 0;
        while (!finished && pollCount < 120) {
          await new Promise(resolve => setTimeout(resolve, 3000));
          pollCount += 1;
          const checkResponse = await fetch(`https://aihorde.net/api/v2/generate/check/${encodeURIComponent(submitData.id)}`, {
            headers: { 'apikey': '0000000000', 'Client-Agent': 'Afterhours:1.0.0:github.com/buayaterbang1998-svg/afterhours-web' }
          });
          const checkData = await checkResponse.json().catch(() => ({}));
          if (!checkResponse.ok) throw new Error(checkData.message || `AI Horde status check failed (${checkResponse.status}).`);
          if (checkData.faulted) throw new Error('AI Horde could not find a compatible worker for this request. Try again later.');
          if (checkData.done) {
            const statusResponse = await fetch(`https://aihorde.net/api/v2/generate/status/${encodeURIComponent(submitData.id)}`, {
              headers: { 'apikey': '0000000000', 'Client-Agent': 'Afterhours:1.0.0:github.com/buayaterbang1998-svg/afterhours-web' }
            });
            const statusData = await statusResponse.json().catch(() => ({}));
            if (!statusResponse.ok) throw new Error(statusData.message || `AI Horde result retrieval failed (${statusResponse.status}).`);
            const generatedImage = statusData?.generations?.find(item => item?.img)?.img;
            if (!generatedImage) throw new Error('AI Horde finished but returned no image. The worker may have censored or rejected the result.');
            url = generatedImage;
            finished = true;
          } else {
            const waitSeconds = Math.max(0, Number(checkData.wait_time || 0));
            setNotice(`AI Horde queue: position ${checkData.queue_position ?? '…'} · estimated wait ${waitSeconds}s`);
          }
        }
        if (!finished) throw new Error('AI Horde is taking too long. The request may still be queued; please try again later.');
      } else if (imagePrefs.provider === 'kyrune') {
        const worker = 'https://afterhours-image-api.buayaterbang1998.workers.dev';
        const [width, height] = (imagePrefs.size || '1024x1024').split('x').map(Number);
        setNotice('Submitting your image to Kyrune…');
        const submitResponse = await fetch(`${worker}/kyrune/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: prompt.trim(),
            width: width || 1024,
            height: height || 1024,
            batch_size: 1
          })
        });
        const submitData = await submitResponse.json().catch(() => ({}));
        if (!submitResponse.ok || !submitData.id) {
          throw new Error(submitData.message || submitData.error || `Kyrune could not accept the request (${submitResponse.status}).`);
        }
        let job = submitData;
        let finished = false;
        for (let attempt = 0; attempt < 90; attempt += 1) {
          if (job.status === 'succeeded' || job.status === 'completed') {
            finished = true;
            break;
          }
          if (job.status === 'failed' || job.status === 'cancelled') {
            throw new Error(job.error || job.message || 'Kyrune image generation failed.');
          }
          setNotice(`Kyrune image status: ${job.status || 'queued'}…`);
          await new Promise(resolve => setTimeout(resolve, 2000));
          const statusResponse = await fetch(`${worker}/kyrune/jobs/${encodeURIComponent(submitData.id)}`);
          job = await statusResponse.json().catch(() => ({}));
          if (!statusResponse.ok) {
            throw new Error(job.message || job.error || `Kyrune status check failed (${statusResponse.status}).`);
          }
        }
        if (!finished && job.status !== 'succeeded' && job.status !== 'completed') {
          throw new Error('Kyrune is still processing this image. Please try again later.');
        }
        const findImageUrl = (value, depth = 0) => {
          if (value === null || value === undefined || depth > 12) return null;
          if (typeof value === 'string') {
            const candidate = value.trim();
            if (candidate.startsWith('https://') || candidate.startsWith('data:image/')) return candidate;
            if (/^\/?gen\/v1\/images\/file\//i.test(candidate)) return `https://kyrune.red/${candidate.replace(/^\/+/, '')}`;
            return null;
          }
          if (Array.isArray(value)) {
            for (const item of value) {
              const found = findImageUrl(item, depth + 1);
              if (found) return found;
            }
            return null;
          }
          if (typeof value === 'object') {
            const preferred = ['url', 'image_url', 'imageUrl', 'src', 'uri', 'output_url', 'file_url', 'download_url', 'path', 'file', 'image', 'images', 'result', 'output', 'data'];
            for (const key of preferred) {
              if (value[key] !== undefined) {
                const found = findImageUrl(value[key], depth + 1);
                if (found) return found;
              }
            }
            for (const [key, item] of Object.entries(value)) {
              if (!preferred.includes(key)) {
                const found = findImageUrl(item, depth + 1);
                if (found) return found;
              }
            }
          }
          return null;
        };
        const imageList = Array.isArray(job?.images) ? job.images : [];
        const firstImage = imageList[0];
        const rawBase64 = typeof firstImage?.b64_json === 'string' ? firstImage.b64_json.trim() : '';
        const imageUrl = findImageUrl(job?.images) || findImageUrl(job);
        if (!imageUrl && rawBase64) {
          const outputFormat = String(firstImage?.output_format || firstImage?.format || job?.output_format || 'png').toLowerCase();
          const mimeSubtype = outputFormat === 'jpg' ? 'jpeg' : outputFormat;
          const mimeType = ['png', 'jpeg', 'webp', 'gif'].includes(mimeSubtype) ? mimeSubtype : 'png';
          const base64Payload = rawBase64.replace(/^data:image\/[^;]+;base64,/i, '').replace(/\s/g, '');
          url = `data:image/${mimeType};base64,${base64Payload}`;
        } else if (!imageUrl) {
          const responseKeys = Object.keys(job || {}).join(', ') || 'none';
          const imageDetails = firstImage && typeof firstImage === 'object'
            ? `first image fields: ${Object.keys(firstImage).join(', ') || 'none'}`
            : `images count: ${imageList.length}; first image type: ${typeof firstImage}`;
          throw new Error(`Kyrune finished but its images field contained no supported URL. Response fields: ${responseKeys}; ${imageDetails}. Please share this message so I can fix the mapping.`);
        } else if (imageUrl.startsWith('data:image/')) {
          url = imageUrl;
        } else {
          setNotice('Kyrune finished. Retrieving your image…');
          const imageResponse = await fetch(`${worker}/kyrune/image?url=${encodeURIComponent(imageUrl)}`);
        if (!imageResponse.ok) {
          const imageError = await imageResponse.json().catch(() => ({}));
          throw new Error(imageError.error || `Could not retrieve Kyrune image (${imageResponse.status}).`);
        }
          const imageBlob = await imageResponse.blob();
          url = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Could not read the generated Kyrune image.'));
            reader.readAsDataURL(imageBlob);
          });
        }
      } else if (imagePrefs.provider === 'cloudflare') {
        setNotice('Visual director finished. FLUX.1 Schnell is rendering…');
        const response = await fetch('https://afterhours-image-api.buayaterbang1998.workers.dev', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: prompt.trim() })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || `Cloudflare image request failed (${response.status}).`);
        if (!data.image || !String(data.image).startsWith('data:image/')) {
          throw new Error('Cloudflare did not return a valid image. Check the Worker configuration.');
        }
        url = data.image;
      } else {
        const now = Date.now();
        const last = Number(localStorage.getItem(IMAGE_LAST_KEY) || 0);
        const remaining = IMAGE_COOLDOWN_MS - (now - last);
        if (remaining > 0) throw new Error(`Free image endpoint cooldown: try again in ${Math.ceil(remaining / 1000)} seconds.`);
        const [width, height] = (imagePrefs.size || '768x768').split('x').map(Number);
        const params = new URLSearchParams({ width: String(width || 768), height: String(height || 768), nologo: 'true', seed: String(Math.floor(Math.random() * 1_000_000)) });
        url = `${IMAGE_BASE}${encodeURIComponent(prompt.trim())}?${params.toString()}`;
        localStorage.setItem(IMAGE_LAST_KEY, String(now));
        setNotice('Visual director finished. Free image service is rendering…');
        await new Promise((resolve, reject) => {
          const probe = new Image();
          probe.onload = resolve;
          probe.onerror = () => reject(new Error('The free image service did not return a usable picture. It may be throttled or unavailable.'));
          probe.src = url;
        });
      }
      if (url.startsWith('data:image/')) {
        url = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const scale = Math.min(1, 900 / Math.max(img.width, img.height));
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/webp', 0.82));
          };
          img.onerror = () => reject(new Error('Could not process the generated image.'));
          img.src = url;
        });
      }
      if (currentImageKind === 'scene') setSceneImages(prev => ({ ...prev, [imageChatKey]: [url, ...(prev[imageChatKey] || [])].slice(0, 4) }));
      else setCharacters(prev => prev.map(c => c.id === target.id ? { ...c, image: url } : c));
      setNotice('Image created using the roleplay context and visual director. Saved in this browser.');
    } catch (error) {
      setNotice(error.message || `Image generation failed: ${error}`);
    } finally { setImageBusy(false); }
  }

  function clearCurrentChat() {
    if (!window.confirm('Clear this conversation? This cannot be undone.')) return;
    setChats(prev => ({ ...prev, [chatKey]: [] }));
  }
  function exportMemory() {
    const data = {
      app: 'Afterhours',
      backupVersion: 1,
      exportedAt: new Date().toISOString(),
      characters, chats, storyMemories, activeId, groupIds, activeStoryKey, mode,
      playerName, playerDescription, roleplayLanguage, sceneImages,
      imagePrefs: { provider: imagePrefs.provider, model: imagePrefs.model, size: imagePrefs.size }
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `afterhours-backup-${new Date().toISOString().slice(0,10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Backup downloaded. Keep a copy somewhere safe, outside this browser.');
  }
  function readBackupFile(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) { setNotice('Please choose an Afterhours JSON backup file.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || ''));
        if (!data || !Array.isArray(data.characters) || !data.chats || typeof data.chats !== 'object' || Array.isArray(data.chats)) throw new Error('This file does not look like a valid Afterhours backup.');
        if (!data.characters.every(c => c && typeof c.id === 'string' && typeof c.name === 'string')) throw new Error('The backup contains invalid character records.');
        const preview = {
          data,
          fileName: file.name,
          characterCount: data.characters.length,
          chatCount: Object.keys(data.chats).length,
          messageCount: Object.values(data.chats).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0),
          memoryCount: data.storyMemories && typeof data.storyMemories === 'object' ? Object.keys(data.storyMemories).length : 0,
          imageCount: data.sceneImages && typeof data.sceneImages === 'object' ? Object.values(data.sceneImages).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0) : 0,
          exportedAt: data.exportedAt || ''
        };
        setRestorePreview(preview);
      } catch (error) { setNotice(error.message || 'Could not read this backup file.'); }
    };
    reader.onerror = () => setNotice('Could not read the selected file.');
    reader.readAsText(file);
  }
  function restoreBackup() {
    if (!restorePreview?.data) return;
    const data = restorePreview.data;
    try {
      const snapshot = localStorage.getItem(STORE_KEY);
      if (snapshot) localStorage.setItem('afterhours-pre-restore-backup', snapshot);
      setCharacters(data.characters);
      setChats(data.chats);
      setStoryMemories(data.storyMemories && typeof data.storyMemories === 'object' ? data.storyMemories : {});
      setActiveId(data.activeId && data.characters.some(c => c.id === data.activeId) ? data.activeId : data.characters[0]?.id || 'maya');
      setGroupIds(Array.isArray(data.groupIds) ? data.groupIds.filter(id => data.characters.some(c => c.id === id)) : []);
      setActiveStoryKey(typeof data.activeStoryKey === 'string' ? data.activeStoryKey : '');
      setMode(data.mode === 'group' ? 'group' : 'single');
      setPlayerName(typeof data.playerName === 'string' ? data.playerName : 'You');
      setPlayerDescription(typeof data.playerDescription === 'string' ? data.playerDescription : '');
      setRoleplayLanguage(data.roleplayLanguage === 'id' ? 'id' : 'en');
      setSceneImages(data.sceneImages && typeof data.sceneImages === 'object' ? data.sceneImages : {});
      if (data.imagePrefs && typeof data.imagePrefs === 'object') setImagePrefs(current => ({ ...current, provider: data.imagePrefs.provider || current.provider, model: data.imagePrefs.model || current.model, size: data.imagePrefs.size || current.size }));
      setRestorePreview(null);
      setShowBackupManager(false);
      setNotice('Backup restored. Your previous browser data was saved as a safety snapshot before the restore.');
    } catch (error) { setNotice('Restore could not be completed: ' + (error.message || error)); }
  }
  function toggleGroup(id) {
    setGroupIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }
  function startGroup() {
    if (groupIds.length < 2) { setNotice('Choose at least two characters for a group scene.'); return; }
    const key = activeStoryKey || legacyGroupKey; setActiveStoryKey(key); setMode('group');
    updateStoryCast();
  }

  function renderMemoryContent() {
    const memory = currentMemory();
    if (memoryEditing) return <><textarea className="memory-edit-area" value={memoryEditDraft} onChange={e => setMemoryEditDraft(e.target.value)} rows={8}/><div className="memory-edit-actions"><button className="soft-btn" onClick={() => setMemoryEditing(false)}>Cancel</button><button className="primary-btn" onClick={saveMemoryEdit}>Save notes</button></div></>;
    if (memoryTab === 'people') return <><p>{memory.people || 'Important people, relationships, roles, and established details will appear here.'}</p><button className="soft-btn" onClick={editMemoryTab}><Pencil size={13}/> Edit people notes</button></>;
    if (memoryTab === 'facts') return <><div className="memory-fact-list">{(memory.facts || []).map((fact, i) => <div className="memory-fact" key={i}><span>{fact}</span><button title={(memory.pinnedFacts || []).includes(fact) ? 'Unpin fact' : 'Pin fact'} onClick={() => togglePinnedFact(fact)}>{(memory.pinnedFacts || []).includes(fact) ? '★ Pinned' : '☆ Pin'}</button><button title="Forget this fact" onClick={() => forgetFact(fact)}>Forget</button></div>)}</div>{!(memory.facts || []).length && <p>Important facts will be collected as the story develops.</p>}<div className="memory-add-fact"><input value={memoryFactDraft} onChange={e => setMemoryFactDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addMemoryFact(); }} placeholder="Add an important fact…"/><button onClick={addMemoryFact} disabled={!memoryFactDraft.trim()}>Add</button></div>{(memory.pinnedFacts || []).length > 0 && <p className="memory-pinned-note">Pinned: {(memory.pinnedFacts || []).length} facts are protected from automatic memory updates.</p>}</>;
    if (memoryTab === 'chapters') return <><ol>{(memory.chapters || []).map((chapter, i) => <li key={i}>{chapter}</li>)}</ol>{!(memory.chapters || []).length && <p>Chapter summaries will appear here as the conversation grows.</p>}<button className="soft-btn" onClick={editMemoryTab}><Pencil size={13}/> Edit chapter summaries</button></>;
    if (memoryTab === 'characters') return <>{Object.entries(memory.characterKnowledge || {}).map(([name, notes]) => <div className="memory-knowledge" key={name}><strong>{name}</strong><p>{Array.isArray(notes) ? notes.join(' · ') : String(notes || '')}</p></div>)}{!Object.keys(memory.characterKnowledge || {}).length && <p>Each character’s personal knowledge will be tracked here. Private information is not automatically shared with the cast.</p>}</>;
    if (memoryTab === 'cast') return <><div className="memory-fact-list">{(memory.cast || []).map(person => <div className="memory-knowledge" key={person.id}><strong>{person.name}</strong><p>{person.status === 'present' ? 'Present in the current scene' : 'Offstage — retained in story continuity'}</p></div>)}</div><h3>Entrances and exits</h3>{(memory.events || []).length ? <ol>{memory.events.slice().reverse().map(event => <li key={event.id}>{event.name} {event.type === 'joined' ? 'joined the story' : event.type === 'returned' ? 'returned to the scene' : 'left the scene'}.</li>)}</ol> : <p>No cast changes have been recorded yet.</p>}</>;
    return <><p>{memory.lastReply || 'The latest important moment will be saved here.'}</p><button className="soft-btn" onClick={editMemoryTab}><Pencil size={13}/> Edit last moment</button></>;
  }
  const headerTitle = mode === 'group' ? selectedCast.map(c => c.name).join(' · ') : activeCharacter?.name || 'Choose a character';
  const headerSub = mode === 'group' ? `${selectedCast.length} characters in this scene` : activeCharacter?.role;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileSidebar ? 'sidebar-open' : ''}`}>
      <div className="brand-row"><div className="brand-mark"><Sparkles size={18}/></div><div><div className="brand-name">afterhours</div><div className="brand-caption">YOUR ROLEPLAY WORLD</div></div><button className="icon-btn mobile-close" onClick={() => setMobileSidebar(false)}><X size={18}/></button></div>
      <button className="new-story" onClick={beginCreate}><Plus size={17}/> Create character</button>
      <div className="side-section"><div className="section-heading">YOUR CHARACTERS <span>{characters.length}</span></div>
        <div className="search-wrap"><Search size={15}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Find a character" /></div>
        <div className="character-list">
          {filteredCharacters.map(c => <button key={c.id} className={`character-row ${mode === 'single' && activeId === c.id ? 'selected' : ''}`} onClick={() => selectCharacter(c.id)}>
            <div className="avatar">{c.image ? <img src={c.image} alt=""/> : <span>{c.name.split(' ').map(x => x[0]).slice(0,2).join('')}</span>}<i/></div>
            <div className="character-meta"><strong>{c.name}</strong><small>{c.role}</small></div><span className="row-chevron">›</span>
          </button>)}
          {!filteredCharacters.length && <div className="empty-small">No characters found.</div>}
        </div>
      </div>
      <div className="side-section scene-section"><div className="section-heading">PLAY MODES</div>
        <button className={`nav-row ${mode === 'group' ? 'nav-selected' : ''}`} onClick={() => setShowGroupPicker(true)}><Users size={17}/><span>Group roleplay</span><span className="nav-count">{groupIds.length}</span></button>
        <button className="nav-row" onClick={() => { setShowBackupManager(true); setRestorePreview(null); }}><Download size={17}/><span>Backup &amp; Restore</span></button>
      </div>
      <div className="sidebar-bottom"><div className="profile-mini"><div className="profile-orb">Y</div><div><strong>Your world</strong><small>Saved on this device</small></div><button className="icon-btn" title="Backup & Restore" onClick={() => { setShowBackupManager(true); setRestorePreview(null); }}><Settings2 size={17}/></button></div><div className="local-note">Private local history · No account required</div></div>
    </aside>
    {mobileSidebar && <button className="scrim" aria-label="Close menu" onClick={() => setMobileSidebar(false)}/>}

    <main className="main-panel">
      <header className="topbar"><div className="top-left"><button className="icon-btn menu-btn" onClick={() => setMobileSidebar(true)}><Menu size={19}/></button><div className="breadcrumb">Stories <span>/</span> <b>{mode === 'group' ? 'Group scene' : 'Character chat'}</b></div></div><div className="top-actions"><span className="status-pill"><i/> AI CONNECTED</span><label className="soft-btn" style={{display:'flex',alignItems:'center',gap:6,padding:'7px 9px',fontSize:12}}>Roleplay language<select aria-label="Roleplay language" value={roleplayLanguage} onChange={e => changeRoleplayLanguage(e.target.value)} disabled={translationBusy} style={{background:'transparent',color:'inherit',border:0,font:'inherit',maxWidth:105}}><option value="en">English</option><option value="id">Bahasa Indonesia</option></select>{translationBusy && <small style={{fontSize:10,opacity:.8}}> Translating…</small>}</label><button className="soft-btn memory-open-btn" title="Story memory" onClick={() => setShowStoryMemory(true)}><BookOpen size={15}/> Memory</button><button className="icon-btn" title="Backup & Restore" onClick={() => { setShowBackupManager(true); setRestorePreview(null); }}><Download size={17}/></button></div></header>
      <section className="chat-area">
        <div className="chat-heading"><div className="heading-person">{mode === 'group' ? <div className="group-avatars">{selectedCast.slice(0,3).map(c => <div key={c.id} className="tiny-avatar">{c.image ? <img src={c.image} alt=""/> : c.name[0]}</div>)}</div> : <div className="large-avatar">{activeCharacter?.image ? <img src={activeCharacter.image} alt=""/> : activeCharacter?.name?.split(' ').map(x => x[0]).slice(0,2).join('')}</div>}<div><h1>{headerTitle}</h1><p>{headerSub}</p></div></div><div className="heading-actions">{mode === 'single' && activeCharacter && <button className="soft-btn" onClick={() => beginEdit(activeCharacter)}><Pencil size={15}/> Edit</button>}<button className="soft-btn" onClick={() => { setImageKind('portrait'); setImagePrompt(''); setShowImagePrompt(true); }}><ImageIcon size={15}/> Portrait</button><button className="icon-btn" title="Clear conversation" onClick={clearCurrentChat}><Trash2 size={16}/></button></div></div>
        {mode === 'group' && <div className="group-banner"><Users size={16}/> <span>In this scene: {selectedCast.map(c => c.name).join(', ')}</span><button onClick={() => setShowGroupPicker(true)}>Add / manage people</button></div>}
        <div className="player-bar"><span>YOU PLAY AS</span><strong>{playerName || 'You'}</strong><button onClick={() => setShowPlayerEditor(v => !v)}>{showPlayerEditor ? 'Close' : 'Change'}</button></div>
        {showPlayerEditor && <div className="player-editor"><label>Play as someone from your library<select defaultValue="" onChange={e => { const c = characters.find(item => item.id === e.target.value); if (c) { setPlayerName(c.name); setPlayerDescription([c.role, c.personality, c.background, c.appearance].filter(Boolean).join(". ")); } }}><option value="">Choose a character…</option>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Your character name<input value={playerName} onChange={e => setPlayerName(e.target.value)} placeholder="What should the characters call you?"/></label><label className="player-details">Your character details (optional)<textarea rows={2} value={playerDescription} onChange={e => setPlayerDescription(e.target.value)} placeholder="Your appearance, personality, role, background…"/></label><p>This is your role in the story. The AI will not write your dialogue or decide your actions.</p></div>}
        {imageKind === 'scene' && (sceneImages[chatKey] || []).length > 0 && <div className="scene-gallery">{(sceneImages[chatKey] || []).map((src, i) => <img key={`${src}-${i}`} src={src} alt={`Generated scene ${i + 1}`} onClick={() => window.open(src, '_blank')}/>)}</div>}
        <div className="messages-wrap">
          {activeMessages.length === 0 ? <div className="welcome-state"><div className="welcome-glow"><MessageCircle size={25}/></div><div className="eyebrow">A NEW STORY BEGINS</div><h2>{mode === 'group' ? 'Bring everyone into the scene.' : `Meet ${activeCharacter?.name || 'your next character'}.`}</h2><p>{mode === 'group' ? 'Set the scene, introduce a twist, or let the characters meet each other.' : (activeCharacter?.greeting || activeCharacter?.tagline || 'Start a conversation and see where the story takes you.')}</p><div className="prompt-suggestions"><button onClick={() => setMessage('Start with a natural first meeting. Set the scene and let me respond.')}>✦ Start a first meeting</button><button onClick={() => setMessage('Surprise me with an unexpected turn in the story.')}>↗ Surprise me</button><button onClick={() => setMessage('Let’s have a relaxed conversation and get to know each other.')}>♡ Get to know each other</button></div></div> : <div className="message-list">{activeMessages.map((m, i) => <div key={m.id || i} className={`message ${m.role === 'user' ? 'user-message' : 'assistant-message'}`}>

            <div className="message-content"><div className="message-label">{m.role === 'user' ? 'YOU' : 'ROLEPLAY'}{m.edited && <span className="edited-tag"> EDITED</span>}{m.error && <span className="error-tag"> ERROR</span>}</div>
              {editingMessageId === m.id ? <div className="message-edit"><textarea value={messageDraft} onChange={e => setMessageDraft(e.target.value)} rows={5}/><div className="message-tools"><button className="soft-btn" onClick={() => { setEditingMessageId(null); setMessageDraft(''); }}>Cancel</button><button className="primary-btn" onClick={() => saveMessageEdit(m)}>Save edit</button><button className="primary-btn" onClick={() => { saveMessageEdit(m); setTimeout(() => regenerateMessage({ ...m, content: messageDraft.trim() }), 0); }}>Save & regenerate</button></div></div> : <><div className="message-text">{m.role === 'assistant' ? renderRoleplayBlocks(m.content) : m.content}{m.streaming && <span className="typing-cursor"/>}</div>{!m.streaming && <div className="message-tools">{m.role === 'assistant' && <><button onClick={() => beginMessageEdit(m)}><Pencil size={12}/> Edit</button><button onClick={() => regenerateMessage(m)} disabled={busy}><WandSparkles size={12}/> Regenerate</button></>}<button type="button" className="delete-message-btn" title="Delete this message" aria-label="Delete this message" onClick={() => deleteMessage(m, i)}><Trash2 size={12}/> Delete</button></div>}</>}
            </div>
          </div>)}<div ref={bottomRef}/></div>}
        </div>
        {notice && <div className="notice"><AlertCircle size={15}/><span>{notice}</span><button onClick={() => setNotice('')}><X size={14}/></button></div>}
        {undoEntry && <div className="message-undo-bar"><span>Message deleted.</span><button type="button" onClick={undoDeleteMessage}>↶ Undo</button><button type="button" className="undo-dismiss" aria-label="Dismiss undo" onClick={() => setUndoEntry(null)}><X size={13}/></button></div>}
        <div className="composer-area"><form className="composer" onSubmit={sendMessage}><div className="composer-mode"><button type="button" className={composerMode === 'say' ? 'composer-mode-active' : ''} onClick={() => setComposerMode('say')}>Say</button><button type="button" className={composerMode === 'do' ? 'composer-mode-active' : ''} onClick={() => setComposerMode('do')}>Do</button><span>{composerMode === 'say' ? 'Write dialogue or speak to the scene' : 'Describe your character’s action'}</span></div>        {showImagePrompt && <div className="image-panel composer-image-panel"><div className="image-panel-title"><WandSparkles size={17}/> Generate an image <button type="button" className="image-panel-close" onClick={() => setShowImagePrompt(false)}>Close</button></div><div className="image-kind-switch"><button className={imageKind === 'portrait' ? 'kind-active' : ''} onClick={() => setImageKind('portrait')}>Character portrait</button><button className={imageKind === 'scene' ? 'kind-active' : ''} onClick={() => setImageKind('scene')}>Current scene</button></div><input value={imagePrompt} onChange={e => setImagePrompt(e.target.value)} placeholder={imageKind === 'scene' ? 'Describe the moment, camera angle, mood, lighting…' : `Describe ${selectedCast[0]?.name || 'your character'} or use their appearance…`}/><div className="image-settings"><label>Image engine<select value={imagePrefs.provider} onChange={e => setImagePrefs(v => ({ ...v, provider: e.target.value, model: e.target.value === 'aihorde' ? 'Juggernaut XL' : v.model }))}><option value="cloudflare">Cloudflare FLUX.1 Schnell · free daily allowance</option><option value="sogni">Sogni · multi-model GPU network (account credits)</option><option value="venice">Venice · multi-model image API (paid usage)</option><option value="kyrune">Kyrune · FLUX-family / adult content (credits)</option><option value="aihorde">AI Horde · free community GPU (long queue)</option><option value="free">Free image service (best effort)</option><option value="nokeep">nokeep API (prepaid)</option></select></label><label>Style / model<select value={imagePrefs.model} onChange={e => setImagePrefs(v => ({ ...v, model: e.target.value }))}>{imagePrefs.provider === 'sogni' ? <><option value="krea-2-turbo">Krea 2 Turbo · photoreal</option><option value="chroma-v46-flash">Chroma v4.6 Flash</option><option value="z-turbo">Z-Turbo</option><option value="flux-3-klein">FLUX 3 Klein</option></> : imagePrefs.provider === 'venice' ? <><option value="z-image-turbo">Z-Image Turbo</option><option value="flux-dev">FLUX Dev</option><option value="hidream">HiDream</option></> : imagePrefs.provider === 'aihorde' ? <><option value="Juggernaut XL">Juggernaut XL · photorealistic</option><option value="AlbedoBase XL 3.1">AlbedoBase XL 3.1 · realistic</option><option value="WAI-NSFW-illustrious-SDXL">WAI Illustrious SDXL · illustration</option></> : <><option value="z-image-turbo">Z-Image Turbo · photoreal</option><option value="chroma">Chroma · detailed prompts</option><option value="wai-illustrious">WAI Illustrious · anime</option><option value="krea-2-turbo">Krea 2 Turbo · character consistency</option></>}</select></label><label>Aspect ratio<select value={imagePrefs.size} onChange={e => setImagePrefs(v => ({ ...v, size: e.target.value }))}><option value="1024x1024">Square</option><option value="1024x1536">Portrait</option><option value="1536x1024">Landscape</option><option value="1280x720">Wide scene</option></select></label>{imagePrefs.provider === 'nokeep' && <label className="image-key-field">nokeep API key<input type="password" autoComplete="off" value={imagePrefs.key} onChange={e => setImagePrefs(v => ({ ...v, key: e.target.value }))} placeholder="Paste your prepaid API key"/></label>}</div><label className="auto-scene-toggle"><input type="checkbox" checked={autoSceneImages} onChange={e => setAutoSceneImages(e.target.checked)}/> Automatically generate images for detected romantic / high-tension scenes</label><p className="auto-scene-note">Uses your selected image engine and may consume credits or daily limits. Generated images are suggestive and non-explicit.</p><button className="primary-btn" disabled={imageBusy || !selectedCast.length} onClick={generateImage}>{imageBusy ? 'Creating image…' : <><Sparkles size={15}/> Generate {imageKind === 'scene' ? 'scene image' : 'portrait'}</>}</button><a className="nokeep-link" href="https://nokeep.ai/image" target="_blank" rel="noreferrer">Open nokeep’s own image studio ↗</a><p>{imagePrefs.provider === 'sogni' ? 'Uses your Sogni API key stored as SOGNI_API_KEY in the Cloudflare Worker. Free Spark and model eligibility vary; check the current balance before generating.' : imagePrefs.provider === 'venice' ? 'Uses your Venice API key stored as VENICE_API_KEY in the Cloudflare Worker. Usage is billed by model; safe mode and model availability are controlled by Venice.' : imagePrefs.provider === 'nokeep' ? 'Uses your nokeep API key. Image API is prepaid (from $5); model pricing varies. Key is stored only in this browser.' : imagePrefs.provider === 'aihorde' ? 'Free community GPU network. Requests now target the selected SDXL model (Juggernaut XL by default). Anonymous requests have the lowest priority; availability and queue times depend on volunteer workers. Adult-model workers are not guaranteed to be online.' : imagePrefs.provider === 'cloudflare' ? 'Cloudflare free daily allowance. Its image safety filter may reject some prompts.' : imagePrefs.provider === 'kyrune' ? 'Uses your private Kyrune account credits. Model selection is handled by Kyrune defaults; generation depends on available credits and account permissions.' : 'Free image service is best-effort and may be rate-limited or unavailable.'}</p></div>}<textarea ref={inputRef} value={message} onChange={e => setMessage(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(e); } }} placeholder={composerMode === 'do' ? 'Describe what your character does…' : (mode === 'group' ? 'Say something to the group…' : `Say something to ${activeCharacter?.name || 'your character'}…`)} rows={2}/>{replySuggestions.length > 0 && <div className="reply-suggestions"><div className="reply-suggestions-heading">Choose a reply · tap to use it</div>{replySuggestions.map((option, index) => <button type="button" className="reply-suggestion" key={index} onClick={() => { setMessage(option.text); setReplySuggestions([]); inputRef.current?.focus(); }}><span>{option.tone}</span><strong>{option.text}</strong></button>)}<button type="button" className="reply-suggestions-close" onClick={() => setReplySuggestions([])}>Dismiss suggestions</button></div>}<div className="composer-footer"><div className="composer-hint"> <span>↵</span> send <span className="hint-divider">·</span> shift + ↵ new line</div><div className="composer-buttons"><button type="button" className="soft-btn" onClick={() => { setImageKind('scene'); setShowImagePrompt(v => !v); }}><WandSparkles size={14}/> Images</button><button type="button" className="soft-btn" onClick={generateReplySuggestions} disabled={busy || replyBusy || !(chats[chatKey] || []).length}><Sparkles size={14}/>{replyBusy ? 'Thinking…' : 'AI suggest replies'}</button>{busy && <button type="button" className="soft-btn stop-btn" onClick={() => abortRef.current?.abort()}>Stop</button>}<button type="submit" className="send-btn" disabled={!message.trim() || busy}><Send size={16}/><span>{busy ? 'Thinking' : 'Send'}</span></button></div></div></form><div className="footer-disclaimer">AI-generated roleplay · Character memory and chats are stored locally in this browser</div></div>
        <div className="story-controls"><button type="button" className="continue-story-btn" onClick={continueStory} disabled={busy || !activeMessages.length}>{busy ? 'Working…' : '↻ Continue story'}</button><button type="button" className="jump-scene-btn" onClick={() => { setJumpCastIds(selectedCast.map(c => c.id)); setJumpLocation(''); setShowJumpPicker(true); }} disabled={busy}>Jump into: <strong>Choose a place…</strong> →</button></div>
      </section>
    </main>

    {showBackupManager && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) { setShowBackupManager(false); setRestorePreview(null); } }}>
      <div className="modal backup-modal">
        <div className="modal-header"><div><div className="eyebrow">YOUR DATA · STORED LOCALLY</div><h2>Backup &amp; Restore</h2><p>Save your Afterhours world to a JSON file, or restore it on this device.</p></div><button className="icon-btn" onClick={() => { setShowBackupManager(false); setRestorePreview(null); }}><X size={18}/></button></div>
        {!restorePreview ? <>
          <div className="backup-section"><div className="backup-icon"><Download size={20}/></div><div><strong>Download a full backup</strong><p>Includes characters, conversations, group stories, story memories, scene images, and basic preferences.</p><button className="primary-btn" onClick={exportMemory}><Download size={15}/> Download JSON backup</button></div></div>
          <div className="backup-section"><div className="backup-icon"><Upload size={20}/></div><div><strong>Restore from a JSON file</strong><p>Choose an Afterhours backup from your phone. The file is checked before anything changes.</p><input ref={backupInputRef} type="file" accept=".json,application/json" onChange={e => { readBackupFile(e.target.files?.[0]); e.target.value = ''; }} style={{display:'none'}}/><button className="soft-btn" onClick={() => backupInputRef.current?.click()}><Upload size={15}/> Choose backup file</button></div></div>
          <p className="backup-safety-note">Before restoring, Afterhours automatically saves your current browser data as a temporary safety snapshot. Restore replaces the current Afterhours data on this device. It does not upload your backup anywhere. Image API keys are never included in backup files.</p>
        </> : <>
          <div className="backup-preview"><div className="eyebrow">BACKUP FOUND</div><strong>{restorePreview.fileName}</strong>{restorePreview.exportedAt && <small>Created: {new Date(restorePreview.exportedAt).toLocaleString()}</small>}<div className="backup-stats"><span><b>{restorePreview.characterCount}</b> characters</span><span><b>{restorePreview.chatCount}</b> conversations</span><span><b>{restorePreview.messageCount}</b> messages</span><span><b>{restorePreview.memoryCount}</b> story memories</span><span><b>{restorePreview.imageCount}</b> scene images</span></div></div>
          <p className="backup-warning">Restoring will replace the current characters, chats, memories, and scene images on this device. A safety snapshot of the current data will be saved first.</p>
          <div className="modal-actions"><button className="soft-btn" onClick={() => setRestorePreview(null)}>Choose another file</button><button className="primary-btn" onClick={restoreBackup}>Restore this backup</button></div>
        </>}
      </div>
    </div>}
    {showStoryMemory && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setShowStoryMemory(false); }}>
      <div className="modal story-memory-modal">
        <div className="modal-header"><div><div className="eyebrow">CONTINUITY NOTES</div><h2>What this story remembers</h2><p>{(currentMemory().chapters || []).length} chapters · {(currentMemory().facts || []).length} facts · saved on this device</p></div><button className="icon-btn" onClick={() => setShowStoryMemory(false)}><X size={18}/></button></div>
        <div className="memory-tabs">
          <button className={memoryTab === 'people' ? 'active' : ''} onClick={() => { setMemoryTab('people'); setMemoryEditing(false); }}>People</button>
          <button className={memoryTab === 'facts' ? 'active' : ''} onClick={() => { setMemoryTab('facts'); setMemoryEditing(false); }}>Facts</button>
          <button className={memoryTab === 'chapters' ? 'active' : ''} onClick={() => { setMemoryTab('chapters'); setMemoryEditing(false); }}>Chapters</button>
          <button className={memoryTab === 'characters' ? 'active' : ''} onClick={() => { setMemoryTab('characters'); setMemoryEditing(false); }}>Who knows what</button>
          <button className={memoryTab === 'cast' ? 'active' : ''} onClick={() => { setMemoryTab('cast'); setMemoryEditing(false); }}>Cast</button>
          <button className={memoryTab === 'last' ? 'active' : ''} onClick={() => { setMemoryTab('last'); setMemoryEditing(false); }}>Last moment</button>
        </div>
        <div className="memory-content">{renderMemoryContent()}</div>
        <div className="memory-footer"><span>{memoryBusy ? 'Updating story memory…' : 'Memory is included in future AI replies.'}</span><button className="soft-btn" onClick={toggleMemoryEnabled}>{currentMemory().enabled === false ? 'Enable memory' : 'Pause memory'}</button><button className="soft-btn" onClick={exportMemory}><Download size={14}/> Export</button></div>
      </div>
    </div>}

    {showCreator && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setShowCreator(false); }}><form className="modal creator-modal" onSubmit={saveCharacter}><div className="modal-header"><div><div className="eyebrow">CHARACTER WORKSHOP</div><h2>{editingId ? 'Edit character' : 'Create a character'}</h2></div><button type="button" className="icon-btn" onClick={() => setShowCreator(false)}><X size={18}/></button></div><div className="profile-upload full-field"><div className="profile-preview">{draft.image ? <img src={draft.image} alt="Character portrait preview"/> : <UserRound size={25}/>}</div><div><strong>Character profile picture</strong><p>Attach a photo from your phone or choose a generated portrait.</p><label className="upload-btn">Choose image<input type="file" accept="image/*" onChange={e => handleProfileUpload(e.target.files?.[0])}/></label>{draft.image && <button type="button" className="remove-image" onClick={() => setDraft(prev => ({ ...prev, image: '' }))}>Remove picture</button>}</div></div><div className="form-grid"><label>Name<input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Evelyn Hart"/></label><label>Role<input value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value })} placeholder="e.g. Architect"/></label><label>Age <input value={draft.age} onChange={e => setDraft({ ...draft, age: e.target.value })} placeholder="25"/></label><label>Tagline<input value={draft.tagline} onChange={e => setDraft({ ...draft, tagline: e.target.value })} placeholder="A few words about them"/></label><label className="full-field">Personality<textarea required rows={3} value={draft.personality} onChange={e => setDraft({ ...draft, personality: e.target.value })} placeholder="Traits, mannerisms, speech style, likes and dislikes…"/></label><label className="full-field">Backstory<textarea rows={3} value={draft.background} onChange={e => setDraft({ ...draft, background: e.target.value })} placeholder="Where they come from and what matters to them…"/></label><label className="full-field">Appearance / image prompt<textarea rows={2} value={draft.appearance} onChange={e => setDraft({ ...draft, appearance: e.target.value })} placeholder="Realistic visual description for portrait generation…"/></label><label className="full-field">Opening greeting<textarea rows={2} value={draft.greeting} onChange={e => setDraft({ ...draft, greeting: e.target.value })} placeholder="What they say when the story begins…"/></label></div><div className="modal-actions">{editingId && <button type="button" className="danger-text" onClick={() => { deleteCharacter(editingId); setShowCreator(false); }}><Trash2 size={15}/> Delete</button>}<button type="button" className="soft-btn" onClick={() => setShowCreator(false)}>Cancel</button><button type="submit" className="primary-btn"><Check size={16}/>{editingId ? 'Save changes' : 'Create character'}</button></div></form></div>}

    {showJumpPicker && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setShowJumpPicker(false); }}><div className="modal jump-modal"><div className="modal-header"><div><div className="eyebrow">SCENE TRANSITION</div><h2>Jump into a new place</h2><p>The narrator will move the story there while keeping its memories and continuity.</p></div><button className="icon-btn" onClick={() => setShowJumpPicker(false)}><X size={18}/></button></div><label className="jump-location-label">Where should the next scene happen?<input autoFocus value={jumpLocation} onChange={e => setJumpLocation(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && jumpLocation.trim()) jumpToScene(); }} placeholder="e.g. a quiet beach at sunset, Tokyo, their apartment…"/></label><div className="jump-cast-heading">Who should be in this scene?</div><div className="jump-cast-list">{characters.map(c => <label key={c.id} className="jump-cast-option"><input type="checkbox" checked={jumpCastIds.includes(c.id)} onChange={e => setJumpCastIds(ids => e.target.checked ? [...ids, c.id] : ids.filter(id => id !== c.id))}/><span className="avatar">{c.image ? <img src={c.image} alt=""/> : c.name.split(' ').map(x => x[0]).slice(0,2).join('')}</span><span><strong>{c.name}</strong><small>{c.role}</small></span></label>)}</div><div className="modal-actions"><span className="selection-count">{jumpCastIds.length} selected</span><button className="soft-btn" onClick={() => setShowJumpPicker(false)}>Cancel</button><button className="primary-btn" onClick={jumpToScene} disabled={!jumpLocation.trim() || !jumpCastIds.length || busy}>Jump to scene →</button></div></div></div>}
    {showGroupPicker && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setShowGroupPicker(false); }}><div className="modal group-modal"><div className="modal-header"><div><div className="eyebrow">MULTI-CHARACTER STORY</div><h2>{mode === 'group' ? 'Add or remove people' : 'Choose your cast'}</h2><p>{mode === 'group' ? 'Add someone new, or move a character offstage. Their earlier scenes and memories stay in this story. Select a character again to bring them back.' : 'Select as many characters as you want for one shared scene.'}</p></div><button className="icon-btn" onClick={() => setShowGroupPicker(false)}><X size={18}/></button></div><div className="picker-list">{characters.map(c => { const oldEntry = (storyMemories[chatKey]?.cast || []).find(entry => entry.id === c.id); return <button key={c.id} className={`picker-row ${groupIds.includes(c.id) ? 'picker-selected' : ''}`} onClick={() => toggleGroup(c.id)}><div className="avatar">{c.image ? <img src={c.image} alt=""/> : c.name.split(' ').map(x => x[0]).slice(0,2).join('')}</div><div className="character-meta"><strong>{c.name}</strong><small>{c.role} · {groupIds.includes(c.id) ? 'In scene' : oldEntry ? 'Offstage · can return' : 'Not yet in this story'}</small></div><span className="check-circle">{groupIds.includes(c.id) ? <Check size={14}/> : ''}</span></button>; })}</div><div className="modal-actions"><span className="selection-count">{groupIds.length} present</span><button className="primary-btn" onClick={mode === 'group' ? updateStoryCast : startGroup} disabled={mode === 'group' ? groupIds.length < 1 : groupIds.length < 2}>{mode === 'group' ? 'Update story cast' : 'Start group scene'} <Users size={15}/></button></div></div></div>}
  </div>;
}

export default App;

