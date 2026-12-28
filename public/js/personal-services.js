(() => {
  const finder = document.querySelector('[data-service-finder]');
  const catalog = document.querySelector('[data-catalog]');
  if (!finder || !catalog) return;

  const input = finder.querySelector('input');
  const results = finder.querySelector('#finder-results');
  const status = finder.querySelector('[role="status"]');
  const template = finder.querySelector('template');
  const storageKey = 'portal-pins:' + document.documentElement.dataset.themeAccount;
  const normalize = value => value.toLowerCase().replaceAll('ё', 'е').trim();
  const latin = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
  const cyrillic = 'йцукенгшщзхъфывапролджэячсмитьбю';
  const switchLayout = word => [...word].map(key => cyrillic[latin.indexOf(key)] || key).join('');
  const aliases = [
    ['camera', 'камера камеры камер наблюдение лица фото'],
    ['micstreamer', 'микрофон записи аудио прослушивание'],
    ['goals', 'задачи цели'],
    ['portrait', 'профиль'],
    ['tech.', 'поддержка техпомощь заявки'],
  ];

  // Only index links already rendered for this session. A stored ID never grants access.
  const grid = catalog.querySelector('a[data-service-name]')?.parentElement;
  if (!grid) return;
  const links = [...grid.querySelectorAll('a[data-catalog-card]')];
  const extraLinks = document.querySelectorAll(
    '[data-lesson-room-panel] a[href], main a[href="/users"], main a[href="/conf"]'
  );
  const seen = new Set();
  const services = [];
  for (const link of [...links, ...extraLinks]) {
    if (!grid.contains(link) && links.some(card => card.href === link.href)) continue;
    const name = (link.dataset.serviceName || link.textContent).trim();
    const identity = name + '\n' + link.href;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const id = link.dataset.serviceId || link.hash || link.pathname;
    const address = normalize(link.host + link.pathname + link.hash);
    const keywords = aliases.filter(([part]) => address.includes(part)).map(([, words]) => words);
    const text = normalize([name, address, ...keywords].join(' '));
    services.push({ id, name, link, text, inCatalog: grid.contains(link) });
  }
  if (!links.some(link => link.dataset.serviceClick)) {
    services.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }

  function readPins() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (Array.isArray(saved) && saved.every(id => typeof id === 'string')) return new Set(saved);
    } catch { /* Storage can be disabled. Keep the shortcuts usable in memory. */ }
    return new Set(finder.dataset.defaultPins.split(' '));
  }
  let pins = readPins();

  function updatePin(button, service) {
    const pressed = pins.has(service.id);
    button.setAttribute('aria-pressed', String(pressed));
    button.setAttribute('aria-label', 'Закрепить «' + service.name + '»');
    button.title = pressed ? 'Открепить' : 'Закрепить в быстром доступе';
  }

  function makeRow(service, inCatalog) {
    const { name, link, id } = service;
    const row = template.content.firstElementChild.cloneNode(true);
    const anchor = inCatalog ? link : row.querySelector('a');
    const label = row.querySelector('.service-row__name');
    const button = row.querySelector('button');
    const icon = link.querySelector('img');
    label.textContent = name;
    if (inCatalog) {
      anchor.className = 'service-row__link';
      anchor.replaceChildren(label);
      row.querySelector('a').replaceWith(anchor);
    } else {
      anchor.setAttribute('href', link.getAttribute('href'));
      if (link.dataset.serviceClick) anchor.dataset.serviceClick = link.dataset.serviceClick;
      anchor.title = link.title || name;
    }
    if (icon) anchor.prepend(inCatalog ? icon : icon.cloneNode());
    updatePin(button, service);
    button.addEventListener('click', () => {
      if (pins.has(id)) pins.delete(id);
      else pins.add(id);
      try { localStorage.setItem(storageKey, JSON.stringify([...pins])); }
      catch { /* Use the in-memory set until the page is reloaded. */ }
      if (service.pinButton) updatePin(service.pinButton, service);
      const index = [...results.children].indexOf(row);
      refresh();
      if (!inCatalog) {
        const next = results.children[index] || results.lastElementChild;
        (next?.querySelector('button') || input).focus({ preventScroll: true });
      }
    });
    if (inCatalog) service.pinButton = button;
    return row;
  }

  function refresh() {
    const query = normalize(input.value);
    const words = query.replace(/^https?:\/\//, '').split(/\s+/).map(word => [word, switchLayout(word)]);
    const matches = query
      ? services.filter(item => words.every(([word, alt]) => item.text.includes(word) || item.text.includes(alt)))
      : [...pins].map(id => services.find(item => item.id === id)).filter(Boolean);
    results.replaceChildren(...matches.map(item => makeRow(item, false)));
    if (query) {
      status.textContent = matches.length ? 'Найдено сервисов — ' + matches.length : 'Ничего не найдено. Попробуйте другое название.';
    } else {
      status.textContent = matches.length ? '' : 'Нажмите звезду рядом с сервисом, чтобы закрепить его здесь.';
    }
  }

  grid.replaceChildren(...services.filter(item => item.inCatalog).map(item => makeRow(item, true)));
  grid.className = 'service-list';
  finder.hidden = false;
  if (/Mac|iPhone|iPad/.test(navigator.platform)) finder.querySelector('kbd').textContent = '⌘ K';
  input.addEventListener('input', refresh);
  finder.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      input.value = '';
      refresh();
      input.focus();
    } else if (event.key === 'Enter' && event.target === input && normalize(input.value)) {
      event.preventDefault();
      const first = results.querySelector('a');
      if (results.childElementCount === 1) first.click();
      else first?.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const row = event.target.closest('.service-row');
      const next = event.key === 'ArrowDown'
        ? (row ? row.nextElementSibling : results.firstElementChild)
        : row?.previousElementSibling;
      event.preventDefault();
      (next?.querySelector('a') || input).focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (!(event.metaKey || event.ctrlKey) || event.code !== 'KeyK' || event.altKey || event.shiftKey ||
        event.defaultPrevented || event.isComposing || event.target.isContentEditable ||
        event.target.closest('input, textarea, select, [role="dialog"]') || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    finder.scrollIntoView({ block: 'start' });
    input.focus({ preventScroll: true });
    input.select();
  });
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    pins = readPins();
    for (const item of services) {
      if (item.pinButton) updatePin(item.pinButton, item);
    }
    refresh();
  });
  refresh();
})();
