// Fields whose values never leave the page: passwords, payment cards and hidden inputs (LLD §4.6,
// §11.8). Outline, readText and the recorder never read them, and act never types into or selects in them.
// Card expiry and card type are usually <select> elements, so a select can be a card field too.

const CARD_AUTOCOMPLETE = /\bcc-(?:number|csc|exp|exp-month|exp-year|name|type)\b/i;
const CARD_WORDS = /card.?num|cc.?num|credit.?card|\bcvc\b|\bcvv\b|\bcsc\b|security.?code/i;
/** Names card selects usually get (`cc-exp-month`, `card_expiry_year`, `exp-month`, `card-type`). */
const CARD_SELECT_WORDS = /\bcc.?(?:exp|type)|card.?(?:exp|type)|\bexp(?:iry|iration)?.?(?:month|year|mm|yy)/i;
const PASSWORD_WORDS = /passw(?:or)?d|\bpwd\b|passcode|one.?time.?code/i;

const attrs = (el: Element) =>
  ['name', 'id', 'autocomplete', 'aria-label', 'placeholder', 'data-testid'].map((a) => el.getAttribute(a) ?? '').join(' ');

/** What kind of secret the field holds, or null for an ordinary element. */
export function secretKind(el: Element): 'password' | 'card' | 'hidden' | null {
  const tag = el.tagName;
  const cardAutocomplete = CARD_AUTOCOMPLETE.test(el.getAttribute('autocomplete') ?? '');
  if (tag === 'SELECT') return cardAutocomplete || CARD_WORDS.test(attrs(el)) || CARD_SELECT_WORDS.test(attrs(el)) ? 'card' : null;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !(el as HTMLElement).isContentEditable) return null;
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (tag === 'INPUT' && type === 'hidden') return 'hidden';
  const a = attrs(el);
  if (type === 'password' || /current-password|new-password|one-time-code/i.test(a) || PASSWORD_WORDS.test(a)) return 'password';
  if (cardAutocomplete || CARD_WORDS.test(a)) return 'card';
  return null;
}

export const isSecretField = (el: Element): boolean => secretKind(el) !== null;
