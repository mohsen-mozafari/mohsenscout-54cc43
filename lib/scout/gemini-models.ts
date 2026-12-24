/**
 * Pure, runtime-agnostic Gemini FREE-tier text model rules, filtering, and
 * strongest -> lightest ranking helpers.
 * Zero React Native / Expo imports so unit tests run directly in Node.
 */

export type GeminiModelTier = 'free';

export interface GeminiModelOption {
  id: string;
  label: string;
  hintFa: string;
  tier: GeminiModelTier;
}

/**
 * Strictly excludes deprecated / retiring models (gemini-1.x, gemini-2.0, gemini-pro).
 */
export const DEPRECATED_GEMINI_MODEL_RE = /^gemini-(?:1(?:\.0|\.5)?|2\.0)(?:[-.]|$)|^gemini-pro$/i;

/**
 * Excludes non-text, image-generation, video, audio, agent, and open-weights models
 * unsuitable for structured JSON research orchestration and script auditing.
 */
export const NON_TEXT_GEMINI_MODEL_RE =
  /(?:embedding|imagen|image|nano-banana|banana|veo|omni|genie|lyria|tts|transcribe|live|audio|robotics|computer-use|decision|aqa|^gemma-|deep-research|antigravity|customtools)/i;

/**
 * Excludes paid / Pro / Ultra / billing-gated models and unstable moving aliases.
 */
export const EXCLUDED_PAID_OR_ALIAS_RE =
  /(?:^|-)pro(?:-|$)|-neon\b|-carbon\b|-argon\b|-ultra\b|-latest$|-exp(?:erimental)?(?:-|$)|-thinking(?:-|$)/i;

/**
 * Default free-tier fallback chain ordered strongest -> lightest.
 * Used as baseline even before the user presses "Discover models".
 */
export const AUTO_GEMINI_FALLBACK_MODELS: readonly string[] = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
];

/**
 * Maximum number of distinct free models tried inside a single Auto fallback run.
 * Keeps requests bounded and prevents 20-model 429 storms on free-tier keys.
 */
export const MAX_AUTO_FALLBACK_MODELS = 8;

export const CURATED_GEMINI_MODELS: readonly GeminiModelOption[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    hintFa: 'قوی‌ترین پیش‌فرض رایگان · متعادل و دقیق',
    tier: 'free',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    hintFa: 'سریع و هوشمند · جایگزین اول رایگان',
    tier: 'free',
  },
  {
    id: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    hintFa: 'مدل Flash متعادل رایگان',
    tier: 'free',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    hintFa: 'نسخه پایدار Flash رایگان',
    tier: 'free',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    hintFa: 'سبک و کم‌مصرف · مناسب سهمیه محدود',
    tier: 'free',
  },
];

export function normalizeGeminiModelId(rawId: string): string {
  return rawId.replace(/^models\//, '').trim();
}

export function isSupportedGeminiTextModelId(rawId: string): boolean {
  const clean = normalizeGeminiModelId(rawId);
  if (!clean) return false;
  if (!/^[a-z0-9][a-z0-9._-]{2,80}$/i.test(clean)) return false;
  if (!/^gemini-/i.test(clean)) return false;
  if (DEPRECATED_GEMINI_MODEL_RE.test(clean)) return false;
  if (NON_TEXT_GEMINI_MODEL_RE.test(clean)) return false;
  if (EXCLUDED_PAID_OR_ALIAS_RE.test(clean)) return false;
  return true;
}

/**
 * Deterministic strength score (higher = stronger reasoning/quality for research).
 * Ranks free-tier Gemini text models from strongest -> lightest:
 *   1. Frontier balanced free models (helium, 4-hydrogen)
 *   2. Full Flash models by version descending (3.7 > 3.6 > 3.5 > 3.1 > 3.0 > 2.5)
 *   3. Flash Lite models by version descending
 *   4. Preview models slightly below stable same-version equivalents
 */
export function getGeminiModelStrengthScore(rawId: string): number {
  const id = normalizeGeminiModelId(rawId).toLowerCase();
  if (/^gemini-4-helium$/.test(id)) return 1000;
  if (/^gemini-helium$/.test(id)) return 990;
  if (/^gemini-4-hydrogen$/.test(id)) return 960;
  if (id.includes('helium')) return 950;
  if (id.includes('hydrogen')) return 930;

  const versionMatch = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
  const major = versionMatch ? Number(versionMatch[1]) : 0;
  const minor = versionMatch && versionMatch[2] ? Number(versionMatch[2]) : 0;
  const versionScore = major * 10 + Math.min(9, minor);

  const isLite = id.includes('flash-lite') || id.includes('-lite');
  const isFlash = id.includes('flash');
  const isPreview = id.includes('preview');

  if (isFlash && !isLite) {
    return 600 + versionScore * 5 - (isPreview ? 2 : 0);
  }
  if (isLite) {
    return 350 + versionScore * 5 - (isPreview ? 2 : 0);
  }
  return 200 + versionScore * 2 - (isPreview ? 2 : 0);
}

/**
 * Filters to free-tier supported Gemini text models, deduplicates,
 * and sorts strictly strongest -> lightest.
 */
export function sortGeminiModelsByStrength(models: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of models) {
    const clean = normalizeGeminiModelId(raw);
    if (isSupportedGeminiTextModelId(clean)) {
      unique.add(clean);
    }
  }
  return [...unique].sort((a, b) => {
    const diff = getGeminiModelStrengthScore(b) - getGeminiModelStrengthScore(a);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

/**
 * Resolves a bounded, ordered free-tier fallback model chain (strongest -> lightest).
 * Never emits deprecated, paid/pro, image, gemma, or alias models.
 */
export function buildGeminiFallbackChain(
  selectedModel: string,
  discoveredModels: readonly string[] = [],
  maxModels: number = MAX_AUTO_FALLBACK_MODELS,
): string[] {
  const limit = Math.max(1, Math.min(10, Math.round(maxModels)));
  const ordered: string[] = [];

  const pushUnique = (id: string) => {
    if (ordered.length >= limit) return;
    const clean = normalizeGeminiModelId(id);
    if (!isSupportedGeminiTextModelId(clean)) return;
    if (!ordered.includes(clean)) ordered.push(clean);
  };

  if (selectedModel && selectedModel !== 'auto') {
    pushUnique(selectedModel);
  }

  // CRITICAL: When real models have been discovered for THIS API key, build the
  // fallback chain STRICTLY from discovered models so unverified/dead hardcoded IDs
  // never pollute the chain or mask real errors with trailing 404s.
  const validDiscovered = sortGeminiModelsByStrength(discoveredModels);
  const candidatePool =
    validDiscovered.length > 0
      ? validDiscovered
      : sortGeminiModelsByStrength(AUTO_GEMINI_FALLBACK_MODELS);
  for (const id of candidatePool) {
    pushUnique(id);
  }

  return ordered.length > 0 ? ordered : [...AUTO_GEMINI_FALLBACK_MODELS];
}
