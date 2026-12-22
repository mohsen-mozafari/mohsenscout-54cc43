import AsyncStorage from '@react-native-async-storage/async-storage';

export interface CreatorVoiceCard {
  sampleHook: string;
  sampleVoice: string;
  avoidPhrases: string;
  updatedAt: number;
}

export const EMPTY_VOICE_CARD: CreatorVoiceCard = {
  sampleHook: '',
  sampleVoice: '',
  avoidPhrases: '',
  updatedAt: 0,
};

const STORAGE_KEY = 'mohsen-scout/creator-voice-card/v1';

export function hasVoiceCardContent(card: CreatorVoiceCard | null | undefined): boolean {
  if (!card) return false;
  return Boolean(card.sampleHook.trim() || card.sampleVoice.trim() || card.avoidPhrases.trim());
}

export function normalizeVoiceCard(raw: unknown): CreatorVoiceCard {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_VOICE_CARD };
  const obj = raw as Partial<Record<keyof CreatorVoiceCard, unknown>>;
  return {
    sampleHook: typeof obj.sampleHook === 'string' ? obj.sampleHook.slice(0, 600) : '',
    sampleVoice: typeof obj.sampleVoice === 'string' ? obj.sampleVoice.slice(0, 1_200) : '',
    avoidPhrases: typeof obj.avoidPhrases === 'string' ? obj.avoidPhrases.slice(0, 400) : '',
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
  };
}

export async function loadCreatorVoiceCard(): Promise<CreatorVoiceCard> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_VOICE_CARD };
    return normalizeVoiceCard(JSON.parse(raw));
  } catch {
    return { ...EMPTY_VOICE_CARD };
  }
}

export async function saveCreatorVoiceCard(card: CreatorVoiceCard): Promise<boolean> {
  try {
    const normalized = normalizeVoiceCard({ ...card, updatedAt: Date.now() });
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    // Non-fatal preference persistence; in-memory state still powers the generated prompt.
    return false;
  }
}
