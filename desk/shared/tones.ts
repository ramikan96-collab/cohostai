// Same tones as the Translator tool, so both feel like one product.
export const TONES = {
  warm: { label: "Warm", prompt: "warm and caring" },
  friendly: { label: "Friendly", prompt: "friendly and casual" },
  professional: { label: "Professional", prompt: "professional and confident" },
  formal: { label: "Formal", prompt: "formal and respectful" },
  short: { label: "Short", prompt: "very short and direct, one or two sentences" },
  apologetic: { label: "Apologetic", prompt: "apologetic and understanding, owning the problem without over-apologising" },
  firm: { label: "Firm", prompt: "polite but firm, setting a clear boundary" },
  enthusiastic: { label: "Enthusiastic", prompt: "enthusiastic and upbeat" },
} as const;

export type Tone = keyof typeof TONES;
export const isTone = (t: unknown): t is Tone => typeof t === "string" && t in TONES;

export const LANGUAGES: Record<string, string> = {
  en: "English",
  he: "Hebrew",
  tr: "Turkish",
  ar: "Arabic",
  ru: "Russian",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
};
