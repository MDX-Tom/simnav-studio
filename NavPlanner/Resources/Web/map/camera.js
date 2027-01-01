// Map coordinates are world pixels = layer pixels + pixel origin. Keep a
// floating-point origin, not a captured center: Leaflet translates the pane
// independently for drag/inertia, including between two wheel events.
export function installZoomInput(map, options, eventPoint, suppressPopup) {
  const container = map.getContainer();
  const pane = map.getPane("mapPane");
  const supportsPreview = ["_moveStart", "_move", "_moveEnd", "_stop"]
    .every((name) => typeof map[name] === "function");
  let target;
  let frame;
  let timer;
  let preview = false;
  let gesture;
  let pinch;
  const drag = map.dragging._draggable;

  // At world zoom the viewport can be taller than the whole map. A drag
  // can put its *center* above/below the tile grid while the equator is
  // still visible. Reprojecting that center with the feature latitude
  // clamp snaps the entire grid on the first wheel tick. Invert Mercator
  // for this origin only; real features and tile bounds stay clamped.
  const pixelOrigin = map._getNewPixelOrigin;
  if (pixelOrigin && map.options.crs === L.CRS.EPSG3857) {
    map._getNewPixelOrigin = function (center, zoom = this.getZoom()) {
      const origin = pixelOrigin.call(this, center, zoom);
      const latitude = Math.abs(center.lat);
      if (latitude > this.options.crs.projection.MAX_LATITUDE && latitude < 90) {
        const radians = center.lat * Math.PI / 180;
        const y = this.options.crs.scale(zoom) * (0.5 - Math.asinh(Math.tan(radians)) / (2 * Math.PI));
        origin.y = Math.round(y - this.getSize().y / 2 + L.DomUtil.getPosition(pane).y);
      }
      return origin;
    };
  }

  function rebaseWrappedDrag() {
    // Leaflet wraps the pane but keeps the raw drag origin/velocity samples
    // in the previous world. Once its width changes, that offset is no
    // longer a whole world. Rebase all samples by the same translation so
    // both the pointer anchor and the release velocity stay continuous.
    if (!map.options.worldCopyJump || !map.dragging.moving() || !drag?._absPos) return;
    const shift = L.DomUtil.getPosition(pane).subtract(drag._absPos);
    if (Math.abs(shift.x) < 0.01) return;
    drag._startPos = drag._startPos.add(shift);
    drag._absPos = drag._absPos.add(shift);
    if (map.options.inertia) {
      map.dragging._positions = map.dragging._positions.map(point => point.add(shift));
      map.dragging._lastPos = drag._absPos;
    }
  }

  function centerOf({ origin, zoom }) {
    const halfSize = map.getSize().divideBy(2);
    return map.unproject(origin.add(halfSize).subtract(L.DomUtil.getPosition(pane)), zoom);
  }

  function paint() {
    frame = 0;
    if (!target || !supportsPreview || map._animatingZoom) return;
    if (!preview) {
      if (!map.dragging.moving()) map._stop();
      preview = true;
      map._moveStart(true, map.dragging.moving());
    }
    rebaseWrappedDrag();
    map._move(centerOf(target), target.zoom, { pinch: true, round: false });
    // worldCopyJump's predrag hook needs the current world width, not
    // the width from before the wheel started.
    if (map.options.worldCopyJump && map.dragging.moving()) map.dragging._onZoomEnd?.();
  }

  function finish() {
    clearTimeout(timer);
    // The idle timer may fire before WebKit supplies the first frame (a
    // cache-heavy resize, for example). Commit through the preview path:
    // setView would reset the drag origin and send a premature moveend.
    cancelAnimationFrame(frame);
    if (frame) paint();
    frame = 0;
    if (!target) return;
    if (map._animatingZoom) {
      timer = setTimeout(finish, 32);
      return;
    }
    rebaseWrappedDrag();
    const center = centerOf(target);
    const { zoom } = target;
    target = null;
    if (preview) {
      preview = false;
      // _move skips "zoom" at an unchanged scale. Finish the pinch preview
      // with a normal zoom so idle-only grids (including offline) update too.
      const alreadyPainted = map.getZoom() === zoom;
      const dragActive = map.dragging.moving() || map._panAnim?._inProgress;
      map._move(center, zoom, dragActive ? { round: false } : undefined);
      if (alreadyPainted) map.fire("zoom");
      // The drag owns moveend (including its inertial tail). Ending it here
      // would unlock hover, redraw labels and reload tiles under the pointer.
      if (dragActive) {
        if (map.options.worldCopyJump) map.dragging._onZoomEnd?.();
        map.fire("zoomend");
      } else {
        map._moveEnd(true);
      }
    } else {
      map.setView(center, zoom, { animate: false });
    }
    container.classList.remove("is-smooth-zooming");
  }

  function change(point, zoom, anchorWorld) {
    const from = target || { origin: map.getPixelOrigin(), zoom: map.getZoom() };
    zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), zoom));
    if (zoom === from.zoom && !anchorWorld) return;
    const layerPoint = point.subtract(L.DomUtil.getPosition(pane));
    const projected = anchorWorld
      ? anchorWorld.multiplyBy(map.getZoomScale(zoom, 0))
      : from.origin.add(layerPoint).multiplyBy(map.getZoomScale(zoom, from.zoom));
    target = { origin: projected.subtract(layerPoint), zoom };
    container.classList.add("is-smooth-zooming");
    if (!frame) frame = requestAnimationFrame(paint);
    clearTimeout(timer);
    timer = 0;
    if (!pinch && !gesture) timer = setTimeout(finish, options.wheelIdleDelay);
  }

  const NON_MAP_SURFACE_SELECTOR = [
    ".leaflet-control",
    ".leaflet-popup",
    ".telemetry-hud-strip",
    ".telemetry-panel",
    ".sidebar",
    ".panel",
    ".sheet",
    ".mobile-sheet",
    ".mobile-panel-drag-handle",
    "input",
    "select",
    "textarea",
    "button",
    "label",
    "a[href]",
    "[role='button']",
    "[role='slider']",
    "[contenteditable='true']",
  ].join(", ");

  function resolveTargetElement(target) {
    if (!target) return null;
    if (typeof Element !== "undefined" && target instanceof Element) return target;
    if (typeof target.closest === "function") return target;
    return target.parentElement || null;
  }

  function isInteractiveMapSurfaceTarget(target) {
    const element = resolveTargetElement(target);
    if (!element) return false;
    if (typeof container?.contains === "function" && !container.contains(element)) {
      return false;
    }
    return !element.closest?.(NON_MAP_SURFACE_SELECTOR);
  }

  container.addEventListener("wheel", (event) => {
    if (pinch || event.defaultPrevented || !Number.isFinite(event.deltaY)) return;
    if (!isInteractiveMapSurfaceTarget(event.target)) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 320 : 1;
    const rawDelta = event.deltaY * unit;
    const maxDelta = event.ctrlKey ? 60 : 180;
    const clampedDelta = Math.max(-maxDelta, Math.min(maxDelta, rawDelta));
    const speed = event.ctrlKey
      ? (options.pinchWheelSpeed ?? options.wheelSpeed * 2.4)
      : options.wheelSpeed;
    change(eventPoint(event), (target?.zoom ?? map.getZoom()) - clampedDelta * speed);
  }, { passive: false });
  container.addEventListener("gesturestart", (event) => {
    if (!isInteractiveMapSurfaceTarget(event.target)) return;
    event.preventDefault();
    if (pinch) return;
    suppressPopup();
    gesture = { point: eventPoint(event), zoom: target?.zoom ?? map.getZoom() };
  }, { passive: false });
  container.addEventListener("gesturechange", (event) => {
    if (!gesture) return;
    event.preventDefault();
    suppressPopup();
    const scale = Math.max(0.05, Number(event.scale) || 1);
    change(gesture.point, gesture.zoom + Math.log2(scale) * options.trackpadGestureSpeed);
  }, { passive: false });
  for (const name of ["gestureend", "gesturecancel", "pointerdown", "touchstart", "dblclick", "keydown"]) {
    container.addEventListener(name, () => {
      if (pinch) return;
      gesture = null;
      finish();
    }, { capture: true, passive: true });
  }
  const onWindowBlur = () => {
    if (!gesture && !pinch) return;
    gesture = null;
    pinch = null;
    finish();
  };
  window.addEventListener("blur", onWindowBlur);

  // Leaflet's built-in pinch ends with a CSS zoom animation. It also drops
  // the remaining finger until a new touchstart. Reuse its one-finger drag
  // (click tolerance, wrapping and inertia), but hand off without that reset.
  if (supportsPreview && map.touchZoom?.enabled() && drag?.finishDrag && drag._onDown) {
    const sample = touches => {
      const a = eventPoint(touches[0]);
      const b = eventPoint(touches[1]);
      return { point: a.add(b).divideBy(2), distance: Math.max(1, a.distanceTo(b)) };
    };
    const start = event => {
      if (event.touches.length !== 2 || map._animatingZoom) return;
      if (
        !isInteractiveMapSurfaceTarget(event.target)
        || !isInteractiveMapSurfaceTarget(event.touches[0]?.target)
        || !isInteractiveMapSurfaceTarget(event.touches[1]?.target)
      ) return;
      event.preventDefault();
      suppressPopup();
      if (L.Draggable._dragging === drag) drag.finishDrag(true);
      map._stop();
      const from = target || { origin: map.getPixelOrigin(), zoom: map.getZoom() };
      const { point, distance } = sample(event.touches);
      // Store the pinch anchor as floating-point zoom-0 world pixels instead of
      // LatLng so polar pinches at world zoom never clamp to ±85.0511°.
      const layerPoint = point.subtract(L.DomUtil.getPosition(pane));
      const anchorWorld = from.origin.add(layerPoint).multiplyBy(map.getZoomScale(0, from.zoom));
      pinch = { anchorWorld, distance, zoom: from.zoom };
    };
    const move = event => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const { point, distance } = sample(event.touches);
      change(point, pinch.zoom + Math.log2(distance / pinch.distance), pinch.anchorWorld);
    };
    const end = event => {
      if (!pinch) return;
      if (event.touches.length === 2) {
        pinch = null;
        finish();
        start(event);
        return;
      }
      if (event.touches.length > 2) return;
      pinch = null;
      finish();
      suppressPopup();
      if (event.type === "touchend" && event.touches.length === 1) drag._onDown(event);
    };
    map.touchZoom.disable();
    container.classList.add("leaflet-touch-zoom");
    container.addEventListener("touchstart", start, { capture: true, passive: false });
    container.addEventListener("touchmove", move, { passive: false });
    // Listen after Leaflet's document handlers so the same touchend cannot
    // also release the re-armed one-finger drag.
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    map.on("unload", () => {
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    });
  }
  // A programmatic fit or a different input has taken ownership of the view.
  map.on("viewprereset unload", (event) => {
    const wasPreview = preview;
    clearTimeout(timer);
    timer = 0;
    cancelAnimationFrame(frame);
    frame = 0;
    target = null;
    preview = false;
    pinch = null;
    gesture = null;
    container.classList.remove("is-smooth-zooming");
    if (event?.type === "unload") {
      window.removeEventListener("blur", onWindowBlur);
    } else if (wasPreview) {
      map.fire("zoomend");
    }
  });
}

export function popupInsets(map) {
  const style = getComputedStyle(map.getContainer());
  const top = parseFloat(style.getPropertyValue("--popup-top-inset")) || 8;
  return { autoPanPaddingTopLeft: [8, top], autoPanPaddingBottomRight: [8, 8] };
}

// Leaflet's transformed mapPane is a stacking context below the corner
// controls. Keep its original popup pane and anchoring, but put the pane
// alongside the controls so they cannot intercept a tap through a popup.
export function installPopupLayout(map) {
  const root = map.getContainer();
  const pane = map.getPane("popupPane");
  const parent = map.getPane("mapPane");
  root.append(pane);

  map.on("popupopen", ({ popup }) => {
    const element = popup.getElement();
    let limits;
    // Leaflet pans to the pin on open. Once the user moves, constrain
    // only the card, never the camera. No DOM measurements on drag frames.
    const sync = () => {
      const offset = L.DomUtil.getPosition(parent);
      const anchor = L.DomUtil.getPosition(element).add(offset);
      const x = anchor.x + popup._containerLeft;
      const y = anchor.y - popup._containerBottom - limits.height;
      const dx = Math.max(limits.left, Math.min(x, limits.right)) - x;
      const dy = Math.max(limits.top, Math.min(y, limits.bottom)) - y;
      pane.classList.toggle("is-inset", Math.abs(dx) > 1 || Math.abs(dy) > 1);
      L.DomUtil.setPosition(pane, offset.add([dx, dy]));
    };
    const measure = () => {
      if (!popup.isOpen()) return;
      // popup.update() would discard hydrated airport details and scroll.
      const width = element.offsetWidth;
      if (width !== popup._containerWidth) {
        popup._containerWidth = width;
        popup._updatePosition();
      }
      const height = element.offsetHeight + parseFloat(getComputedStyle(element).marginBottom);
      const top = popupInsets(map).autoPanPaddingTopLeft[1];
      const left = Math.min(60, Math.max(8, (root.clientWidth - width) / 2));
      limits = { height, left, top, right: root.clientWidth - width - left, bottom: root.clientHeight - height - 8 };
      sync();
    };
    const zoom = () => pane.classList.add("leaflet-zoom-anim");
    const reset = () => pane.classList.remove("leaflet-zoom-anim");
    measure();
    map.on("move", sync);
    map.on("zoomanim", zoom);
    map.on("zoomend", reset);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(root);
    popup.once("remove", () => {
      observer.disconnect();
      map.off("move", sync);
      map.off("zoomanim", zoom);
      map.off("zoomend", reset);
      pane.classList.remove("leaflet-zoom-anim", "is-inset");
    });
  });
}

// Leaflet clips Canvas and SVG paths (planned route, procedure, track and
// hit areas) to their last idle viewport. Move the cached surface with the
// pane until the buffer is nearly exhausted, then reclip *before* it enters
// the screen. No per-feature work on an ordinary drag frame.
export function installPathBuffer(map) {
  const renderers = new Set();
  let settleTimer;
  map.on("layeradd", ({ layer }) => {
    if (layer instanceof L.Renderer && layer._onZoomEnd && layer._update) renderers.add(layer);
  });
  map.on("layerremove", ({ layer }) => renderers.delete(layer));
  function updateBuffers(settled) {
    if (!renderers.size || map._animatingZoom) return;
    const zoom = map.getZoom();
    const size = map.getSize();
    const center = map.project(map.getCenter(), zoom);
    const hitPane = map.getPane("routeHitPane");
    for (const renderer of renderers) {
      if (!renderer._center || renderer._postponeUpdatePaths) continue;
      // Skip reallocating the invisible routeHitPane canvas while the map is moving;
      // Leaflet refreshes it once the gesture finishes on moveend/zoomend.
      if (hitPane && (renderer.options?.pane === "routeHitPane" || renderer._pane === hitPane)) continue;
      const scale = map.getZoomScale(zoom, renderer._zoom);
      const delta = map.project(renderer._center, zoom).subtract(center);
      const padding = renderer.options?.padding ?? 0.1;
      const radius = (0.5 + padding) * scale;
      if (!settled && scale <= 1.5 && scale >= 0.67
          && Math.abs(delta.x) <= size.x * (radius - 0.5) - 4
          && Math.abs(delta.y) <= size.y * (radius - 0.5) - 4) continue;
      if (zoom !== renderer._zoom) renderer._onZoomEnd();
      renderer._update();
    }
  }
  map.on("move", event => {
    updateBuffers(false);
    if (!renderers.size || (!event.pinch && !map.dragging.moving())) return;
    // An uninterrupted pan only translates the padded surface. Once the
    // pointer rests, reclip and reproject exactly as on release, including
    // constant-radius route markers and fractional camera origins.
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => updateBuffers(true), 100);
  });
  map.on("moveend unload", () => clearTimeout(settleTimer));
}
