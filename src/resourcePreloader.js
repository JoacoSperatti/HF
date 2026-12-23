const MAX_RETAINED_IMAGES = 200;

/** @type {Map<string, HTMLImageElement>} */
const retainedImages = new Map();

/** @type {Map<string, Promise<boolean>>} */
const inFlightPromises = new Map();

/** @type {Map<string, string>} */
const resolvedImageSources = new Map();

export function isGoogleDriveViewerUrl(url) {
  return (
    typeof url === 'string' &&
    /^https?:\/\/drive\.google\.com\/file\/d\/[^/?#]+\/view/i.test(url.trim())
  );
}

export function getOptimizedImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return '/favicon.png';
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.includes('wsrv.nl/') ||
    !/^https?:\/\//i.test(trimmed)
  ) {
    return trimmed;
  }

  const driveMatch = trimmed.match(/^https?:\/\/drive\.google\.com\/file\/d\/([^/?#]+)/i);
  const targetUrl = driveMatch
    ? `https://drive.google.com/uc?export=view&id=${driveMatch[1]}`
    : trimmed;

  return `https://wsrv.nl/?url=${encodeURIComponent(targetUrl)}&w=640&q=82&output=webp`;
}

export function getResolvedImageSrc(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return '/favicon.png';
  }
  return resolvedImageSources.get(rawUrl) || getOptimizedImageUrl(rawUrl);
}

/**
 * Races a promise against a safety timeout and always clears the timer.
 * Resolves to `undefined` if the timeout elapses first.
 */
export function withTimeout(promise, ms) {
  let timerId = null;
  const timeoutPromise = new Promise((resolve) => {
    timerId = setTimeout(() => resolve(undefined), ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  });
}

function storeRetainedImage(url, img) {
  if (!retainedImages.has(url) && retainedImages.size >= MAX_RETAINED_IMAGES) {
    const oldestKey = retainedImages.keys().next().value;
    if (oldestKey !== undefined) {
      retainedImages.delete(oldestKey);
    }
  }
  retainedImages.set(url, img);
}

function loadSingleUrl(url, timeoutMs = 20000) {
  if (typeof url !== 'string' || url.trim() === '') {
    return Promise.resolve(false);
  }

  const normalizedUrl = url.trim();

  if (retainedImages.has(normalizedUrl)) {
    return Promise.resolve(true);
  }

  if (inFlightPromises.has(normalizedUrl)) {
    return inFlightPromises.get(normalizedUrl);
  }

  const loadPromise = new Promise((resolve) => {
    const img = new Image();
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      if (ok) {
        storeRetainedImage(normalizedUrl, img);
      }
      resolve(ok);
    };

    const handleLoaded = () => {
      const hasPixels = img.naturalWidth > 0;
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(() => finish(hasPixels));
      } else {
        finish(hasPixels);
      }
    };

    img.decoding = 'async';
    img.onload = handleLoaded;
    img.onerror = () => finish(false);
    img.src = normalizedUrl;

    if (img.complete) {
      if (img.naturalWidth > 0) {
        handleLoaded();
      } else {
        finish(false);
      }
    }
  });

  const trackedPromise = withTimeout(loadPromise, timeoutMs)
    .then((result) => result === true)
    .finally(() => {
      inFlightPromises.delete(normalizedUrl);
    });

  inFlightPromises.set(normalizedUrl, trackedPromise);
  return trackedPromise;
}

/**
 * Preloads and decodes an image using a 3-tier resolution flow:
 * 1) Edge-optimized WebP URL (`wsrv.nl`), 2) Raw origin URL (for non-Drive links),
 * 3) Local `/favicon.png` fallback.
 */
export async function preloadImage(rawUrl, timeoutMs = 20000) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    await loadSingleUrl('/favicon.png', 5000);
    return;
  }

  const cachedTarget = resolvedImageSources.get(rawUrl);
  if (cachedTarget && retainedImages.has(cachedTarget)) {
    return;
  }

  const primaryUrl = getOptimizedImageUrl(rawUrl);
  const okPrimary = await loadSingleUrl(primaryUrl, timeoutMs);
  if (okPrimary) {
    resolvedImageSources.set(rawUrl, primaryUrl);
    return;
  }

  const trimmed = rawUrl.trim();
  if (primaryUrl !== trimmed && !isGoogleDriveViewerUrl(rawUrl)) {
    const okRaw = await loadSingleUrl(trimmed, timeoutMs);
    if (okRaw) {
      resolvedImageSources.set(rawUrl, trimmed);
      return;
    }
  }

  await loadSingleUrl('/favicon.png', 5000);
  resolvedImageSources.set(rawUrl, '/favicon.png');
}

/**
 * Preloads a deduplicated list of image URLs in parallel, reporting progress
 * after each image settles.
 */
export async function preloadImageList(urls, onEachComplete, perImageTimeoutMs = 20000) {
  const uniqueUrls = Array.from(
    new Set(
      (Array.isArray(urls) ? urls : []).filter(
        (u) => typeof u === 'string' && u.trim() !== ''
      ).map((u) => u.trim())
    )
  );

  const total = uniqueUrls.length;
  if (total === 0) {
    onEachComplete?.(0, 0);
    return;
  }

  let completed = 0;
  await Promise.all(
    uniqueUrls.map((url) =>
      preloadImage(url, perImageTimeoutMs).finally(() => {
        completed += 1;
        onEachComplete?.(completed, total);
      })
    )
  );
}

/**
 * Waits for the hero <video> element to buffer enough frames to play cleanly,
 * with graceful fallbacks for `canplay`, `loadeddata`, unsupported codecs (`error`),
 * or slow connections.
 */
export function waitForHeroVideo(videoEl, timeoutMs = 7000) {
  if (!videoEl || videoEl.error || videoEl.readyState >= 4 || videoEl.networkState === 3) {
    return Promise.resolve();
  }

  try {
    videoEl.preload = 'auto';
    if (videoEl.networkState === 0 && typeof videoEl.load === 'function') {
      videoEl.load();
    }
  } catch {
    return Promise.resolve();
  }

  let cleanup = () => {};

  const videoPromise = new Promise((resolve) => {
    let settled = false;
    let canPlayTimer = null;
    let loadedDataTimer = null;

    const settle = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const startCanPlayTimer = () => {
      if (canPlayTimer !== null) return;
      canPlayTimer = setTimeout(settle, 1200);
    };

    const startLoadedDataTimer = () => {
      if (loadedDataTimer !== null) return;
      loadedDataTimer = setTimeout(settle, 2500);
    };

    const onCanPlayThrough = () => settle();
    const onError = () => settle();
    const onCanPlay = () => startCanPlayTimer();
    const onLoadedData = () => startLoadedDataTimer();

    cleanup = () => {
      if (canPlayTimer !== null) clearTimeout(canPlayTimer);
      if (loadedDataTimer !== null) clearTimeout(loadedDataTimer);
      videoEl.removeEventListener('canplaythrough', onCanPlayThrough);
      videoEl.removeEventListener('error', onError);
      videoEl.removeEventListener('canplay', onCanPlay);
      videoEl.removeEventListener('loadeddata', onLoadedData);
    };

    videoEl.addEventListener('canplaythrough', onCanPlayThrough);
    videoEl.addEventListener('error', onError);
    videoEl.addEventListener('canplay', onCanPlay);
    videoEl.addEventListener('loadeddata', onLoadedData);

    if (videoEl.readyState >= 3) {
      startCanPlayTimer();
    } else if (videoEl.readyState >= 2) {
      startLoadedDataTimer();
    }
  });

  return withTimeout(videoPromise, timeoutMs).finally(() => {
    cleanup();
  });
}

/**
 * Waits for web fonts (`document.fonts.ready`) and the window `load` event.
 */
export function waitForFontsAndDocument(timeoutMs = 4500) {
  let removeLoadListener = () => {};

  const windowLoadPromise =
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    document.readyState !== 'complete'
      ? new Promise((resolve) => {
          const onLoad = () => {
            removeLoadListener();
            resolve();
          };
          removeLoadListener = () => window.removeEventListener('load', onLoad);
          window.addEventListener('load', onLoad, { once: true });
        })
      : Promise.resolve();

  const readyFlow = windowLoadPromise.then(() =>
    typeof document !== 'undefined' && document.fonts?.ready
      ? document.fonts.ready.catch(() => {})
      : Promise.resolve()
  );

  return withTimeout(readyFlow, timeoutMs).finally(() => {
    removeLoadListener();
  });
}

/**
 * Waits two animation frames so React commits and paints DOM updates beneath
 * the preloader overlay before fade-out begins.
 */
export function waitForNextPaint(timeoutMs = 80) {
  if (
    typeof requestAnimationFrame !== 'function' ||
    (typeof document !== 'undefined' && document.visibilityState === 'hidden')
  ) {
    return delay(16);
  }
  let raf1 = null;
  let raf2 = null;
  const paintPromise = new Promise((resolve) => {
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => resolve());
    });
  });
  return withTimeout(paintPromise, timeoutMs).finally(() => {
    if (typeof cancelAnimationFrame === 'function') {
      if (raf1 !== null) cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
    }
  });
}

function delay(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Coordinates preloading of fonts/document, Firestore catalog, all product and
 * brand/cart images, and hero video in parallel with strict safety timeouts.
 */
export async function ensureDomImagesReady(getCatalogImages, expectedCount = 0, perImageTimeoutMs = 15000) {
  let domImgs = Array.from(getCatalogImages?.() || []);
  if (expectedCount > 0 && domImgs.length < expectedCount) {
    const waitStart = Date.now();
    while (domImgs.length < expectedCount && Date.now() - waitStart < 1500) {
      await delay(30);
      domImgs = Array.from(getCatalogImages?.() || []);
    }
  }
  if (domImgs.length === 0) return;

  const waitForSingleDomImage = (imgEl) => {
    const waitUntilSettled = () => {
      if (imgEl.complete) {
        return Promise.resolve();
      }
      let cleanup = () => {};
      const loadPromise = new Promise((resolve) => {
        const onDone = () => {
          cleanup();
          resolve();
        };
        cleanup = () => {
          imgEl.removeEventListener('load', onDone);
          imgEl.removeEventListener('error', onDone);
        };
        imgEl.addEventListener('load', onDone);
        imgEl.addEventListener('error', onDone);
      });
      return withTimeout(loadPromise, perImageTimeoutMs).finally(() => {
        cleanup();
      });
    };

    return waitUntilSettled()
      .then(() => {
        if (!imgEl.complete) {
          return waitUntilSettled();
        }
      })
      .then(() => {
        if (imgEl.complete && imgEl.naturalWidth > 0 && typeof imgEl.decode === 'function') {
          return withTimeout(imgEl.decode().catch(() => {}), 3000);
        }
      });
  };

  await Promise.all(domImgs.map((imgEl) => waitForSingleDomImage(imgEl)));
}

/**
 * Coordinates preloading of fonts/document, Firestore catalog, all product and
 * brand/cart images, and hero video in parallel with strict safety timeouts.
 */
export async function preloadAllSiteResources({
  fetchProducts,
  getVideoElement,
  getCatalogImages,
  extraImageUrls = [],
  onProgress
}) {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const state = { fonts: 0, catalog: 0, images: 0, video: 0 };
  let imageCounts = { done: 0, total: 0 };
  let highestProgress = 10;

  const emit = () => {
    const rawProgress = Math.round(
      10 +
        state.fonts * 10 +
        state.catalog * 25 +
        state.images * 35 +
        state.video * 20
    );
    highestProgress = Math.max(highestProgress, Math.min(99, rawProgress));

    let statusText = 'Preparando recursos multimedia...';
    if (state.catalog < 1) {
      statusText = 'Cargando catálogo de productos...';
    } else if (state.images < 1 && imageCounts.total > 0) {
      statusText = `Precargando imágenes (${imageCounts.done}/${imageCounts.total})...`;
    }

    onProgress?.({ progress: highestProgress, statusText });
  };

  emit();

  // Warm static brand & initial cart images immediately without waiting for Firestore
  const staticUrls = ['/favicon.png', ...extraImageUrls];
  staticUrls.forEach((url) => {
    preloadImage(url);
  });

  const fontsTask = waitForFontsAndDocument().then(() => {
    state.fonts = 1;
    emit();
  });

  const videoTask = Promise.resolve()
    .then(() => waitForHeroVideo(getVideoElement?.()))
    .then(() => {
      state.video = 1;
      emit();
    });

  const catalogAndImagesTask = withTimeout(
    Promise.resolve()
      .then(() => fetchProducts?.())
      .catch(() => []),
    20000
  ).then(async (productsList) => {
    state.catalog = 1;
    emit();

    const productImages = Array.isArray(productsList)
      ? productsList.map((p) => p?.image)
      : [];

    const allUrls = ['/favicon.png', ...extraImageUrls, ...productImages];
    await preloadImageList(
      allUrls,
      (done, total) => {
        imageCounts = { done, total };
        state.images = total > 0 ? done / total : 1;
        emit();
      },
      20000
    );

    const expectedCount = Array.isArray(productsList) ? productsList.length : 0;
    await waitForNextPaint(120);
    await ensureDomImagesReady(getCatalogImages, expectedCount, 15000);

    state.images = 1;
    emit();
  });

  await withTimeout(Promise.all([fontsTask, videoTask, catalogAndImagesTask]), 35000);

  await waitForNextPaint();

  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
  const remainingMinDuration = Math.max(0, 550 - elapsed);
  await delay(remainingMinDuration);

  onProgress?.({ progress: 100, statusText: '¡Todo listo!' });
  await delay(220);
}
