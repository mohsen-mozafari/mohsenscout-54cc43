/**
 * Pure, runtime-agnostic Gemini text model rules & fallback ordering helpers.
 * Zero React Native / Expo imports so unit tests run directly in Node.
 */

export type GeminiModelTier = 'free' | 'paid';

export interface GeminiModelOption {
  id: string;
  label: string;
  hintFa: string;
  tier: GeminiModelTier;
}

/**
 * Strictly excludes deprecated / retiring models (gemini-1.5-*, gemini-2.0-*, gemini-pro).
 * Default Auto fallback chain uses free-tier-capable models ordered strongest -> lightest.
 */
export const DEPRECATED_GEMINI_MODEL_RE = /^gemini-(?:1(?:\.0|\.5)?|2\.0)(?:[-.]|$)|^gemini-pro$/i;

export const NON_TEXT_GEMINI_MODEL_RE =
  /(?:embedding|imagen|image|veo|omni|genie|lyria|tts|transcribe|live|audio|robotics|computer-use|decision|aqa)/i;

export const AUTO_GEMINI_FALLBACK_MODELS: readonly string[] = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
];

export const CURATED_GEMINI_MODELS: readonly GeminiModelOption[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    hintFa: 'پیش‌فرض هوشمند · متعادل و سریع',
    tier: 'free',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    hintFa: 'سریع و کم‌مصرف · جایگزین اول',
    tier: 'free',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    hintFa: 'بسیار سبک · مناسب وقتی سهمیه کم است',
    tier: 'free',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    hintFa: 'تحلیل عمیق‌تر (معمولاً کلید پولی)',
    tier: 'paid',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    hintFa: 'عمیق‌ترین استدلال (کلید پولی)',
    tier: 'paid',
  },
];

export function normalizeGeminiModelId(rawId: string): string {
  return rawId.replace(/^models\//, '').trim();
}

export function isSupportedGeminiTextModelId(rawId: string): boolean {
  const clean = normalizeGeminiModelId(rawId);
  if (!clean) return false;
  if (!/^[a-z0-9][a-z0-9._-]{2,80}$/i.test(clean)) return false;
  if (DEPRECATED_GEMINI_MODEL_RE.test(clean)) return false;
  if (NON_TEXT_GEMINI_MODEL_RE.test(clean)) return false;
  return true;
}

/**
 * Resolves the ordered fallback model chain (preferred -> lighter).
 * Never emits deprecated or non-text models.
 */
export function buildGeminiFallbackChain(
  selectedModel: string,
  discoveredModels: readonly string[] = [],
): string[] {
  const ordered: string[] = [];
  const pushUnique = (id: string) => {
    const clean = normalizeGeminiModelId(id);
    if (!isSupportedGeminiTextModelId(clean)) return;
    if (!ordered.includes(clean)) ordered.push(clean);
  };

  if (selectedModel && selectedModel !== 'auto') {
    pushUnique(selectedModel);
  }
  for (const id of AUTO_GEMINI_FALLBACK_MODELS) {
    pushUnique(id);
  }
  const prioritizedDiscovered = [...discoveredModels].sort((a, b) => {
    const score = (name: string) => {
      if (/helium|hydrogen/i.test(name)) return 10;
      if (/3\.[0-9]+-flash(?!.*lite)/i.test(name)) return 9;
      if (/2\.5-flash(?!.*lite)/i.test(name)) return 8;
      if (/flash-lite/i.test(name)) return 7;
      if (/2\.5-pro|3\.[0-9]+-pro|4-neon/i.test(name)) return 6;
      return 3;
    };
    return score(b) - score(a);
  });
  for (const id of prioritizedDiscovered) {
    pushUnique(id);
  }

  return ordered.length > 0 ? ordered : [...AUTO_GEMINI_FALLBACK_MODELS];
}
