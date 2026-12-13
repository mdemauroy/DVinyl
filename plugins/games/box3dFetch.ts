import {
  fetchScreenScraperMedia, fetchScreenScraperSystemMedia, regionPriorities, screenScraperGame,
  screenScraperSearch, screenScraperSystem, systemIdForPlatform, ScreenScraperCandidate, ScreenScraperSystem
} from './screenscraper';
import { storeItemImage } from '../../core/itemImageStorage';
import { foldGeometry, formatGeometry, imageDimensions, pickMatch } from './box3d';

/**
 * Fetching the 3D box of one game or console from ScreenScraper (#272), for the box the
 * pages draw (box3d.ts). Runs on the server only: every ScreenScraper address carries
 * the developer password, so only the stored copies ever reach a page.
 */

type Image = { buffer: Buffer; contentType?: string } | null;

/** What fetching needs from ScreenScraper and the uploads: the real ones, or a test's fakes. */
export interface Box3dClient {
  systemId(platform: string): Promise<string>;
  system(systemId: string): Promise<ScreenScraperSystem | null>;
  search(title: string, systemId: string, language: string): Promise<ScreenScraperCandidate[]>;
  game(gameId: number): Promise<any | null>;
  media(systemId: string, gameId: string, media: string, maxWidth: number): Promise<Image>;
  systemMedia(systemId: string, media: string, maxWidth: number): Promise<Image>;
  store(buffer: Buffer): Promise<string>;
}

export const screenScraperClient: Box3dClient = {
  systemId: platform => systemIdForPlatform(platform),
  system: systemId => screenScraperSystem(systemId),
  search: (title, systemId, language) => screenScraperSearch(title, systemId, language),
  game: gameId => screenScraperGame(gameId),
  media: (systemId, gameId, media, maxWidth) => fetchScreenScraperMedia(systemId, gameId, media, maxWidth),
  systemMedia: (systemId, media, maxWidth) => fetchScreenScraperSystemMedia(systemId, media, maxWidth),
  store: buffer => storeItemImage(buffer)
};

// Wide enough to read the back of a box at full screen, small enough to stay well under
// the upload cap as a JPEG.
const TEXTURE_MAX_WIDTH = 1600;
const RENDER_MAX_WIDTH = 600;
// The front and the spine are only asked for to measure them.
const MEASURE_MAX_WIDTH = 200;

/** Every field a lookup writes, so a new answer never leaves an old one's parts behind. */
function fields(source: string, parts: { texture?: string; geometry?: string; region?: string; ssId?: number } = {}) {
  return {
    box3d_source: source,
    box3d_texture: parts.texture || '',
    box3d_geometry: parts.geometry || '',
    box3d_region: parts.region || '',
    ...(parts.ssId ? { screenscraper_id: parts.ssId } : {})
  };
}

/** The game's media of one type in the first region of the reader's order, as `type(region)`. */
function mediaIn(medias: any[], type: string, regions: string[], prefer?: string): { name: string; region: string } | null {
  const ofType = medias.filter(m => m && m.type === type);
  if (ofType.length === 0) return null;
  const order = prefer ? [prefer, ...regions] : regions;
  const media = order.map(r => ofType.find(m => m.region === r)).find(Boolean) || ofType[0];
  return { name: media.region ? `${media.type}(${media.region})` : media.type, region: media.region || '' };
}

/** The 3D box of a game already identified on ScreenScraper. */
export async function fetchBox3dFor(
  item: any,
  ssGameId: number,
  language: string,
  client: Box3dClient = screenScraperClient
): Promise<Record<string, any>> {
  const game = await client.game(ssGameId);
  const systemId = String(game?.systeme?.id ?? game?.systemeid ?? '');
  const medias: any[] = Array.isArray(game?.medias) ? game.medias : [];
  if (!game || !/^\d+$/.test(systemId)) return fields('generated');
  const regions = regionPriorities(language);
  const gameId = String(ssGameId);

  const texture = mediaIn(medias, 'box-texture', regions);
  if (texture) {
    const front = mediaIn(medias, 'box-2D', regions, texture.region);
    const side = mediaIn(medias, 'box-2D-side', regions, texture.region);
    const print = await client.media(systemId, gameId, texture.name, TEXTURE_MAX_WIDTH);
    const frontImage = front && await client.media(systemId, gameId, front.name, MEASURE_MAX_WIDTH);
    const sideImage = side && await client.media(systemId, gameId, side.name, MEASURE_MAX_WIDTH);
    const sizes = [print, frontImage, sideImage].map(image => (image ? imageDimensions(image.buffer) : null));
    const geometry = sizes.every(Boolean) ? foldGeometry(sizes[0]!, sizes[1]!, sizes[2]!) : null;
    if (print && geometry) {
      const stored = await client.store(print.buffer);
      return fields('texture', { texture: stored, geometry: formatGeometry(geometry), region: texture.region, ssId: ssGameId });
    }
  }

  // A print that does not fold, or none: the box ScreenScraper already drew, still.
  const render = mediaIn(medias, 'box-3D', regions, texture?.region);
  if (render) {
    const image = await client.media(systemId, gameId, render.name, RENDER_MAX_WIDTH);
    if (image) {
      const stored = await client.store(image.buffer);
      return fields('render', { texture: stored, region: render.region, ssId: ssGameId });
    }
  }
  return fields('generated', { ssId: ssGameId });
}

/** A console: its system's own box, the same for every model of it. */
async function fetchConsoleBox(item: any, language: string, client: Box3dClient): Promise<Record<string, any>> {
  const systemId = (await client.systemId(String(item.title || ''))) || (await client.systemId(String(item.platform || '')));
  const system = systemId ? await client.system(systemId) : null;
  const boxes = system?.consoleBoxes || [];
  if (boxes.length === 0) return fields('generated');
  const regionOf = (name: string) => (name.match(/\(([a-z]+)\)$/) || [])[1] || '';
  const name = regionPriorities(language).map(r => boxes.find(b => regionOf(b) === r)).find(Boolean) || boxes[0]!;
  const image = await client.systemMedia(systemId, name, RENDER_MAX_WIDTH);
  if (!image) return fields('generated');
  return fields('render', { texture: await client.store(image.buffer), region: regionOf(name) });
}

/**
 * Looks a game or a console up on ScreenScraper and returns the fields to write.
 * Throws what ScreenScraper refuses with (quota, threads, credentials): whoever runs
 * the lookup decides whether that is worth another try later.
 */
export async function fetchBox3d(
  item: any,
  language: string,
  client: Box3dClient = screenScraperClient
): Promise<Record<string, any>> {
  if (item?.item_kind === 'console') return fetchConsoleBox(item, language, client);

  const systemId = await client.systemId(String(item?.platform || ''));
  if (!systemId || !item?.title) return fields('generated');
  const results = await client.search(String(item.title), systemId, language);
  const year = parseInt(String(item.year || ''), 10);
  const match = pickMatch(results, String(item.title), Number.isFinite(year) ? year : undefined);
  if (!match) return fields('generated');
  return fetchBox3dFor(item, match, language, client);
}
