import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanCondition, parseCondition, conditionIcons } from '../plugins/games/condition';

test('the ratings of a copy are kept for its kind only, in a fixed order, absent as 0', () => {
  assert.equal(cleanCondition({ box: 2, game: '4', manual: 0 }, 'game'), 'game=4,box=2,manual=0');
  assert.equal(cleanCondition({ game: 4, controllers: 3 }, 'game'), 'game=4');
  assert.equal(cleanCondition('{"console":5,"cables":""}', 'console'), 'console=5');
  assert.equal(cleanCondition({ state: 3 }, 'accessory'), 'state=3');
  // The original carton, for every kind.
  assert.equal(cleanCondition({ packaging: 0, game: 5 }, 'game'), 'game=5,packaging=0');
  assert.equal(cleanCondition({ packaging: 3, console: 4 }, 'console'), 'console=4,packaging=3');
  assert.equal(cleanCondition({ packaging: 1 }, 'accessory'), 'packaging=1');
  assert.equal(cleanCondition({ game: 2 }, undefined), 'game=2');
  // Already stored, or cleaned once: read again the same way.
  assert.equal(cleanCondition('manual=0,game=4,cables=2', 'game'), 'game=4,manual=0');
});

test('anything that is not a rating is dropped, never an error', () => {
  assert.equal(cleanCondition('not json', 'game'), '');
  assert.equal(cleanCondition({ game: 9, box: -1, manual: 2.5 }, 'game'), '');
  assert.equal(cleanCondition(null, 'game'), '');
  assert.equal(cleanCondition(['game', 3], 'game'), '');
});

test('a stored condition is read back, bad pairs skipped', () => {
  assert.deepEqual(parseCondition('game=4,box=x,manual=0'), { game: 4, manual: 0 });
  assert.deepEqual(parseCondition(undefined), {});
});

test('the icons of a card: rated elements only, in order, toned by their rating', () => {
  const icons = conditionIcons({ item_kind: 'game', condition: 'manual=0,game=5,box=2' });
  assert.deepEqual(icons.map(i => [i.key, i.value, i.tone]), [['game', 5, 'good'], ['box', 2, 'bad'], ['manual', 0, 'absent']]);
  assert.equal(conditionIcons({ condition: 'game=3' })[0]!.tone, 'mid');
  assert.deepEqual(conditionIcons({ condition: '' }), []);
  assert.deepEqual(conditionIcons({ item_kind: 'console', condition: 'game=3' }), []);
});

test('a save keeps the ratings of the kind saved, and leaves alone a form that did not post any', async () => {
  const { default: gamesPlugin } = await import('../plugins/games/index');
  const posted: Record<string, any> = { item_kind: 'console', condition: { console: 4, box: 2 } };
  gamesPlugin.normalizeForSave!(posted);
  assert.equal(posted.condition, 'console=4');
  const untouched: Record<string, any> = { item_kind: 'game' };
  gamesPlugin.normalizeForSave!(untouched);
  assert.equal('condition' in untouched, false);
});

test('the ratings of a copy, as stored or as posted, are part of what makes it a duplicate', async () => {
  const { default: gamesPlugin } = await import('../plugins/games/index');
  const { db } = await import('../core/db');
  const seen: any[] = [];
  const original = db.items.findOne;
  (db.items as any).findOne = async (filter: any) => { seen.push(JSON.stringify(filter)); return null; };
  try {
    await gamesPlugin.findDuplicate!('000000000000000000000001', { title: 'Ico', item_kind: 'game', condition_json: '{"box":2}' });
    await gamesPlugin.findDuplicate!('000000000000000000000001', { title: 'Ico', item_kind: 'game' });
  } finally {
    (db.items as any).findOne = original;
  }
  assert.match(seen[0]!, /box=2/);
  assert.doesNotMatch(seen[1]!, /box=/);
  assert.match(seen[1]!, /condition/);
});

test('a game is drawn as a cartridge or a disc, from the console it is on', async () => {
  const { gameMediaOf } = await import('../plugins/games/condition');
  for (const p of ['Sega Mega Drive/Genesis', 'Super Nintendo Entertainment System', 'Nintendo 64', 'Game Boy Advance',
    'Nintendo Switch', 'Nintendo DS', 'Atari 2600', 'Neo Geo AES', 'PC Engine', 'Sega Master System', 'NES'])
    assert.equal(gameMediaOf(p), 'cart', p);
  for (const p of ['PlayStation 2', 'Sega Saturn', 'Dreamcast', 'Neo Geo CD', 'PC Engine CD', 'Sega CD', 'Xbox 360', 'GameCube', '', undefined])
    assert.equal(gameMediaOf(p), 'disc', String(p));
});

test('the icons of the game and its box follow the console, the others keep their own', async () => {
  const icons = conditionIcons({ item_kind: 'game', platform: 'Nintendo 64', condition: 'game=4,box=1' });
  assert.deepEqual(icons.map(i => i.sprite), ['game_cart', 'box_cart']);
  assert.deepEqual(conditionIcons({ platform: 'PlayStation', condition: 'game=4,box=3,manual=2' }).map(i => i.sprite), ['game_disc', 'box_disc', 'manual']);
});

test('the form follows the console with the same rule as the server', async () => {
  const fs = await import('node:fs');
  const { CARTRIDGE_PLATFORMS } = await import('../plugins/games/condition');
  const partial = fs.readFileSync(require('node:path').join(__dirname, '../plugins/games/partials/condition-field.ejs'), 'utf8');
  assert.ok(partial.includes(CARTRIDGE_PLATFORMS.source), 'condition-field.ejs must carry CARTRIDGE_PLATFORMS as is');
});
