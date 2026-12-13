/**
 * The state of each element of one copy: a game's disc or cartridge, box and manual, a
 * console's unit, cables, controllers and accessories, and the original carton of either. Kept to spot the weak part of a copy
 * and replace it later with a better one found elsewhere, until the copy is complete and in
 * good shape.
 *
 * Stored as one text field, `game=4,box=2,manual=0`: the elements of the item's kind in a
 * fixed order, each rated 1 to 5 or 0 when it is missing. An element nobody rated is left
 * out, so an item never rated holds an empty string, which is what every item had before.
 * Two copies rated differently are two entries; the duplicate check compares the string.
 */

// `packaging` is the original shipping carton, which any kind of item may have come in.
export const CONDITION_ELEMENTS = {
  game: ['game', 'box', 'manual', 'packaging'],
  console: ['console', 'cables', 'controllers', 'accessories', 'packaging'],
  accessory: ['state', 'packaging']
} as const;

type Kind = keyof typeof CONDITION_ELEMENTS;

export type ConditionTone = 'bad' | 'mid' | 'good' | 'absent';

export interface ConditionIcon {
  key: string;
  value: number;
  tone: ConditionTone;
}

/** An item without a kind is a game, as everywhere else in the plugin. */
function elementsOf(itemKind: unknown): readonly string[] {
  return CONDITION_ELEMENTS[(Object.hasOwn(CONDITION_ELEMENTS, String(itemKind)) ? itemKind : 'game') as Kind];
}

/** 0 (missing) to 5, whole numbers only; anything else is no rating. */
function ratingOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : null;
}

/** A stored condition, read back. Pairs that are not a known rating are skipped. */
export function parseCondition(text: unknown): Record<string, number> {
  const ratings: Record<string, number> = {};
  if (typeof text !== 'string') return ratings;
  for (const pair of text.split(',')) {
    const [key, value] = pair.split('=');
    const rating = ratingOf(value);
    if (key && rating !== null) ratings[key.trim()] = rating;
  }
  return ratings;
}

/**
 * What a form posted (an object, or its JSON), as it is stored: the elements of this kind
 * only, since switching a console to a game in the form must not keep its controllers.
 */
export function cleanCondition(raw: unknown, itemKind: unknown): string {
  let posted: unknown = raw;
  if (typeof posted === 'string') {
    // A form posts JSON; a condition already stored or cleaned is read as such.
    if (posted.trim().startsWith('{')) {
      try { posted = JSON.parse(posted); } catch { return ''; }
    } else {
      posted = parseCondition(posted);
    }
  }
  if (!posted || typeof posted !== 'object' || Array.isArray(posted)) return '';
  const values = posted as Record<string, unknown>;
  return elementsOf(itemKind)
    .map(key => [key, ratingOf(values[key])] as const)
    .filter(([, rating]) => rating !== null)
    .map(([key, rating]) => `${key}=${rating}`)
    .join(',');
}

function toneOf(value: number): ConditionTone {
  if (value === 0) return 'absent';
  if (value <= 2) return 'bad';
  return value === 3 ? 'mid' : 'good';
}

/** What a card or an item page shows: the rated elements of the item's kind, in order. */
export function conditionIcons(item: any): ConditionIcon[] {
  const ratings = parseCondition(item?.condition);
  return elementsOf(item?.item_kind)
    .filter(key => ratings[key] !== undefined)
    .map(key => ({ key, value: ratings[key]!, tone: toneOf(ratings[key]!) }));
}
