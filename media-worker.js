'use strict';
importScripts('media-cdn.js');

// Cache independent byte ranges so a seek or early Start can use a partial download.
const mediaCache = 'gtgta-video-parts-v2';
const retiredCaches = ['gtgta-video-parts-v1'];
const partSize = 4 * 1024 * 1024;
const partsPerBatch = 24; // Each batch spans up to two 48 MiB server parts.
const assetRoot = new URL('assets/', self.registration.scope).href;
const supportedFile = /^(?:downloading|title|studio|opening|wasted)(?:-(?:720|1440|2160))?\.mp4$/;
const descriptions = new Map();
const inFlight = new Map();
const plans = new Map();
const cdn = typeof GTGTA_MEDIA_CDN === 'object' ? GTGTA_MEDIA_CDN : null;
const directSources = new Map(Object.values(cdn?.films ?? {}).map(film => [new URL(film.path, self.location.origin).href, film]));
let storageFull = false;
class NativeTransfer extends Error {}

function isClip(url) {
  return directSources.has(url) || (url.startsWith(assetRoot) && supportedFile.test(url.slice(assetRoot.length).split('?')[0]));
}

function cacheKey(url, parameter) {
  return url + (url.includes('?') ? '&' : '?') + parameter;
}

async function describe(url) {
  const direct = directSources.get(url);
  if (direct) {
    return {url, length:direct.size, version:direct.etag, segments:direct.segments,
      cacheURL:new URL(direct.legacy,self.registration.scope).href};
  }
  let cache;
  try { cache = await caches.open(mediaCache); }
  catch { throw new NativeTransfer('Media storage unavailable'); }
  const key = cacheKey(url,'media-info');
  let response;
  try {
    response = await fetch(url, {method:'HEAD', cache:'no-cache'});
  } catch (error) {
    const previous = await cache.match(key);
    if (previous) return previous.json();
    throw error;
  }
  const length = Number(response.headers.get('Content-Length'));
  if (response.status === 405 || response.status === 501) throw new NativeTransfer('HEAD unavailable');
  if (!response.ok) throw Error('Video metadata unavailable');
  if (!Number.isSafeInteger(length) || length <= 0) throw new NativeTransfer('Unknown video length');
  const version = response.headers.get('ETag') || response.headers.get('Last-Modified');
  if (!version || response.headers.get('Accept-Ranges')?.toLowerCase() !== 'bytes') throw new NativeTransfer('Use native video transfer');
  const info = {url, length, version};
  await cache.put(key, new Response(JSON.stringify(info)));
  return info;
}

function videoInfo(url) {
  if (!descriptions.has(url)) {
    descriptions.set(url, describe(url).catch(error => {
      descriptions.delete(url);
      throw error;
    }));
  }
  return descriptions.get(url);
}

function mediaPart(info, index) {
  const key = cacheKey(info.cacheURL || info.url,'media-part=' + index);
  const start = index * partSize;
  return {index, key, jobKey:key + ' ' + info.version, start, end:Math.min(start + partSize,info.length) - 1};
}

async function savedPart(cache, info, part) {
  const saved = await cache.match(part.key);
  return saved?.headers.get('X-Source-Version') === info.version ? saved : null;
}

async function openRange(info,start,end,priority) {
  const direct = directSources.has(info.url);
  const segment = info.segments?.length ? Math.floor(start / cdn.segmentSize) : -1;
  const offset = segment < 0 ? 0 : segment * cdn.segmentSize;
  const length = segment < 0 ? info.length : Math.min(cdn.segmentSize,info.length - offset);
  const url = segment < 0 ? info.url : cdn.origin + info.segments[segment];
  const wholeObject = direct && start === offset && end === offset + length - 1;
  const headers = {};
  if (!wholeObject) headers.Range = 'bytes=' + (start - offset) + '-' + (end - offset);
  if (!direct && !info.version.startsWith('W/')) headers['If-Range'] = info.version;
  const response = await fetch(url,{headers,cache:direct ? 'default' : 'no-store',priority});
  const version = !direct && (response.headers.get('ETag') || response.headers.get('Last-Modified'));
  // Content-Range is not CORS-safelisted, so cross-origin hosts hide it from
  // fetch(). Content-Length is safelisted and is enough to verify the range.
  const complete = wholeObject ? response.status === 200
    : response.status === 206 &&
      response.headers.get('Content-Length') === String(end - start + 1);
  if (!complete || (version && version !== info.version)) {
    await response.body?.cancel();
    descriptions.delete(info.url);
    if (!direct && response.status === 200) throw new NativeTransfer('Server returned the complete video');
    throw Error('Video changed or byte range unavailable');
  }
  return response;
}

async function fetchParts(info, parts, cache, priority, canContinue, progress) {
  const {start} = parts[0];
  const {end} = parts[parts.length - 1];
  const response = await openRange(info,start,end,priority);

  // Share and cache each 4 MiB part as soon as it arrives, even inside a larger transfer.
  const reader = response.body.getReader();
  let chunk = new Uint8Array(), offset = 0;
  try {
    for (const part of parts) {
      if (!canContinue()) throw Error('Media preload ended');
      const bytes = new Uint8Array(part.end - part.start + 1);
      for (let written = 0; written < bytes.length;) {
        if (offset === chunk.length) {
          const {value, done} = await reader.read();
          if (done) throw Error('Incomplete video range');
          chunk = value;
          offset = 0;
        }
        const count = Math.min(chunk.length - offset, bytes.length - written);
        bytes.set(chunk.subarray(offset,offset + count),written);
        written += count;
        offset += count;
      }
      if (part.end === end && (offset !== chunk.length || !(await reader.read()).done)) {
        throw Error('Unexpected data after video range');
      }
      if (!storageFull) {
        try { await cache.put(part.key, new Response(bytes, {headers:{'X-Source-Version':info.version}})); }
        catch { storageFull = true; }
      }
      progress.nextIndex = part.index + 1;
      part.finish(null,bytes.buffer);
      part.finish = null;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function startTransfer(info, parts, cache, priority, canContinue = () => true) {
  const progress = {nextIndex:parts[0].index};
  const pending = parts.map(part => {
    let resolve, reject;
    const promise = new Promise((accept,fail) => { resolve = accept; reject = fail; });
    // A failed preload may have no playback consumer for some parts.
    promise.catch(() => {});
    const job = {promise,progress};
    inFlight.set(part.jobKey,job);
    return {...part,finish(error,bytes) {
      if (inFlight.get(part.jobKey) === job) inFlight.delete(part.jobKey);
      if (error) reject(error);
      else resolve(bytes);
    }};
  });
  return fetchParts(info,pending,cache,priority,canContinue,progress).catch(error => {
    for (const part of pending) part.finish?.(error);
    throw error;
  });
}

async function getPart(info, index, warmOnly = false) {
  const cache = await caches.open(mediaCache);
  const part = mediaPart(info,index);
  const saved = await savedPart(cache,info,part);
  if (saved) return warmOnly ? null : saved.arrayBuffer();
  const active = inFlight.get(part.jobKey);
  // A seek well ahead of the preload can fetch its part immediately.
  if (active && (warmOnly || index <= active.progress.nextIndex + 1)) {
    try { return await active.promise; }
    catch (error) { if (error instanceof NativeTransfer) throw error; }
    const retry = inFlight.get(part.jobKey);
    if (retry) return retry.promise;
  }
  const complete = startTransfer(info,[part],cache,warmOnly ? 'low' : 'high');
  const ready = inFlight.get(part.jobKey).promise;
  await complete;
  return ready;
}

async function warmBatch(info, first, end, priority, canContinue) {
  const cache = await caches.open(mediaCache);
  const parts = Array.from({length:end-first},(_,offset) => mediaPart(info,first+offset));
  const saved = await Promise.all(parts.map(part => savedPart(cache,info,part).then(Boolean)));
  for (let offset = 0; offset < parts.length && canContinue();) {
    if (saved[offset]) { offset++; continue; }
    if (inFlight.has(parts[offset].jobKey)) {
      await getPart(info,parts[offset++].index,true);
      continue;
    }
    let next = offset + 1;
    while (next < parts.length && !saved[next] && !inFlight.has(parts[next].jobKey)) next++;
    const missing = parts.slice(offset,next);
    try { await startTransfer(info,missing,cache,priority,canContinue); }
    catch (error) {
      if (error instanceof NativeTransfer || missing.length === 1) throw error;
      // Keep the completed parts and resume with ordinary ranges after an interrupted batch.
      for (const part of missing) {
        if (!canContinue()) return;
        await getPart(info,part.index,true);
      }
    }
    offset = next;
  }
}

function requestedRange(header, length) {
  if (!header) return {start:0, end:length - 1};
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0,length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
  return start <= end && start < length ? {start,end} : null;
}

async function videoResponse(request) {
  const info = await videoInfo(request.url);
  const header = request.headers.get('Range');
  const range = requestedRange(header,info.length);
  if (!range) return fetch(request);
  const headers = {'Content-Type':'video/mp4', 'Accept-Ranges':'bytes', 'Content-Length':String(range.end-range.start+1)};
  if (header) headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + info.length;

  let cursor = range.start;
  let canceled = false;
  // Start the first read before sending headers so ordinary streaming can recover from a failed cache lookup.
  let first = await getPart(info,Math.floor(cursor / partSize));
  const stream = new ReadableStream({
    async pull(controller) {
      const index = Math.floor(cursor / partSize);
      const bytes = first || await getPart(info,index);
      first = null;
      if (canceled) return;
      const offset = cursor - index * partSize;
      const count = Math.min(bytes.byteLength - offset, range.end - cursor + 1);
      controller.enqueue(new Uint8Array(bytes,offset,count));
      cursor += count;
      if (cursor > range.end) controller.close();
    },
    cancel() { canceled = true; first = null; }
  });
  return new Response(stream,{headers,status:header ? 206 : 200});
}

async function warmVideos(urls, priority, canContinue) {
  for (const url of urls) {
    if (!canContinue()) return;
    try {
      // A new loading screen can encounter a replaced movie under the same name.
      descriptions.delete(url);
      const info = await videoInfo(url);
      const partCount = Math.ceil(info.length / partSize);
      const batchSize = info.segments?.length ? cdn.segmentSize / partSize : partsPerBatch;
      for (let index = 0; index < partCount; index += batchSize) {
        if (!canContinue()) return;
        await warmBatch(info,index,Math.min(index + batchSize,partCount),priority,canContinue);
      }
    } catch (error) {
      // Hosts without range support can still warm their ordinary HTTP cache.
      if (!canContinue()) return;
      if (!(error instanceof NativeTransfer)) continue;
      try {
        const response = await fetch(url,{priority,cache:'force-cache'});
        if (response.ok) await response.body?.pipeTo(new WritableStream());
      } catch { /* Playback retries using the native URL. */ }
    }
  }
}

async function warm(client, urls) {
  const plan = {};
  plans.set(client,plan);
  const canContinue = () => plans.get(client) === plan && !storageFull;
  // The visible loading clip can share larger transfers with the player from the start.
  const loading = urls.filter(url => (directSources.get(url)?.legacy || url).includes('/media/downloading'));
  const upcoming = urls.filter(url => !loading.includes(url));
  try {
    await Promise.all([warmVideos(loading,'high',canContinue),warmVideos(upcoming,'low',canContinue)]);
  } finally {
    if (plans.get(client) === plan) plans.delete(client);
  }
}

self.addEventListener('install',event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event => event.waitUntil((async () => {
  await Promise.all(retiredCaches.map(name => caches.delete(name).catch(() => false)));
  await self.clients.claim();
})()));
self.addEventListener('message',event => {
  if (event.data?.type !== 'warm-videos' || !Array.isArray(event.data.urls) || !event.source) return;
  event.waitUntil(warm(event.source.id,event.data.urls.filter(url => typeof url === 'string' && isClip(url))));
});
self.addEventListener('fetch',event => {
  if (event.request.method === 'GET' && isClip(event.request.url)) {
    event.respondWith(videoResponse(event.request).catch(() => fetch(event.request)));
  }
});
