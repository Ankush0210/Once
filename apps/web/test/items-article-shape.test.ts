import { describe, expect, it } from 'vitest';
import { articleFailures, firstSentences, ONE, PART, shapeGist } from '../src/hybrid/items/article/checks';

const PAGE = 'Rain arrives in June. Reservoirs fill by August. Crops depend on it. Prices rise in weak years. Forecasts use sea temperatures.';

describe('shapeGist: length is style, not truth', () => {
  it('keeps the first sentences, Latin and Japanese, without splitting decimals or initials', () => {
    expect(firstSentences('One. Two. Three. Four. Five.', 3)).toBe('One. Two. Three.');
    expect(firstSentences('Cooler by 1.8 degrees. Dr. Lee said so. Then more. Extra.', 2)).toBe('Cooler by 1.8 degrees. Dr. Lee said so.');
    expect(firstSentences('一つ。二つ。三つ。四つ。', 2)).toBe('一つ。二つ。');
    expect(firstSentences('Only one sentence', 3)).toBe('Only one sentence');
  });

  it('a five-sentence answer is trimmed and then passes; extra or empty points are dropped', () => {
    const long = { summary: PAGE, keyPoints: ['Rain in June', ' ', 'Reservoirs fill', 'Crops depend', 'Prices rise', 'Forecasts', 'Sixth', 'Seventh'] };
    expect(articleFailures(long, PAGE, ONE).map((f) => f.check)).toContain('sentences');
    const shaped = shapeGist(long, ONE) as { summary: string; keyPoints: string[] };
    expect(shaped.summary).toBe('Rain arrives in June. Reservoirs fill by August. Crops depend on it.');
    expect(shaped.keyPoints).toEqual(['Rain in June', 'Reservoirs fill', 'Crops depend', 'Prices rise', 'Forecasts']);
    expect(articleFailures(shaped, PAGE, ONE)).toEqual([]);
  });

  it('truth checks still fail after shaping: an invented number in the kept part is caught', () => {
    const made = { summary: 'Rain arrives in June. Reservoirs hold 900 tonnes. Crops depend on it. Extra sentence.', keyPoints: ['Rain in June'] };
    expect(articleFailures(shapeGist(made, PART), PAGE, PART).map((f) => f.check)).toEqual(['numbers']);
  });

  it('leaves anything that is not a summary alone', () => {
    expect(shapeGist({ nope: 1 }, ONE)).toEqual({ nope: 1 });
  });
});
