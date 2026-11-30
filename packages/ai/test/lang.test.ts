import { describe, expect, it } from 'vitest';
import { detectLang, estTokens, isLang, langOk } from '../src/index';

const SAMPLES: [string, string][] = [
  ['en', 'Thank you for your order. We will send it to you as soon as it is ready.'],
  ['en', 'The kettle is back in stock and the price has dropped.'],
  ['es', 'Gracias por su pedido. Lo enviaremos en cuanto esté listo para usted.'],
  ['es', 'El precio de la tetera ha bajado y ya está disponible.'],
  ['de', 'Vielen Dank für Ihre Bestellung. Wir senden sie, sobald sie fertig ist.'],
  ['de', 'Der Wasserkocher ist wieder auf Lager und der Preis ist gesunken.'],
  ['fr', 'Merci pour votre commande. Nous vous l’enverrons dès qu’elle sera prête.'],
  ['fr', 'Le prix de la bouilloire a baissé et elle est de nouveau en stock.'],
  ['ja', 'ご注文ありがとうございます。準備ができ次第お送りします。'],
  ['it', 'Grazie per il tuo ordine. Il prodotto è di nuovo disponibile e il prezzo è sceso.'],
  ['nl', 'Bedankt voor je bestelling. Het product is weer op voorraad en de prijs is gedaald.'],
  ['ru', 'Спасибо за ваш заказ. Мы отправим его, как только он будет готов.'],
  ['zh', '感谢您的订单。我们会尽快发货。'],
  ['ko', '주문해 주셔서 감사합니다. 준비되는 대로 보내드리겠습니다.'],
  ['hi', 'आपके ऑर्डर के लिए धन्यवाद। हम इसे जल्द ही भेजेंगे।'],
];

describe('detectLang', () => {
  it.each(SAMPLES)('%s: %s', (lang, text) => expect(detectLang(text)).toBe(lang));

  it.each(['', '24.99', 'OK', 'Blue kettle', '12/05/2026 10:00'])('is unknown for short or unclear text: %j', (t) => {
    expect(detectLang(t)).toBe('unknown');
  });
});

describe('langOk (device languages)', () => {
  it('accepts device languages and unclear text', () => {
    for (const [lang, text] of SAMPLES) expect(langOk(text)).toBe(['en', 'es', 'de', 'fr', 'ja'].includes(lang));
    expect(langOk('Blue kettle 24.99')).toBe(true);
  });

  it('honours a narrower list from Remote Config', () => {
    expect(langOk(SAMPLES[2]![1], ['en'])).toBe(false);
    expect(langOk(SAMPLES[0]![1], ['en'])).toBe(true);
  });
});

describe('isLang (verifier language check)', () => {
  it('passes the right language and fails a clearly different one', () => {
    expect(isLang(SAMPLES[0]![1], 'en')).toBe(true);
    expect(isLang(SAMPLES[2]![1], 'en')).toBe(false);
    expect(isLang(SAMPLES[2]![1], 'es')).toBe(true);
    expect(isLang(SAMPLES[11]![1], 'fr')).toBe(false);
  });

  it('needs Japanese script for ja', () => {
    expect(isLang(SAMPLES[8]![1], 'ja')).toBe(true);
    expect(isLang('Thanks', 'ja')).toBe(false);
    expect(isLang(SAMPLES[12]![1], 'ja')).toBe(false);
  });

  it('lets short Latin text pass for Latin languages', () => {
    expect(isLang('Merci!', 'fr')).toBe(true);
  });
});

describe('estTokens', () => {
  it('is ceil(chars / 3.5)', () => {
    expect(estTokens('')).toBe(0);
    expect(estTokens('abc')).toBe(1);
    expect(estTokens('abcdefg')).toBe(2);
    expect(estTokens('x'.repeat(28_000))).toBe(8000);
  });
});
