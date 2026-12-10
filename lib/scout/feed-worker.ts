export type OffThreadParseResult = {
  foundRoot: boolean;
  entries: Record<string, unknown>[];
  engine: 'android-native' | 'web-worker';
};

/**
 * Pure Web / Node-safe off-thread feed XML parser.
 * - On Web browsers: runs XML tokenization and entry extraction in a real Web Worker
 *   completely off the main thread.
 * - In Node (tests / SSR): returns null so parseFeedAsync uses the deterministic JS parser.
 * - On Android/iOS native: Metro resolves `feed-worker.native.ts` which calls the Kotlin
 *   XmlPullParser background thread pool.
 */
const WORKER_SOURCE = `
function parseAttrs(attrStr) {
  const out = {};
  const re = /([^\\s=/'"<>]+)\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))/g;
  let m;
  while ((m = re.exec(attrStr))) {
    out['@_' + m[1]] = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] || ''));
  }
  return out;
}

function unwrapCdata(text) {
  if (!text) return '';
  return text.replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, '$1').trim();
}

function extractTagBlocks(block, tagNames) {
  const out = [];
  for (const name of tagNames) {
    const escaped = name.replace(/:/g, '\\\\:');
    const paired = new RegExp('<' + escaped + '\\\\b([^>]*)>([\\\\s\\\\S]*?)<\\\\/' + escaped + '\\\\s*>', 'gi');
    let m;
    while ((m = paired.exec(block))) {
      out.push({ attrs: parseAttrs(m[1] || ''), text: unwrapCdata(m[2] || '') });
    }
    const selfClosing = new RegExp('<' + escaped + '\\\\b([^>]*)\\\\/>', 'gi');
    while ((m = selfClosing.exec(block))) {
      out.push({ attrs: parseAttrs(m[1] || ''), text: '' });
    }
  }
  return out;
}

function firstText(block, tagNames) {
  for (const name of tagNames) {
    const escaped = name.replace(/:/g, '\\\\:');
    const re = new RegExp('<' + escaped + '\\\\b[^>]*>([\\\\s\\\\S]*?)<\\\\/' + escaped + '\\\\s*>', 'i');
    const m = block.match(re);
    if (m && m[1]) {
      const val = unwrapCdata(m[1]);
      if (val) return val;
    }
  }
  return '';
}

function parseEntryBlock(block) {
  const obj = {};
  const title = firstText(block, ['title', 'atom:title', 'dc:title', 'media:title']);
  if (title) obj.title = title;

  const desc = firstText(block, ['description', 'summary', 'atom:summary', 'subtitle', 'dc:description', 'itunes:summary', 'media:description']);
  if (desc) obj.description = desc;

  const body = firstText(block, ['content:encoded', 'content', 'atom:content']);
  if (body) obj['content:encoded'] = body;

  const pubDate = firstText(block, ['pubDate', 'published', 'atom:published', 'dc:date', 'updated', 'atom:updated', 'dcterms:created', 'date']);
  if (pubDate) obj.pubDate = pubDate;

  const guid = firstText(block, ['guid', 'id']);
  if (guid) obj.guid = guid;

  const ytVideoId = firstText(block, ['yt:videoId']);
  if (ytVideoId) obj['yt:videoId'] = ytVideoId;

  const origLink = firstText(block, ['feedburner:origLink']);
  if (origLink) obj['feedburner:origLink'] = origLink;

  const links = extractTagBlocks(block, ['link', 'atom:link']).map((x) => {
    const o = Object.assign({}, x.attrs);
    if (x.text) o['#text'] = x.text;
    return o;
  });
  if (links.length) obj.link = links;

  const enclosures = extractTagBlocks(block, ['enclosure']).map((x) => x.attrs);
  if (enclosures.length) obj.enclosure = enclosures;

  const mediaContents = extractTagBlocks(block, ['media:content']).map((x) => x.attrs);
  if (mediaContents.length) obj['media:content'] = mediaContents;

  const mediaThumbs = extractTagBlocks(block, ['media:thumbnail']).map((x) => x.attrs);
  if (mediaThumbs.length) obj['media:thumbnail'] = mediaThumbs;

  const credits = extractTagBlocks(block, ['media:credit']).map((x) => x.text).filter(Boolean);
  if (credits.length) obj['media:credit'] = credits;

  const categories = extractTagBlocks(block, ['category', 'dc:subject']).map((x) => {
    const o = Object.assign({}, x.attrs);
    if (x.text) o['#text'] = x.text;
    return o;
  });
  if (categories.length) obj.category = categories;

  const itunesImages = extractTagBlocks(block, ['itunes:image']).map((x) => x.attrs);
  if (itunesImages.length) obj['itunes:image'] = itunesImages[0];

  return obj;
}

self.onmessage = function (event) {
  const { id, rawXml, maxEntries } = event.data;
  try {
    const hasRoot = /<(?:rss|feed|atom:feed|rdf:rdf|channel)\\b/i.test(rawXml);
    if (!hasRoot) {
      self.postMessage({ id, ok: false, error: 'Not an RSS or Atom feed' });
      return;
    }
    const entries = [];
    const blockRe = /<(item|entry)\\b[^>]*>([\\s\\S]*?)<\\/\\1\\s*>/gi;
    let m;
    while ((m = blockRe.exec(rawXml)) && entries.length < maxEntries) {
      entries.push(parseEntryBlock(m[2] || ''));
    }
    self.postMessage({ id, ok: true, foundRoot: true, entries });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
`;

type PendingWorkerRequest = {
  resolve: (value: OffThreadParseResult | null) => void;
  reject: (err: unknown) => void;
};

let workerInstance: Worker | null = null;
let workerUnavailable = false;
let requestCounter = 1;
const pendingRequests = new Map<number, PendingWorkerRequest>();

function getWebWorker(): Worker | null {
  if (workerUnavailable) return null;
  if (workerInstance) return workerInstance;
  if (
    typeof window === 'undefined' ||
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    workerUnavailable = true;
    return null;
  }
  try {
    const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    worker.addEventListener(
      'message',
      (
        event: MessageEvent<{
          id: number;
          ok: boolean;
          foundRoot?: boolean;
          entries?: Record<string, unknown>[];
        }>,
      ) => {
        const data = event.data;
        const req = pendingRequests.get(data.id);
        if (!req) return;
        pendingRequests.delete(data.id);
        if (data.ok && data.foundRoot && Array.isArray(data.entries)) {
          req.resolve({
            foundRoot: true,
            entries: data.entries,
            engine: 'web-worker',
          });
        } else {
          req.resolve(null);
        }
      },
    );
    worker.addEventListener('error', () => {
      for (const req of pendingRequests.values()) {
        req.resolve(null);
      }
      pendingRequests.clear();
      worker.terminate();
      workerInstance = null;
      workerUnavailable = true;
    });
    workerInstance = worker;
    return worker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

export function hasOffThreadFeedParser(): boolean {
  return getWebWorker() !== null;
}

export async function parseFeedXmlOffThread(
  rawXml: string,
  maxEntries: number,
  signal?: AbortSignal,
): Promise<OffThreadParseResult | null> {
  if (signal?.aborted) throw new Error('Aborted');
  const worker = getWebWorker();
  if (!worker) return null;

  return new Promise<OffThreadParseResult | null>((resolve, reject) => {
    const id = requestCounter++;
    const onAbort = () => {
      if (pendingRequests.delete(id)) {
        reject(new Error('Aborted'));
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pendingRequests.set(id, {
      resolve: (val) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });
    worker.postMessage({ id, rawXml, maxEntries }, []);
  });
}
