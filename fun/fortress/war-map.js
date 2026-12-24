// The campaign's own screens: the map of the five realms, the workshop, and
// the report after each siege. They read and change one progress record.
import { FEATS } from './feats.js';
import { FOES, REALMS, SIEGES, UPGRADES, ammoOf, buy, isOpen, nextSiege, oathText, starsLeft, starsWon } from './campaign.js';
import { THEMES } from './simulation.js';
import { foePortrait } from './orc-art.js';

const $ = (id) => document.getElementById(id);
const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="#icon-' + name + '"/></svg>';
export const starRow = (count, size = '') =>
  `<span class="star-row ${size}" role="img" aria-label="${count} of 3 stars">` +
  [1, 2, 3].map((n) => `<svg viewBox="0 0 24 24" aria-hidden="true"${n <= count ? ' class="won"' : ''}><use href="#icon-star"/></svg>`).join('') + '</span>';
// Where each siege sits on its realm's painting, as a share of its panel.
const camps = [[28, 82], [66, 66], [32, 49], [70, 33], [46, 14]];

export function createWarMap({ progress, save, dailyBest, raid, feats, onMarch, onFree, onDaily, onRaid }) {
  const dialog = $('war-map');
  let selected = nextSiege(progress);
  const portraits = {};
  const portrait = (role) => (portraits[role] ??= foePortrait(role).toDataURL());

  const realms = $('realms');
  realms.innerHTML = REALMS.map((realm, r) => {
    const sieges = SIEGES.filter((siege) => siege.realm === r);
    const trail = camps.map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ');
    return `<section class="realm" data-realm="${r}" style="--art:url(./assets/${THEMES[realm.theme].id}.webp)" aria-labelledby="realm-${r}">
      <header><h3 id="realm-${r}">${realm.name}</h3><span class="realm-stars"></span></header>
      <svg class="trail" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${trail}"/></svg>
      ${sieges.map((siege, i) => `<button class="camp" data-siege="${siege.number}" style="--x:${camps[i][0]}%;--y:${camps[i][1] / 100}"><b>${siege.number}</b><span class="camp-stars"></span></button>`).join('')}
    </section>`;
  }).join('');

  function showSiege() {
    const { number, name, brief, rules, stars, newAmmo, newFoe } = selected;
    const foes = Object.entries(rules.garrison);
    $('siege-brief').innerHTML = `
      <div class="brief-text"><p class="kicker">Siege ${number} · ${REALMS[selected.realm].name}</p><h3>${name}</h3><p>${brief}</p>
        <p class="oath${progress.oaths[number] ? ' kept' : ''}">${icon('seal')}${progress.oaths[number] ? 'Oath kept' : 'Oath'}: ${oathText(selected)}.</p>
        <p class="brief-conditions">${rules.phase} · ${rules.weather} · ${selected.size} ${selected.style.replaceAll('-', ' ')}</p></div>
      <div class="brief-foes">${foes.map(([role, count]) => `<figure${role === newFoe ? ' class="fresh"' : ''}><img src="${portrait(role)}" alt=""><figcaption>${FOES[role].name}${count > 1 ? ' ×' + count : ''}</figcaption></figure>`).join('')}
        ${newAmmo.filter(() => number > 1).map((id) => `<figure class="fresh"><img src="./assets/ammo-${id}.webp" alt=""><figcaption>${ammoOf(id).name}</figcaption></figure>`).join('')}</div>
      <dl class="brief-goals">${[3, 2, 1].map((n) => `<div><dt>${starRow(n)}</dt><dd>${n === 1 ? 'Win' : '≤ ' + stars[n - 1] + ' gold'}</dd></div>`).join('')}
        ${progress.best[number] ? `<div><dt>Your best</dt><dd>${progress.best[number]} gold</dd></div>` : ''}</dl>
      <button class="primary-button march-button" id="begin-siege" data-analytics-cta="campaign_begin" data-analytics-action="start_game">Begin siege</button>`;
    for (const camp of realms.querySelectorAll('.camp')) camp.setAttribute('aria-pressed', String(+camp.dataset.siege === number));
  }

  function refresh() {
    $('stars-won').textContent = starsWon(progress) + ' / ' + SIEGES.length * 3;
    const spare = starsLeft(progress);
    const best = dailyBest();
    $('feats-button').querySelector('span').textContent = 'Feats ' + feats.length + '/' + FEATS.length;
    $('long-raid').querySelector('span').textContent = 'Long Raid' + (raid.run?.fort > 1 ? ' · fort ' + raid.run.fort : raid.best ? ' · best ' + raid.best : '');
    $('daily-siege').querySelector('span').textContent = 'Siege of the day' + (best ? ' · ' + best + ' gold' : '');
    const bargain = UPGRADES.some(({ id, costs }) => costs[progress.bought[id] || 0] <= spare);
    $('workshop-button').toggleAttribute('data-ready', bargain);
    for (const camp of realms.querySelectorAll('.camp')) {
      const siege = SIEGES[camp.dataset.siege - 1], open = isOpen(progress, siege.number), won = progress.stars[siege.number] || 0;
      camp.disabled = !open;
      camp.toggleAttribute('data-next', open && !won);
      camp.querySelector('.camp-stars').innerHTML = won ? starRow(won) : '';
      camp.toggleAttribute('data-sealed', Boolean(progress.oaths[siege.number]));
      camp.setAttribute('aria-label', `Siege ${siege.number}, ${siege.name}${open ? won ? `, ${won} of 3 stars${progress.oaths[siege.number] ? ', oath kept' : ''}` : '' : ', locked'}`);
    }
    for (const realm of realms.children) {
      const own = SIEGES.filter((siege) => siege.realm === +realm.dataset.realm);
      realm.toggleAttribute('data-locked', !isOpen(progress, own[0].number));
      realm.querySelector('.realm-stars').textContent = own.reduce((sum, s) => sum + (progress.stars[s.number] || 0), 0) + '/15';
    }
    showSiege();
  }

  function showWorkshop() {
    $('workshop').innerHTML = `<header><h3>Workshop</h3><p><b>${starsLeft(progress)}</b> ${icon('star')} to spend. Upgrades work in every siege of the March.</p></header>` +
      UPGRADES.map(({ id, name, effect, costs }) => {
        const level = progress.bought[id] || 0, cost = costs[level];
        return `<div class="upgrade"><div><b>${name}</b><small>${effect}</small></div>
          <span class="pips" role="img" aria-label="Level ${level} of ${costs.length}">${costs.map((_, i) => `<i${i < level ? ' class="won"' : ''}></i>`).join('')}</span>
          <button class="secondary-button" data-upgrade="${id}" ${!cost || starsLeft(progress) < cost ? 'disabled' : ''}>${cost ? cost + ' ' + icon('star') : 'Complete'}</button></div>`;
      }).join('');
  }

  realms.addEventListener('click', (event) => {
    const camp = event.target.closest('.camp');
    if (!camp || camp.disabled) return;
    const again = selected.number === +camp.dataset.siege;
    selected = SIEGES[camp.dataset.siege - 1];
    if (again && event.detail > 1) onMarch(selected);
    else showSiege();
  });
  $('siege-brief').addEventListener('click', (event) => { if (event.target.closest('#begin-siege')) onMarch(selected); });
  function showFeats() {
    $('feats').innerHTML = `<header><h3>Feats</h3><p>Earn them in any siege, on the March or off it.</p></header><ul>` +
      FEATS.map(({ id, name, text }) => `<li${feats.includes(id) ? ' class="won"' : ''}>${icon('trophy')}<div><b>${name}</b><small>${text}</small></div></li>`).join('') + '</ul>';
  }
  // The two panels share a corner of the map, so only one is open at a time.
  const panels = [['workshop', showWorkshop], ['feats', showFeats]];
  function togglePanel(chosen) {
    for (const [id, show] of panels) {
      const open = id === chosen && $(id).hidden;
      $(id).hidden = !open;
      $(id + '-button').setAttribute('aria-expanded', String(open));
      if (open) show();
    }
  }
  for (const [id] of panels) $(id + '-button').addEventListener('click', () => togglePanel(id));
  $('workshop').addEventListener('click', (event) => {
    const offer = event.target.closest('[data-upgrade]');
    if (!offer || !buy(progress, offer.dataset.upgrade)) return;
    save();
    showWorkshop();
    refresh();
    // The bought button may now be disabled; keep keyboard focus in the shop.
    ($('workshop').querySelector(`[data-upgrade="${offer.dataset.upgrade}"]:enabled`) ?? $('workshop-button')).focus();
  });
  $('free-siege').addEventListener('click', onFree);
  $('long-raid').addEventListener('click', onRaid);
  $('daily-siege').addEventListener('click', onDaily);
  $('close-map').addEventListener('click', () => dialog.close());

  return {
    open(siege) {
      selected = siege ?? nextSiege(progress);
      togglePanel();
      refresh();
      if (!dialog.open) dialog.showModal();
      realms.querySelector(`[data-siege="${selected.number}"]`).scrollIntoView({ block: 'nearest', inline: 'center' });
      $('begin-siege').focus();
    },
    portrait,
  };
}

const defeat = {
  engines: ['The engines are lost', 'Both catapults are in splinters. Deal with bombardiers, sappers and ogres first, or shoot what they throw out of the air.'],
  chest: ['The chest is empty', 'There is no gold left for another shot. Aim for posts and powder, and let the walls do the killing.'],
};

export function createReport({ onNext, onRetry, onMap, onReplay, onBoon }) {
  const dialog = $('result');
  dialog.addEventListener('click', (event) => {
    const boon = event.target.closest('[data-boon]')?.dataset.boon;
    const action = event.target.closest('[data-result]')?.dataset.result;
    if (boon) {
      dialog.close();
      onBoon(boon);
    }
    if (!action) return;
    dialog.close();
    ({ next: onNext, retry: onRetry, map: onMap, replay: onReplay })[action]();
  });
  const button = (action, label, main) => `<button class="${main ? 'primary' : 'secondary'}-button" data-result="${action}" data-analytics-cta="result_${action}" data-analytics-action="${action}">${label}</button>`;
  return {
    won(siege, { stars, spent, best, record, gained, oath, sealed }) {
      const last = siege.number === SIEGES.length, upcoming = SIEGES[siege.number];
      const goal = stars < 3 ? `Spend ${siege.stars[stars]} gold or less for the next star.` : 'Nobody will take it cheaper.';
      const lesson = !last && upcoming.newFoe ? `<p class="lesson"><b>Ahead: ${FOES[upcoming.newFoe].name}.</b> ${FOES[upcoming.newFoe].tip}</p>` : '';
      const gift = last ? '' : upcoming.newAmmo.map((id) => `<p class="lesson"><img src="./assets/ammo-${id}.webp" alt=""><span><b>New shot: ${ammoOf(id).name}.</b> It joins your crews at the next siege.</span></p>`).join('');
      $('result-body').innerHTML = `<p class="kicker">Siege ${siege.number} · ${siege.name}</p><h2 id="result-title">${last ? 'The March is won' : 'The fortress has fallen'}</h2>
        ${starRow(stars, 'large')}<p class="result-cost"><b>${spent} gold</b>${record ? ' · New best' : ' · Best ' + best}</p>
        <p>${last ? 'The Warlord’s banner is down and the king’s hall has a view again. ' : ''}${goal}${gained ? ` <b>+${gained} ${icon('star')}</b> for the workshop.` : ''}</p>
        <p class="oath${oath ? ' kept' : ''}">${icon('seal')}${sealed ? 'Oath kept, and sealed on the map' : oath ? 'Oath kept again' : 'Oath not kept'}: ${oathText(siege)}.</p>${lesson}${gift}
        <div class="result-actions">${last ? button('map', 'War map', true) : button('next', 'Next siege', true)}${button('retry', 'Try cheaper')}${button('replay', 'Watch again')}${last ? '' : button('map', 'War map')}</div>`;
      dialog.dataset.outcome = 'won';
      dialog.showModal();
    },
    lost(reason, siege) {
      const [title, advice] = defeat[reason];
      $('result-body').innerHTML = `<p class="kicker">${siege ? `Siege ${siege.number} · ${siege.name}` : 'Free siege'}</p><h2 id="result-title">${title}</h2><p>${advice}</p>
        <div class="result-actions">${button('retry', 'Try again', true)}${button('replay', 'Watch again')}${button('map', 'War map')}</div>`;
      dialog.dataset.outcome = 'lost';
      dialog.showModal();
    },
    raidWon(fort, { saved, spoils, run, boons }) {
      $('result-body').innerHTML = `<p class="kicker">The Long Raid · fort ${fort}</p><h2 id="result-title">The fort has fallen</h2>
        <p class="result-cost"><b>${run.gold} gold</b> · ${saved} saved + ${spoils} spoils</p>
        <p>Hull ${run.hull.left} left, ${run.hull.right} right, after a night of repairs. Take one boon to fort ${run.fort}.</p>
        <div class="boons">${boons.map(({ id, name, effect, icon: art }) => `<button class="boon" data-boon="${id}" data-analytics-cta="raid_boon" data-analytics-action="next">${icon(art)}<b>${name}</b><small>${effect}</small>${run.boons[id] ? `<i>${run.boons[id]} taken</i>` : ''}</button>`).join('')}</div><div class="result-actions">${button('replay', 'Watch again')}</div>`;
      dialog.dataset.outcome = 'won';
      dialog.showModal();
    },
    raidOver(reason, fort, best) {
      const [title, advice] = defeat[reason];
      $('result-body').innerHTML = `<p class="kicker">The Long Raid · fort ${fort}</p><h2 id="result-title">${title}</h2>
        <p class="result-cost"><b>${fort - 1} ${fort === 2 ? 'fort' : 'forts'} taken</b>${fort > best ? best ? ' · Your longest raid yet' : '' : ' · Your record ends at fort ' + best}</p><p>${advice}</p>
        <div class="result-actions">${button('retry', 'Raid again', true)}${button('replay', 'Watch again')}${button('map', 'War map')}</div>`;
      dialog.dataset.outcome = 'lost';
      dialog.showModal();
    },
    close() { if (dialog.open) dialog.close(); },
    get open() { return dialog.open; },
  };
}
