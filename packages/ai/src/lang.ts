// Cheap language guess for routing (device languages) and the verifier's `language` check (LLD §6):
// a script check for non-Latin text, a stopword ratio for Latin text. Not a classifier; short text is 'unknown'.

/** Languages Nano handles (verified limits in the repo rules). Remote Config `device_languages` can narrow this. */
export const DEFAULT_DEVICE_LANGUAGES = ['en', 'ja', 'es', 'de', 'fr'];

const SCRIPTS: [code: string, re: RegExp][] = [
  ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['han', /\p{Script=Han}/u],
  ['ko', /\p{Script=Hangul}/u],
  ['ru', /\p{Script=Cyrillic}/u],
  ['ar', /\p{Script=Arabic}/u],
  ['hi', /\p{Script=Devanagari}/u],
  ['th', /\p{Script=Thai}/u],
  ['el', /\p{Script=Greek}/u],
  ['he', /\p{Script=Hebrew}/u],
  ['latin', /\p{Script=Latin}/u],
];

// Supported languages plus close neighbours, so Italian or Dutch text is not mistaken for a supported one.
const STOPWORDS: Record<string, Set<string>> = Object.fromEntries(Object.entries({
  en: 'the and of to is in that it for you your with on this are be was have not at from by we our please will can an or as if i my me has been would should thanks thank',
  es: 'el la los las de y que en un una es por para con no su sus se del al lo como más pero gracias usted estoy este esta muy hola',
  de: 'der die das und ist nicht ein eine zu mit den dem von sie ich wir auf für auch es sind bitte danke ihr ihre haben wird oder aber bei sehr hallo',
  fr: 'le la les de des et est un une que en du pour dans ce pas vous nous je il sur avec au sont mais merci votre vos bonjour très qui',
  it: 'il di che e è non per una sono con gli della del grazie questo ciao molto anche ma',
  pt: 'o os as não uma com para do da dos das obrigado obrigada você muito mas é em ao',
  nl: 'de het een en van ik je niet dat is op te zijn met voor maar bedankt dank jij wij hallo ook',
}).map(([k, v]) => [k, new Set(v.split(' '))]));

const MIN_LETTERS = 3;

/** Best guess: 'en' | 'es' | 'de' | 'fr' | 'ja' | 'it' | 'pt' | 'nl' | a script code ('zh', 'ko', 'ru', ...) | 'unknown'. */
export function detectLang(text: string): string {
  const counts: Record<string, number> = {};
  let letters = 0;
  for (const ch of text) {
    const hit = SCRIPTS.find(([, re]) => re.test(ch));
    if (!hit) continue;
    counts[hit[0]] = (counts[hit[0]] ?? 0) + 1;
    letters++;
  }
  if (letters < MIN_LETTERS) return 'unknown';
  const share = (k: string) => (counts[k] ?? 0) / letters;
  if (share('kana') > 0 && share('kana') + share('han') >= 0.3) return 'ja';
  if (share('han') >= 0.3) return 'zh';
  for (const [code] of SCRIPTS) {
    if (code !== 'latin' && code !== 'kana' && code !== 'han' && share(code) >= 0.3) return code;
  }
  return latinLang(text);
}

function latinLang(text: string): string {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  if (words.length === 0) return 'unknown';
  let best = 'unknown';
  let bestHits = 0;
  let tie = false;
  for (const [lang, set] of Object.entries(STOPWORDS)) {
    const hits = words.filter((w) => set.has(w)).length;
    if (hits > bestHits) [best, bestHits, tie] = [lang, hits, false];
    else if (hits === bestHits && hits > 0) tie = true;
  }
  if (tie || bestHits < 2 || bestHits / words.length < 0.15) return 'unknown';
  return best;
}

/** True when the device can take this text: its language is allowed, or too short/unclear to tell. */
export function langOk(text: string, languages: string[] = DEFAULT_DEVICE_LANGUAGES): boolean {
  const lang = detectLang(text);
  return lang === 'unknown' || languages.includes(lang);
}

/** Verifier `language` check. Japanese needs Japanese script; other languages pass unless the text is clearly another language. */
export function isLang(text: string, lang: string): boolean {
  const got = detectLang(text);
  if (lang === 'ja') return got === 'ja';
  return got === lang || got === 'unknown';
}
