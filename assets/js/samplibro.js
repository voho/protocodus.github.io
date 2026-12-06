(() => {
  const rows = [...document.querySelectorAll('.launch-prices li')];
  const buy = document.querySelector('[data-analytics-cta="editions_buy"]');
  const status = document.querySelector('#sale-status');
  const store = buy.href;

  function update(inventory) {
    const url = new URL(store);
    const offers = inventory?.offers;
    const current = offers?.find(o => o.left !== 0);
    rows.forEach((row, index) => {
      const offer = offers?.[index];
      row.classList.toggle('current-price', Boolean(offer && offer === current));
      row.classList.toggle('sold-out', offer?.left === 0);
      const count = row.querySelector('span');
      if (count) count.textContent = !offer ? 'Launch offer' :
        offer.left === 0 ? 'Sold out' : offer.left + ' left';
    });
    if (current) url.searchParams.set('option', current.id);
    buy.href = url.href;
    buy.textContent = inventory?.published && current ? 'Buy Premium · $' + current.price + ' ↗' : 'View on Gumroad ↗';
    status.textContent = !inventory ? 'Check Gumroad for current availability.' :
      inventory.published ? 'Gumroad confirms availability at checkout.' : 'Sales haven’t opened yet.';
  }

  async function refresh() {
    if (document.hidden) return;
    try {
      const response = await fetch('/api/samplibro', { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Unavailable');
      const { inventory, downloads } = await response.json();
      update(inventory);
      document.querySelector('.samplibro-download-grid').hidden = !downloads;
      document.querySelector('[data-os-download]').hidden = !downloads;
      document.querySelector('[data-analytics-cta="free_releases"]').hidden = Boolean(downloads);
    } catch {
      update(null);
    }
  }

  refresh();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
})();
