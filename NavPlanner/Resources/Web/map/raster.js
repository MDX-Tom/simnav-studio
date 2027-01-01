export const ASYNC_CACHED_TILE_REQUEST_TIMEOUT_MS = 6500;
const ASYNC_CACHED_TILE_RETRY_DELAYS_MS = [120, 260, 520, 1000, 1800, 3200, 5200, 8000];
/**
 * 功能：为正清晰度 Offset 保留源瓦片中实际可供当前屏幕使用的像素。
 * 输入：layer 为当前在线瓦片层。
 * 输出：Canvas backing store 相对 Leaflet CSS tileSize 的倍率。
 *
 * Leaflet 的 zoomOffset=+1 会把 256px 源瓦片显示为 128 CSS px。旧实现同时把
 * Canvas backing store 缩到 128px，导致源图先损失一半像素，再由 Retina 屏放大。
 * 这里最多保留源瓦片所含的像素密度，同时不超过设备 DPR；不改变瓦片坐标或请求。
 */
function asyncCachedTileCanvasPixelRatio(layer) {
  const zoomOffset = Number(layer.options.zoomOffset || 0);
  if (zoomOffset < 0) {
    // Negative zoomOffset enlarges a 256px source tile in CSS (e.g. 512px at -1).
    // Clamp the Canvas backing store to 256x256 so CSS upscales and saves 75% VRAM.
    const tileSize = layer.getTileSize();
    const maxCssSide = Math.max(1, tileSize.x, tileSize.y);
    return Math.min(1, 256 / maxCssSide);
  }
  if (zoomOffset === 0) {
    return 1;
  }
  const sourcePixelRatio = Math.pow(2, zoomOffset);
  const devicePixelRatio = Math.max(1, Number(window.devicePixelRatio) || 1);
  return Math.max(1, Math.min(sourcePixelRatio, devicePixelRatio));
}

const MAX_LOCAL_REQUESTS = 14;
const PREVIOUS_GRID_BYTES = 20 * 1024 * 1024;

// Use the same projected level origins as the live Leaflet grid. A parent or
// child remains behind the replacement until every pixel it covers has a new
// tile. In particular we never stretch a stationary screenshot over a new area.
function isDrawable(tile) {
  return !tile._plannerCancelled && ["ready", "fallback"].includes(tile.dataset.plannerCacheState);
}

export function tileCoverage(layer) {
  if (!layer?._map) return { readyRatio: 0, sharpRatio: 0 };
  const view = layer._map.getContainer().getBoundingClientRect();
  let area = 0;
  let ready = 0;
  let sharp = 0;
  for (const { coords, el } of Object.values(layer._tiles)) {
    if (coords.z !== layer._tileZoom) continue;
    const rect = el.getBoundingClientRect();
    const width = Math.min(rect.right, view.right) - Math.max(rect.left, view.left);
    const height = Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top);
    if (width <= 0 || height <= 0) continue;
    area += width * height;
    if (isDrawable(el)) ready += width * height;
    if (el.dataset.plannerCacheState === "ready") sharp += width * height;
  }
  return { readyRatio: ready / (area || 1), sharpRatio: sharp / (area || 1) };
}

function drainRequests(layer) {
  while (layer._map && !document.hidden && layer.requests.size && layer.activeRequests < layer.requestLimit) {
    const tile = layer.requests.values().next().value;
    layer.requests.delete(tile);
    if (tile._plannerCancelled || tile._plannerDone) continue;
    layer.activeRequests++;
    const release = () => {
      layer.activeRequests--;
      drainRequests(layer);
    };
    tile._plannerRequestTile().finally(() => {
      // Warm WebKit grids can decode a whole screen in one run-loop turn.
      // Spread GPU uploads across frames, but let misses queue immediately.
      if (layer.paceUploads && tile._plannerDone && !tile._plannerCancelled && !document.hidden) {
        requestAnimationFrame(release);
      } else {
        release();
      }
    });
  }
}

function enqueue(layer, tile) {
  if (tile._plannerCancelled || tile._plannerDone || tile._plannerAbortController || tile._plannerCopyPending
      || tile._plannerRetryTimer || tile._plannerSuspended || document.hidden
      || (navigator.onLine === false && tile._plannerAttempt > 0)) return;
  layer.requests.add(tile);
  drainRequests(layer);
}

// A cold screen can have dozens of independent, coalesced downloads. Ask the
// shared cache which visible slots have improved in one small request. Never
// cancel the ordinary backoff until a better level is actually available.
function scheduleReadiness(layer, delay) {
  if (!layer.options.readinessURL || layer.readinessTimer || layer.readinessController
      || !layer._map || document.hidden || navigator.onLine === false) return;
  layer.readinessTimer = setTimeout(() => checkReadiness(layer), delay);
}

async function checkReadiness(layer) {
  layer.readinessTimer = 0;
  if (!layer._map || document.hidden || navigator.onLine === false) return;
  const now = performance.now();
  const waiting = Object.values(layer._tiles).map(entry => entry.el).filter(tile =>
    tile._plannerVisible && tile._plannerRetryTimer && tile._plannerWatchUntil > now);
  if (!waiting.length) return;
  const offset = layer.readinessOffset % waiting.length;
  const batch = waiting.slice(offset, offset + 96);
  layer.readinessOffset = offset + batch.length === waiting.length ? 0 : offset + batch.length;
  const keys = batch.map(tile => tile._plannerCoordinate).join(";");
  const controller = new AbortController();
  layer.readinessController = controller;
  const timeout = setTimeout(() => controller.abort(), 1200);
  let improved = false;
  let failed = false;
  try {
    const response = await fetch(`${layer.options.readinessURL}&tiles=${keys}`, {
      cache: "no-store", signal: controller.signal,
    });
    if (!response.ok) {
      failed = true;
      return;
    }
    const { levels } = await response.json();
    if (!Array.isArray(levels) || levels.length !== batch.length || controller.signal.aborted) {
      failed = true;
      return;
    }
    for (const [index, tile] of batch.entries()) {
      if (!tile._plannerVisible || !tile._plannerRetryTimer || tile._plannerCancelled) continue;
      const level = levels[index];
      const currentFallback = Number.parseInt(tile.dataset.plannerFallbackLevels || "", 10);
      const isBetterFallback = Number.isFinite(level) && level > 0
        && (!Number.isFinite(currentFallback) || level < currentFallback);
      if (level !== 0 && !isBetterFallback) continue;
      clearTimeout(tile._plannerRetryTimer);
      tile._plannerRetryTimer = 0;
      enqueue(layer, tile);
      improved = true;
    }
  } catch {
    // A disconnected transport or an older core still uses the retry timer.
    failed = true;
  } finally {
    clearTimeout(timeout);
    if (layer.readinessController === controller) layer.readinessController = null;
    if (layer._map && !document.hidden && navigator.onLine !== false) {
      const afterNow = performance.now();
      const stillWaiting = Object.values(layer._tiles).some(({ el }) =>
        el._plannerVisible && el._plannerRetryTimer && el._plannerWatchUntil > afterNow);
      if (stillWaiting) {
        layer.readinessDelay = improved
          ? 32
          : failed
            ? Math.min(480, Math.max(160, layer.readinessDelay * 2))
            : Math.min(160, layer.readinessDelay + 16);
        scheduleReadiness(layer, layer.readinessDelay);
      }
    }
  }
}

function retry(layer, tile, response) {
  if (tile._plannerCancelled || tile._plannerDone) return;
  const attempt = tile._plannerAttempt++;
  const advised = Number(response?.headers.get("X-Map-Retry-After-Ms"))
    || Number(response?.headers.get("Retry-After")) * 1000;
  const status = response?.headers.get("X-Map-Fallback-Target-State") || response?.headers.get("X-Map-Cache");
  if (attempt >= 12 || (status === "MISS" && attempt >= 5)) {
    tile._plannerSuspended = true;
    return;
  }
  const backoff = ASYNC_CACHED_TILE_RETRY_DELAYS_MS[Math.min(attempt, ASYNC_CACHED_TILE_RETRY_DELAYS_MS.length - 1)];
  const watch = layer.options.readinessURL && (status === "QUEUED" || status === "PENDING")
    && attempt < 6 && tile._plannerVisible;
  // Keep the original first retry for the cover → detail handoff. Once
  // watching a refinement, use the per-tile timer only as a safety net.
  const recovery = watch && attempt > 0 ? 1500 : 0;
  const delay = status === "MISS" ? 8000 : Math.max(advised || 0, backoff, recovery);
  tile._plannerRetryTimer = setTimeout(() => {
    tile._plannerRetryTimer = 0;
    if (tile._plannerVisible) enqueue(layer, tile);
  }, delay * (1 + Math.random() * 0.15));
  tile._plannerWatchUntil = 0;
  if (watch) {
    tile._plannerWatchUntil = performance.now() + delay;
    if (!attempt) layer.readinessDelay = 32;
    scheduleReadiness(layer, layer.readinessDelay);
  }
}

/**
 * 功能：取消一个异步缓存瓦片的后续轮询和解码绘制。
 * 输入：tile 为 createTile 创建的 Canvas 元素。
 * 输出：无返回值；仅清理前端资源。
 */
function cancelAsyncCachedTile(tile) {
  if (!tile) {
    return;
  }
  tile._plannerCancelled = true;
  if (tile._plannerRetryTimer) {
    window.clearTimeout(tile._plannerRetryTimer);
    tile._plannerRetryTimer = 0;
  }
  if (tile._plannerAbortController) {
    tile._plannerAbortController.abort();
    tile._plannerAbortController = null;
  }
  tile._plannerRequestSerial = (tile._plannerRequestSerial || 0) + 1;
  tile._plannerRequestTile = null;
  releaseAsyncCachedTileFallback(tile);
  tile._plannerContext = null;
  tile.width = 1;
  tile.height = 1;
}

// A queued tile may leave the viewport without receiving a single image.
// Allocate the backing store only after decoding, not inside Leaflet's
// synchronous construction of a high-density grid.
function tileContext(tile) {
  if (!tile._plannerContext) {
    tile.width = tile._plannerPixelWidth;
    tile.height = tile._plannerPixelHeight;
    tile._plannerContext = tile.getContext("2d");
  }
  return tile._plannerContext;
}

/**
 * 功能：释放单个瓦片正在显示的父级模糊兜底图。
 * 输入：tile 为异步在线瓦片 Canvas 元素。
 * 输出：无返回值；清理兜底状态标记。
 */
function releaseAsyncCachedTileFallback(tile) {
  if (!tile) {
    return;
  }
  tile.classList.remove("planner-parent-fallback");
  delete tile.dataset.plannerCacheState;
  delete tile.dataset.plannerFallbackLevels;
}


/**
 * 功能：判断后端是否只返回了“已排队/下载中”的透明占位瓦片。
 * 输入：response 为 fetch 返回的 HTTP 响应。
 * 输出：排队或下载中返回 true，其它响应返回 false。
 */
function isQueuedTileResponse(response) {
  return ["QUEUED", "PENDING", "MISS"].includes(response.headers.get("X-Map-Cache"));
}

function isParentFallbackTileResponse(response) {
  return response.headers.get("X-Map-Cache") === "FALLBACK";
}

/**
 * 功能：识别后端用于表示“尚未准备好”的 1×1 PNG 占位瓦片。
 * 输入：buffer 为瓦片响应的 ArrayBuffer。
 * 输出：仅在响应是 1×1 PNG 时返回 true；在线底图真实瓦片始终大于该尺寸。
 */
function isAsyncCachedTilePlaceholderBuffer(buffer) {
  const bytes = new Uint8Array(buffer || []);
  if (bytes.length < 24
    || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47
    || bytes[4] !== 0x0d || bytes[5] !== 0x0a || bytes[6] !== 0x1a || bytes[7] !== 0x0a) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) === 1 && view.getUint32(20) === 1;
}

function supportedTileImageMimeType(buffer) {
  const bytes = new Uint8Array(buffer || []);
  if (bytes.length < 4) {
    return "";
  }
  const isPNG = bytes.length >= 20
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    && bytes[bytes.length - 12] === 0x00 && bytes[bytes.length - 11] === 0x00
    && bytes[bytes.length - 10] === 0x00 && bytes[bytes.length - 9] === 0x00
    && bytes[bytes.length - 8] === 0x49 && bytes[bytes.length - 7] === 0x45
    && bytes[bytes.length - 6] === 0x4e && bytes[bytes.length - 5] === 0x44
    && bytes[bytes.length - 4] === 0xae && bytes[bytes.length - 3] === 0x42
    && bytes[bytes.length - 2] === 0x60 && bytes[bytes.length - 1] === 0x82;
  if (isPNG) {
    return "image/png";
  }
  const isJPEG = bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!isJPEG) {
    return "";
  }
  let tailIndex = bytes.length - 1;
  while (tailIndex > 2 && (bytes[tailIndex] === 0x00 || bytes[tailIndex] === 0x0a || bytes[tailIndex] === 0x0d || bytes[tailIndex] === 0x20)) {
    tailIndex -= 1;
  }
  return tailIndex >= 3 && bytes[tailIndex - 1] === 0xff && bytes[tailIndex] === 0xd9 ? "image/jpeg" : "";
}

/**
 * 功能：把瓦片数据转换为旧 WebKit 离屏 Image 可解码的自包含地址。
 * 输入：buffer 为瓦片数据，mimeType 为已校验的 PNG 或 JPEG 类型。
 * 输出：可直接用于离屏 img.src 的 data URL。
 */
function tileBufferDataUrl(buffer, mimeType) {
  const bytes = new Uint8Array(buffer || []);
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return `data:${mimeType};base64,${window.btoa(binary)}`;
}

/**
 * 功能：把已校验的瓦片数据解码为可短期绘制的图片对象。
 * 输入：buffer 为瓦片数据，mimeType 为 PNG 或 JPEG 类型。
 * 输出：Promise，优先解析为 ImageBitmap；旧 WebKit 降级为离屏 Image。
 */
async function decodeAsyncCachedTileBuffer(buffer, mimeType) {
  if (typeof window.createImageBitmap === "function") {
    try {
      return await window.createImageBitmap(new Blob([buffer], { type: mimeType }));
    } catch (_error) {
      // Fall through to the broadly supported off-DOM image decoder.
    }
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      image.onload = null;
      image.onerror = null;
      resolve(image);
    };
    image.onerror = () => {
      image.onload = null;
      image.onerror = null;
      reject(new Error("Tile image decode failed."));
    };
    image.src = tileBufferDataUrl(buffer, mimeType);
  });
}

/**
 * 功能：解码瓦片并绘制到现有 Canvas，绘制后立即释放临时 ImageBitmap。
 * 输入：tile 为 Canvas，buffer / mimeType 为图片数据。
 * 输出：Promise<boolean>；tile 已取消时返回 false。
 */
async function drawAsyncCachedTileBuffer(tile, buffer, mimeType) {
  const image = await decodeAsyncCachedTileBuffer(buffer, mimeType);
  try {
    if (tile._plannerCancelled || tile._plannerDone) {
      return false;
    }
    const context = tileContext(tile);
    if (!context) {
      throw new Error("Tile canvas context is unavailable.");
    }
    context.clearRect(0, 0, tile.width, tile.height);
    context.imageSmoothingEnabled = true;
    context.drawImage(image, 0, 0, tile.width, tile.height);
    return true;
  } finally {
    if (typeof image.close === "function") {
      image.close();
    }
  }
}

/**
 * 功能：把祖先瓦片裁成当前子瓦片对应区域，作为真瓦片到达前的背景。
 * 输入：tile 为目标 Canvas，buffer 为祖先瓦片数据，coords 为子瓦片坐标，fallbackLevels 为相差层级。
 * 输出：Promise<boolean>；成功安装或已经存在兜底图时返回 true。
 */
async function applyAsyncCachedTileFallbackBuffer(tile, buffer, mimeType, coords, fallbackLevels = 1) {
  if (tile._plannerCancelled || tile._plannerDone) {
    return false;
  }
  const normalizedLevels = Math.max(1, Math.min(3, Number.parseInt(fallbackLevels, 10) || 1));
  const existingLevels = Number.parseInt(tile.dataset.plannerFallbackLevels || "", 10);
  if (tile.classList.contains("planner-parent-fallback")
    && Number.isFinite(existingLevels)
    && existingLevels <= normalizedLevels) {
    return true;
  }
  const image = await decodeAsyncCachedTileBuffer(buffer, mimeType);
  try {
    if (tile._plannerCancelled || tile._plannerDone) {
      return false;
    }
    const context = tileContext(tile);
    if (!context) {
      return false;
    }
    const imageWidth = Math.max(1, Number(image.width) || tile.width);
    const imageHeight = Math.max(1, Number(image.height) || tile.height);
    const divisions = Math.pow(2, normalizedLevels);
    const sourceWidth = imageWidth / divisions;
    const sourceHeight = imageHeight / divisions;
    const quadrantX = ((Number(coords.x) % divisions) + divisions) % divisions;
    const quadrantY = ((Number(coords.y) % divisions) + divisions) % divisions;
    context.clearRect(0, 0, tile.width, tile.height);
    context.imageSmoothingEnabled = true;
    context.drawImage(
      image,
      quadrantX * sourceWidth,
      quadrantY * sourceHeight,
      sourceWidth,
      sourceHeight,
      0,
      0,
      tile.width,
      tile.height,
    );
    tile.classList.add("planner-parent-fallback");
    tile.dataset.plannerCacheState = "fallback";
    tile.dataset.plannerFallbackLevels = String(normalizedLevels);
    return true;
  } finally {
    if (typeof image.close === "function") {
      image.close();
    }
  }
}

/**
 * 功能：把真实瓦片绘制到 Canvas，并在可显示后通知 Leaflet。
 * 输入：tile 为 Canvas，buffer / mimeType 为已校验数据，done 为 Leaflet 回调。
 * 输出：Promise；成功后底图原位替换父级预览。
 */
async function loadAsyncCachedTileBuffer(tile, buffer, mimeType, done) {
  try {
    if (!await drawAsyncCachedTileBuffer(tile, buffer, mimeType)) {
      return;
    }
    releaseAsyncCachedTileFallback(tile);
    tile.dataset.plannerCacheState = "ready";
    tile._plannerDone = true;
    done(null, tile);
  } catch (_error) {
    if (!tile._plannerCancelled && !tile._plannerDone) {
      tile._plannerDone = true;
      done(new Error("Tile image decode failed."), tile);
    }
  }
}

// Reuse only a live, same-layer preview with the exact provider, version
// and wrapped URL. Pending, parent and cancelled tiles are not sharp hits.
// Keeping the promise on its source avoids a second cache or unload policy.
function worldPreviewRequest(layer, tile, url, request, done) {
  tile._plannerPreviewURL = url;
  return async () => {
    const source = Object.values(layer._tiles).find(({ el }) => el !== tile && !el._plannerCancelled
      && el._plannerPreviewURL === url && (el._plannerDrawing || el.dataset.plannerCacheState === 'ready'))?.el;
    if (source) {
      tile._plannerCopyPending = true;
      let copied = false;
      try {
        // Even a warm hit must let Leaflet register the new slot first.
        await source._plannerDrawing;
        if (tile._plannerCancelled || tile._plannerDone) return;
        if (!source._plannerCancelled && source.dataset.plannerCacheState === 'ready') {
          tileContext(tile).drawImage(source, 0, 0);
          copied = true;
        }
      } catch {
        // An unavailable canvas must not strand a waiting slot. Fall
        // through to the normal decoder, cancellation and retry path.
      } finally {
        tile._plannerCopyPending = false;
      }
      if (copied) {
        tile.dataset.plannerCacheState = 'ready';
        tile._plannerDone = true;
        done(null, tile);
        return;
      }
    }
    tile._plannerDrawing = request().finally(() => { tile._plannerDrawing = null; });
    await tile._plannerDrawing;
  };
}

const AsyncCachedTileLayer = L.TileLayer.extend({
  getEvents() {
    const events = L.TileLayer.prototype.getEvents.call(this);
    // viewprereset normally removes *all* tiles (even the already loaded ones).
    delete events.viewprereset;
    const baseViewReset = events.viewreset;
    events.viewreset = (event) => {
      clearTimeout(this._detailTimer);
      this._detailTimer = 0;
      this._detailLevel = null;
      this._holdingZoom = false;
      if (typeof baseViewReset === "function") baseViewReset.call(this, event);
      else this._resetView(event);
    };
    events.movestart = () => { this.generation++; };
    events.zoomstart = () => { this._holdingZoom = true; };
    events.zoomend = () => {
      clearTimeout(this._detailTimer);
      this._detailTimer = 0;
      this._detailLevel = null;
      this._holdingZoom = false;
      if (this._map && (this._noPrune || this._tileZoom !== this._clampZoom(Math.round(this._map.getZoom())))) {
        this._resetView();
      }
    };
    return events;
  },

  // TileLayer's default implementation treats every canvas as an incomplete
  // HTMLImageElement, detaches it and bypasses the tileunload cleanup hook.
  _abortLoading() {},

  _setZoomTransform(level, center, zoom) {
    if (!L.Browser.any3d) {
      return L.GridLayer.prototype._setZoomTransform.call(this, level, center, zoom);
    }
    // Leaflet already rounds the pixel origin. Rounding the scaled layer
    // a second time can put a tile corner >1px from a marker at that corner.
    const scale = this._map.getZoomScale(zoom, level.zoom);
    const offset = level.origin.multiplyBy(scale).subtract(this._map._getNewPixelOrigin(center, zoom));
    L.DomUtil.setTransform(level.el, offset, scale);
  },

  _resetView(event) {
    // A short burst uses just the transformed grid. A long pinch can sit at
    // a new scale for seconds before lift-off: converge while fingers are
    // still down, once that level survives more than a few input frames.
    if (event?.pinch && this._holdingZoom) {
      const level = Math.round(this._map.getZoom());
      if (level !== this._detailLevel) {
        this._detailLevel = level;
        clearTimeout(this._detailTimer);
        this._detailTimer = setTimeout(() => {
          if (this._map && this._holdingZoom && !this._map._animatingZoom) this._resetView();
        }, 240);
      }
    }
    if (this.options.preview && !event?.pinch && !event?.flyTo) {
      // Stay coarse enough to cover a three-level zoom-out with just a few
      // tiles. Never stretch the world grid to city scale on deep zooms.
      const overviewZoom = Math.max(1, Math.round(this._map.getZoom()) - 5);
      this.options.minNativeZoom = overviewZoom;
      this.options.maxNativeZoom = overviewZoom;
    }
    const next = this._clampZoom(Math.round(this._map.getZoom()));
    if (this._tileZoom != null && next !== this._tileZoom) this.previousZoom = this._tileZoom;
    L.GridLayer.prototype._resetView.call(this, event);
  },

  _getTiledPixelBounds(center) {
    const bounds = L.GridLayer.prototype._getTiledPixelBounds.call(this, center);
    if (!this.options.preview) return bounds;
    // At world zoom Leaflet can wrap the pane by a full world between two
    // move events. The z1 overview has only two physical columns; keep a
    // whole extra copy in reserve until the next settled grid is ready.
    const size = bounds.getSize();
    const padding = L.point(Math.min(size.x * 4, 256), Math.min(size.y * 4, 256));
    if (this._tileZoom === 1 && this._map.getZoom() <= 2 && this._map.options.worldCopyJump) {
      padding.x += this._map.getPixelWorldBounds(1).getSize().x;
    }
    return L.bounds(bounds.min.subtract(padding), bounds.max.add(padding));
  },

  _onMoveEnd() {
    // GridLayer also calls this handler from throttled `move` events. Its
    // default _update would recreate the entire grid every time a pinch
    // crossed one level, even with updateWhenZooming disabled.
    if (!this._map || this._map._animatingZoom || this._holdingZoom) return;
    L.GridLayer.prototype._onMoveEnd.call(this);
    if (!this._noPrune) this._pruneTiles();
  },

  _pruneTiles() {
    if (!this._map) return;
    if (this._tileZoom == null) {
      this._removeAllTiles();
      return;
    }
    const z = this._tileZoom;
    const view = this._pxBoundsToTileRange(this._getTiledPixelBounds(this._map.getCenter()));
    const gaps = [];
    const old = [];
    for (const [key, entry] of Object.entries(this._tiles)) {
      const { coords, el } = entry;
      el._plannerVisible = coords.z === z && view.contains(coords);
      if (!el._plannerVisible) this.requests.delete(el);
      if (coords.z !== z || !entry.current) {
        if (isDrawable(el) && coords.z !== z) old.push(entry);
        else this._removeTile(key);
      } else if (el._plannerVisible && (!entry.active || !isDrawable(el))) {
        gaps.push(coords);
        enqueue(this, el);
      }
    }
    // Keep only previously painted areas that intersect an unfilled slot.
    // Compare in tile space; it works with fractional zoom and wrapped worlds.
    let remaining = PREVIOUS_GRID_BYTES;
    for (const { el, coords } of old) {
      const scale = 2 ** (z - coords.z);
      const x = coords.x * scale;
      const y = coords.y * scale;
      const cost = el.width * el.height * 4;
      // Keep one recent grid for immediate direction changes, including the
      // outer tiles that will be exposed when zooming out again.
      if (coords.z === this.previousZoom && cost <= remaining && Math.abs(coords.z - z) <= 5) {
        remaining -= cost;
        continue;
      }
      if (gaps.some(gap => x < gap.x + 1 && x + scale > gap.x && y < gap.y + 1 && y + scale > gap.y)) continue;
      this._removeTile(this._tileCoordsToKey(coords));
    }
  },

  /**
   * 功能：创建单个异步缓存瓦片，避免透明占位图覆盖已有底图。
   * 输入：coords 为 Leaflet 瓦片坐标，done 为瓦片加载完成回调。
   * 输出：Canvas 元素；真实瓦片命中前不会调用 done。
   */
  createTile(coords, done) {
    const tile = document.createElement("canvas");
    const tileSize = this.getTileSize();
    const canvasPixelRatio = asyncCachedTileCanvasPixelRatio(this);
    tile._plannerPixelWidth = Math.max(1, Math.round(tileSize.x * canvasPixelRatio));
    tile._plannerPixelHeight = Math.max(1, Math.round(tileSize.y * canvasPixelRatio));
    // Leaflet positions tiles in CSS pixels; the larger backing store only prevents
    // Retina compositing from re-enlarging an already downsampled Canvas.
    tile.style.width = `${tileSize.x}px`;
    tile.style.height = `${tileSize.y}px`;
    tile.setAttribute("role", "presentation");
    tile.dataset.plannerCanvasPixelRatio = String(canvasPixelRatio);
    tile._plannerCancelled = false;
    tile._plannerDone = false;
    tile._plannerRetryTimer = 0;
    tile._plannerAbortController = null;
    tile._plannerAttempt = 0;
    tile._plannerVisible = true;
    tile._plannerRequestSerial = 0;
    // Leaflet resolves {z} from the layer's current level. A queued tile can
    // outlive that level, so only the demand suffix may change on retry.
    const coordinateUrl = this.getTileUrl(coords);
    tile._plannerCoordinate = `${coords.z + this.options.zoomOffset},${coords.x},${coords.y}`;

    const requestTile = async () => {
      if (tile._plannerCancelled
        || tile._plannerDone) {
        return;
      }
      const requestSerial = tile._plannerRequestSerial + 1;
      tile._plannerRequestSerial = requestSerial;
      const requestIsCurrent = () => (
        !tile._plannerCancelled
        && !tile._plannerDone
        && tile._plannerRequestSerial === requestSerial
      );
      const zoomOffset = Number(this.options.zoomOffset || 0);
      const progressive = Boolean(this.options.progressive) || (!this.options.preview && zoomOffset > 0);
      const fallbackLevels = tile.dataset.plannerFallbackLevels || "";
      let priority = this.options.preview ? "/preview" : "";
      if (progressive) {
        priority = tile._plannerAttempt === 0 ? "/cover" : "/detail";
        if (fallbackLevels === "1") priority = "/refine";
      }
      const baseTileUrl = `${coordinateUrl}/demand/${this.generation}/${this.consumer}${priority}`;
      const tileUrl = fallbackLevels
        ? `${baseTileUrl}${baseTileUrl.includes("?") ? "&" : "?"}fallback_levels=${encodeURIComponent(fallbackLevels)}`
        : baseTileUrl;
      const controller = new AbortController();
      const timeoutTimer = ASYNC_CACHED_TILE_REQUEST_TIMEOUT_MS > 0
        ? window.setTimeout(() => controller.abort(), ASYNC_CACHED_TILE_REQUEST_TIMEOUT_MS)
        : 0;
      tile._plannerAbortController = controller;
      let response;
      try {
        response = await fetch(tileUrl, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!requestIsCurrent()) {
          return;
        }
        if (isQueuedTileResponse(response)) {
          await response.arrayBuffer().catch(() => {});
          if (requestIsCurrent()) {
            retry(this, tile, response);
          }
          return;
        }
        if (!response.ok) {
          if ([400, 403, 404, 410, 422].includes(response.status)) {
            tile._plannerDone = true;
            done(new Error(`Invalid tile: ${response.status}`), tile);
            return;
          }
          throw new Error(`Tile request failed: ${response.status}`);
        }
        const buffer = await response.arrayBuffer();
        if (!requestIsCurrent()) {
          return;
        }
        if (isParentFallbackTileResponse(response)) {
          const fallbackMimeType = supportedTileImageMimeType(buffer);
          if (fallbackMimeType && !isAsyncCachedTilePlaceholderBuffer(buffer)) {
            const painted = await applyAsyncCachedTileFallbackBuffer(
              tile,
              buffer,
              fallbackMimeType,
              coords,
              response.headers.get("X-Map-Fallback-Levels"),
            );
            if (painted) this.fire("tilepreview");
          }
          if (requestIsCurrent()) {
            retry(this, tile, response);
          }
          return;
        }
        if (isAsyncCachedTilePlaceholderBuffer(buffer)) {
          if (requestIsCurrent()) {
            retry(this, tile, response);
          }
          return;
        }
        const mimeType = supportedTileImageMimeType(buffer);
        if (!mimeType) {
          throw new Error("Tile response is not a supported image.");
        }
        await loadAsyncCachedTileBuffer(tile, buffer, mimeType, done);
      } catch (_error) {
        if (requestIsCurrent()) {
          retry(this, tile, response);
        }
      } finally {
        if (timeoutTimer) {
          window.clearTimeout(timeoutTimer);
        }
        if (tile._plannerAbortController === controller) {
          tile._plannerAbortController = null;
        }
      }
    };

    tile._plannerRequestTile = this.options.preview && coords.z === 1
      ? worldPreviewRequest(this, tile, coordinateUrl, requestTile, done)
      : requestTile;
    enqueue(this, tile);
    return tile;
  },
});

export function createAsyncCachedTileLayer(urlTemplate, options = {}) {
  const layer = new AsyncCachedTileLayer(urlTemplate, options);
  // A coarse grid of the *same provider* fills newly exposed edges during
  // zoom-out. Leaflet also handles wrapped copies and zoom animation for it.
  const overview = options.worldPreview ? createAsyncCachedTileLayer(urlTemplate, {
    pane: options.pane,
    zIndex: 0,
    maxZoom: options.maxZoom,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 0,
    preview: true,
    className: "map-world-preview",
  }) : null;
  layer.consumer = Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join("-");
  layer.generation = 1;
  layer.requests = new Set();
  layer.activeRequests = 0;
  layer.paceUploads = options.zoomOffset > 0 && document.documentElement.dataset.runtime !== "web";
  layer.requestLimit = layer.paceUploads ? 9 : MAX_LOCAL_REQUESTS;
  layer.readinessDelay = 32;
  layer.readinessOffset = 0;
  const resumeTransport = (event) => {
    if (!layer._map || document.hidden || navigator.onLine === false) return;
    const cameOnline = event?.type === "online";
    for (const { el } of Object.values(layer._tiles)) {
      if (!el._plannerVisible || el._plannerDone || el._plannerCancelled) continue;
      if (el._plannerRetryTimer) {
        window.clearTimeout(el._plannerRetryTimer);
        el._plannerRetryTimer = 0;
        el._plannerWatchUntil = 0;
      }
      if (el._plannerSuspended || (cameOnline && el._plannerAttempt >= 5)) {
        el._plannerSuspended = false;
        el._plannerAttempt = el.dataset.plannerCacheState === "fallback" ? 1 : 0;
      }
      enqueue(layer, el);
    }
  };
  const resumeSuspended = () => {
    if (!layer._map || document.hidden || navigator.onLine === false) return;
    for (const { el } of Object.values(layer._tiles)) {
      if (!el._plannerVisible || el._plannerDone || el._plannerCancelled || !el._plannerSuspended) continue;
      el._plannerSuspended = false;
      el._plannerAttempt = el.dataset.plannerCacheState === "fallback" ? 1 : 0;
      enqueue(layer, el);
    }
  };
  layer.on("tileunload", ({ tile }) => {
    layer.requests.delete(tile);
    cancelAsyncCachedTile(tile);
  });
  layer.on("add", () => {
    if (overview) overview.addTo(layer._map);
    window.addEventListener("online", resumeTransport);
    document.addEventListener("visibilitychange", resumeTransport);
    layer._map.on("moveend", resumeSuspended);
  });
  layer.on("remove", (event) => {
    clearTimeout(layer.readinessTimer);
    layer.readinessTimer = 0;
    layer.readinessController?.abort();
    layer.readinessController = null;
    clearTimeout(layer._detailTimer);
    layer._detailTimer = 0;
    layer._detailLevel = null;
    layer._holdingZoom = false;
    overview?.remove();
    window.removeEventListener("online", resumeTransport);
    document.removeEventListener("visibilitychange", resumeTransport);
    event.target._map?.off("moveend", resumeSuspended);
  });
  return layer;
}
