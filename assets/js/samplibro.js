// @ts-check
(() => {
  const rows = [...document.querySelectorAll('.launch-prices li')];
  const buy = /** @type {HTMLAnchorElement | null} */ (document.querySelector('[data-analytics-cta="editions_buy"]'));
  const status = document.querySelector('#sale-status');
  const downloadGrid = /** @type {HTMLElement | null} */ (document.querySelector('.samplibro-download-grid'));
  const osDownload = /** @type {HTMLElement | null} */ (document.querySelector('[data-os-download]'));
  const freeReleases = /** @type {HTMLElement | null} */ (document.querySelector('[data-analytics-cta="free_releases"]'));
  if (!buy) return;
  const store = buy.href;
  let inFlight = false;
  let pollTimer = null;

  function isAvailableOffer(offer) {
    return offer && (offer.left === null || (Number.isInteger(offer.left) && offer.left > 0));
  }

  function update(inventory) {
    let url;
    try { url = new URL(store); } catch { return; }
    const offers = Array.isArray(inventory?.offers) ? inventory.offers : null;
    const current = offers?.find(isAvailableOffer);
    rows.forEach((row, index) => {
      const offer = offers?.[index];
      row.classList.toggle('current-price', Boolean(offer && offer === current));
      row.classList.toggle('sold-out', offer?.left === 0);
      const count = row.querySelector('span');
      if (count) {
        count.textContent = !offer ? 'Launch offer'
          : offer.left === 0 ? 'Sold out'
          : offer.left === null ? 'Available'
          : Number.isInteger(offer.left) && offer.left > 0 ? offer.left + ' left'
          : 'Launch offer';
      }
    });
    if (current?.id) url.searchParams.set('option', current.id);
    buy.href = url.href;
    buy.textContent = inventory?.published && current ? 'Buy Premium · $' + current.price + ' ↗' : 'View on Gumroad ↗';
    if (status) {
      status.textContent = !inventory ? 'Check Gumroad for current availability.'
        : inventory.published ? 'Gumroad confirms availability at checkout.' : 'Sales haven’t opened yet.';
    }
  }

  async function fetchJson(url, ms) {
    // Keep one timer spanning both fetch() headers and response.json() body read
    // so a stalled body can never leave inFlight stuck true on any browser.
    if (typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ms);
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('Unavailable');
        return await response.json();
      } finally {
        clearTimeout(timer);
      }
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error('Unavailable');
    return await response.json();
  }

  async function refresh() {
    if (document.hidden || inFlight) return;
    inFlight = true;
    try {
      const { inventory, downloads } = await fetchJson('/api/samplibro', 8000);
      update(inventory);
      if (downloadGrid) downloadGrid.hidden = !downloads;
      if (osDownload) osDownload.hidden = !downloads;
      if (freeReleases) freeReleases.hidden = Boolean(downloads);
    } catch {
      update(null);
    } finally {
      inFlight = false;
    }
  }

  function startPolling() {
    if (pollTimer === null) pollTimer = setInterval(refresh, 60000);
  }

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  refresh();
  startPolling();
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pagehide', stopPolling);
  window.addEventListener('pageshow', (event) => {
    if (event?.persisted) refresh();
    startPolling();
  });
})();
