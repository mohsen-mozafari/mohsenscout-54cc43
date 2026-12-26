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

export interface VoiceCardPreset {
  id: string;
  labelFa: string;
  card: CreatorVoiceCard;
}

export const VOICE_CARD_PRESETS: readonly VoiceCardPreset[] = [
  {
    id: 'veritasium-mystery',
    labelFa: 'تحقیقی و معمایی (Show How We Know)',
    card: {
      sampleHook:
        'You think size tells you how heavy an object is. Until you look at a black hole smaller than a coin.',
      sampleVoice:
        "Most textbooks skip past the weird part right here. When you compress Earth's mass into two centimeters, the math doesn't gently bend—it breaks everyday intuition. Wait until you see what happens to time near that edge.",
      avoidPhrases: 'cosmic dance, marble analogy, unlock the secrets, buckle up',
      updatedAt: 0,
    },
  },
  {
    id: 'fast-science-news',
    labelFa: 'تند و خبری-علمی',
    card: {
      sampleHook:
        'NASA just flagged a new signal that changes the timeline—and almost nobody noticed the catch.',
      sampleVoice:
        "Here is what the telescope actually saw, and what it didn't. The headline number looks wild at first glance. Check the error bar underneath, and a sharper mystery appears.",
      avoidPhrases: 'let us dive in, game-changer, in the vast expanse, mind-boggling',
      updatedAt: 0,
    },
  },
  {
    id: 'cinematic-documentary',
    labelFa: 'داستانی و سینمایی',
    card: {
      sampleHook:
        'No camera has ever survived the drop past that boundary. Yet the light around it left a clear clue.',
      sampleVoice:
        'Imagine standing in total silence while an entire star collapses overhead. There is no sudden explosion to warn you. Just gravity tightening its grip, second by second.',
      avoidPhrases: 'tapestry, testament to, echoes through time, grain of sand',
      updatedAt: 0,
    },
  },
];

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
