import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchBox3d, Box3dClient } from '../plugins/games/box3dFetch';
import { managedItemImagesFrom } from '../core/itemImageStorage';

function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

const SIZES: Record<string, [number, number]> = {
  'box-texture': [1061, 680], 'box-2D': [200, 281], 'box-2D-side': [28, 200], 'box-3D': [325, 600]
};

/** A fake ScreenScraper holding one game (id 42, system 1) with the given media types and regions. */
function fakeClient(options: {
  medias?: { type: string; region: string }[];
  results?: { id: number; title: string; year?: number }[];
  sizes?: Record<string, [number, number]>;
  failOn?: string;
  consoleBoxes?: string[];
} = {}) {
  const asked: string[] = [];
  const stored: string[] = [];
  const sizes = { ...SIZES, ...(options.sizes || {}) };
  const client: Box3dClient = {
    systemId: async platform => (/mega ?drive/i.test(platform) ? '1' : ''),
    system: async id => ({ id, nameEu: 'Megadrive', nameUs: 'Genesis', names: [[], [], [], []], consoleBoxes: options.consoleBoxes || [] }),
    search: async () => (options.results ?? [{ id: 42, title: 'Streets of Rage', year: 1991 }]).map(r => ({ ...r, systemId: '1', thumb: '' })),
    game: async id => ({ id, systeme: { id: '1' }, medias: options.medias ?? [] }),
    media: async (_s, _g, media) => {
      asked.push(media);
      if (options.failOn && media.startsWith(options.failOn)) {
        const error: any = new Error('ScreenScraper daily quota exceeded');
        error.status = 430;
        throw error;
      }
      const type = media.replace(/\(.*\)$/, '');
      const size = sizes[type];
      return size ? { buffer: png(size[0], size[1]) } : null;
    },
    systemMedia: async (_s, media) => { asked.push(`system:${media}`); return { buffer: png(400, 400) }; },
    store: async () => {
      const path = `/uploads/items/item-00000000-0000-0000-0000-00000000000${stored.length}.png`;
      stored.push(path);
      return path;
    }
  };
  return { client, asked, stored };
}

const every = (type: string) => ['us', 'eu', 'jp'].map(region => ({ type, region }));
const SOR = { title: 'Streets of Rage', platform: 'Sega Mega Drive/Genesis', year: '1991', item_kind: 'game' };

test('a print that folds is stored with its geometry, in the reader\'s region', async () => {
  const { client, asked, stored } = fakeClient({ medias: [...every('box-texture'), ...every('box-2D'), ...every('box-2D-side'), ...every('box-3D')] });
  const result = await fetchBox3d(SOR, 'fr', client);
  assert.deepEqual(result, {
    box3d_source: 'texture',
    box3d_texture: stored[0],
    box3d_geometry: 'width=1061,height=680,front=484,spine=95',
    box3d_region: 'eu',
    screenscraper_id: 42
  });
  assert.deepEqual(asked, ['box-texture(eu)', 'box-2D(eu)', 'box-2D-side(eu)']);
  assert.equal(stored.length, 1);
});

test('english readers get the american print', async () => {
  const { client, asked } = fakeClient({ medias: [...every('box-texture'), ...every('box-2D'), ...every('box-2D-side')] });
  assert.equal((await fetchBox3d(SOR, 'en', client)).box3d_region, 'us');
  assert.equal(asked[0], 'box-texture(us)');
});

test('a print that does not fold falls back to the ready-made render', async () => {
  const { client, stored } = fakeClient({
    medias: [...every('box-texture'), ...every('box-2D'), ...every('box-2D-side'), ...every('box-3D')],
    sizes: { 'box-texture': [1622, 680], 'box-2D': [680, 680], 'box-2D-side': [65, 680] }
  });
  const result = await fetchBox3d(SOR, 'fr', client);
  assert.equal(result.box3d_source, 'render');
  assert.equal(result.box3d_texture, stored[0]);
  assert.equal(result.box3d_geometry, '');
  assert.equal(stored.length, 1, 'the print that did not fold is not kept');
});

test('no match: generated, nothing stored', async () => {
  const { client, stored } = fakeClient({ results: [{ id: 9, title: 'Columns', year: 1990 }] });
  assert.deepEqual(await fetchBox3d(SOR, 'fr', client), { box3d_source: 'generated', box3d_texture: '', box3d_geometry: '', box3d_region: '' });
  assert.equal(stored.length, 0);
});

test('a platform ScreenScraper does not know: generated without a search', async () => {
  const { client } = fakeClient();
  assert.equal((await fetchBox3d({ ...SOR, platform: 'other' }, 'fr', client)).box3d_source, 'generated');
});

test('a console gets its system\'s box, without a game search', async () => {
  const { client, asked } = fakeClient({ consoleBoxes: ['BoitierConsole3D(us)', 'BoitierConsole3D(eu)'] });
  const result = await fetchBox3d({ title: 'Sega Mega Drive', item_kind: 'console' }, 'fr', client);
  assert.equal(result.box3d_source, 'render');
  assert.equal(result.box3d_region, 'eu');
  assert.deepEqual(asked, ['system:BoitierConsole3D(eu)']);
});

test('a refusal from ScreenScraper is thrown to the caller, nothing stored', async () => {
  const { client, stored } = fakeClient({ medias: [...every('box-texture'), ...every('box-2D'), ...every('box-2D-side')], failOn: 'box-2D' });
  await assert.rejects(fetchBox3d(SOR, 'fr', client), (err: any) => err.status === 430);
  assert.equal(stored.length, 0);
});

test('the 3D print counts among an item\'s managed images', () => {
  const cover = '/uploads/items/item-11111111-1111-1111-1111-111111111111.jpg';
  const print = '/uploads/items/item-22222222-2222-2222-2222-222222222222.jpg';
  assert.deepEqual(managedItemImagesFrom({ cover_image: cover, box3d_texture: print }).sort(), [cover, print].sort());
});

test('the image sweep keeps a 3D print an item still shows', async () => {
  const { db } = await import('../core/db');
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { deleteUnusedManagedItemImages, ITEM_IMAGES_DIR } = await import('../core/itemImageStorage');
  const print = '/uploads/items/item-33333333-3333-3333-3333-333333333333.jpg';
  const file = path.join(ITEM_IMAGES_DIR, path.basename(print));
  const original = { items: db.items.find, collections: db.collections.find, settings: db.settings.find };
  // Answers like the store would: the item comes back only to a query that asks about the print's field.
  (db.items as any).find = async (filter: any, options: any) =>
    (JSON.stringify(filter).includes('box3d_texture') && options?.fields?.includes('box3d_texture') ? [{ box3d_texture: print }] : []);
  (db.collections as any).find = async () => [];
  (db.settings as any).find = async () => [];
  await fs.mkdir(ITEM_IMAGES_DIR, { recursive: true });
  await fs.writeFile(file, 'x');
  try {
    assert.equal(await deleteUnusedManagedItemImages([print]), 0);
    await fs.access(file);
  } finally {
    (db.items as any).find = original.items;
    (db.collections as any).find = original.collections;
    (db.settings as any).find = original.settings;
    await fs.rm(file, { force: true });
  }
});
