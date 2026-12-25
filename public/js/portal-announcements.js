const endpoint = '/api/portal-announcements';
const root = document.querySelector('[data-portal-announcements]');

if (root) {
  initCards(root);
  const editor = root.querySelector('[data-announcement-editor]');
  if (editor) initEditor(root, editor);
}

function initCards(section) {
  function fit(card) {
    if (!card.hasAttribute('data-compact') || !card.offsetWidth) return;
    const text = card.querySelector('[data-announcement-copy]');
    const more = card.querySelector('[data-announcement-more]');
    const overflows = Array.from(text.children).some(line => line.scrollHeight > line.clientHeight + 1);
    if (!overflows && more === document.activeElement) return;
    more.hidden = !overflows;
  }

  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) fit(target.closest('[data-announcement-card]'));
  });

  function observe(card) {
    card.toggleAttribute('data-compact', true);
    const copy = card.querySelector('[data-announcement-copy]');
    for (const line of copy.children) observer.observe(line);
    fit(card);
  }

  function currentCards() {
    return section.querySelectorAll('[data-announcement-card]');
  }

  for (const card of currentCards()) observe(card);
  document.fonts?.ready.then(() => currentCards().forEach(fit));

  section.addEventListener('click', event => {
    const more = event.target.closest('[data-announcement-more]');
    if (!more) return;
    const card = more.closest('[data-announcement-card]');
    const compact = card.toggleAttribute('data-compact');
    more.setAttribute('aria-expanded', String(!compact));
    more.textContent = compact ? 'Читать полностью' : 'Свернуть текст';
    fit(card);
    if (compact) more.scrollIntoView({ block: 'nearest' });
    else card.querySelector('[data-announcement-title]').focus();
  });
  section.addEventListener('error', event => {
    if (event.target.matches('[data-announcement-image]')) event.target.hidden = true;
  }, true);

  section.addEventListener('announcements:updated', () => {
    observer.disconnect();
    for (const card of currentCards()) observe(card);
  });
}

const errorMessages = {
  sign_in_required: 'Войдите на портал снова, чтобы продолжить.',
  forbidden: 'Вашей учётной записи недоступно редактирование объявлений.',
  invalid_request: 'Не удалось сохранить объявление. Проверьте поля и повторите попытку.',
  invalid_text: 'Заполните заголовок и описание.',
  text_too_large: 'Текст слишком большой для сохранения. Сократите заголовок или описание.',
  invalid_image: 'Не удалось обработать изображение. Выберите другой файл.',
  image_too_large: 'Изображение слишком большое. Попробуйте выбрать другой файл.',
  request_too_large: 'Объявление слишком большое для сохранения. Сократите текст или замените изображение.',
  not_found: 'Объявление уже удалено. Скопируйте изменения перед возвратом к списку.',
  stale_version: 'Объявление изменили в другом окне. Скопируйте изменения, вернитесь к списку и откройте его заново.',
  announcements_unavailable: 'Не удалось связаться с порталом. Повторите попытку.',
};

async function request(path = endpoint, method = 'GET', data) {
  const response = await fetch(path, method === 'GET' ? { cache: 'no-store' } : {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Portal-Announcements': '1' },
    body: JSON.stringify(data),
  });
  if (response.status === 204) return;
  const result = await response.json().catch(() => undefined);
  if (!response.ok || !result) {
    const error = result?.error || (response.status === 413 ? 'request_too_large' : 'announcements_unavailable');
    throw new Error(error);
  }
  return result;
}

function showMessage(node, message = '') {
  node.textContent = message;
  node.hidden = !message;
}

function renderFeed(section, items) {
  const featured = section.querySelector('[data-announcement-featured]');
  const older = section.querySelector('[data-announcement-older]');
  const archive = section.querySelector('[data-announcement-archive]');
  const template = section.querySelector('[data-announcement-template]');

  function card(item) {
    const node = template.content.firstElementChild.cloneNode(true);
    const copy = node.querySelector('[data-announcement-copy]');
    copy.id = `announcement-copy-${item.id}`;
    node.querySelector('[data-announcement-title]').textContent = item.title;
    node.querySelector('[data-announcement-description]').textContent = item.description;
    node.querySelector('[data-announcement-more]').setAttribute('aria-controls', copy.id);
    const image = node.querySelector('[data-announcement-image]');
    if (item.imageUrl) {
      image.src = item.imageUrl;
      image.hidden = false;
    }
    return node;
  }

  featured.replaceChildren(...items.slice(0, 2).map(card));
  const archived = document.createDocumentFragment();
  for (const item of items.slice(2)) archived.append(card(item));
  archive.replaceChildren(archived);
  featured.hidden = !items.length;
  older.hidden = items.length <= 2;
  section.querySelector('[data-announcement-empty]').hidden = items.length > 0;
  section.dispatchEvent(new Event('announcements:updated'));
}

function initEditor(section, dialog) {
  const $ = selector => dialog.querySelector(selector);
  const trigger = section.querySelector('[data-announcement-editor-open]');
  const close = $('[data-announcement-editor-close]');
  const library = $('[data-announcement-library]');
  const libraryStatus = $('[data-announcement-library-status]');
  const list = $('[data-announcement-list]');
  const create = $('[data-announcement-new]');
  const retry = $('[data-announcement-retry]');
  const form = $('[data-announcement-form]');
  const title = form.elements.namedItem('title');
  const description = form.elements.namedItem('description');
  const image = form.elements.namedItem('image');
  const preview = $('[data-announcement-preview]');
  const imageStatus = $('[data-announcement-image-status]');
  const removeImage = $('[data-announcement-remove-image]');
  const save = $('[data-announcement-save]');
  const remove = $('[data-announcement-delete]');
  const message = $('[data-announcement-error]');

  let items = [];
  let current;
  let imageChange;
  let imageRevision = 0;
  let imagePending = false;
  let saving = false;
  let needsReload = false;
  let loadRevision = 0;

  function renderLibrary() {
    const rows = document.createDocumentFragment();
    for (const item of items) {
      const row = document.createElement('li');
      const button = document.createElement('button');
      const label = document.createElement('span');
      const arrow = document.createElement('span');
      button.type = 'button';
      label.className = 'portal-announcements-dialog__list-title';
      label.textContent = item.title;
      arrow.className = 'portal-announcements-dialog__list-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '›';
      button.append(label, arrow);
      button.addEventListener('click', () => openForm(item));
      row.append(button);
      rows.append(row);
    }
    list.replaceChildren(rows);
  }

  async function loadLibrary() {
    const revision = ++loadRevision;
    create.disabled = true;
    retry.hidden = true;
    list.replaceChildren();
    showMessage(libraryStatus, 'Загружаем объявления…');
    try {
      const result = await request();
      if (revision !== loadRevision) return;
      items = result.items;
      needsReload = false;
      renderLibrary();
      renderFeed(section, items);
      create.disabled = false;
      showMessage(libraryStatus, items.length ? '' : 'Пока нет объявлений.');
    } catch (error) {
      if (revision !== loadRevision) return;
      retry.hidden = false;
      showMessage(libraryStatus, errorMessages[error.message] || errorMessages.announcements_unavailable);
    }
  }

  function updateImage() {
    const src = imageChange === undefined ? current?.imageUrl : imageChange;
    preview.hidden = !src;
    removeImage.hidden = !src;
    if (src) preview.src = src;
    else preview.removeAttribute('src');
  }

  function resetImage() {
    imageRevision++;
    imagePending = false;
    imageChange = undefined;
    image.value = '';
    showMessage(imageStatus);
    updateImage();
  }

  function openForm(item) {
    current = item;
    resetImage();
    title.value = item?.title ?? '';
    description.value = item?.description ?? '';
    $('[data-announcement-form-title]').textContent = item ? 'Редактировать объявление' : 'Новое объявление';
    save.textContent = item ? 'Сохранить' : 'Опубликовать';
    remove.hidden = !item;
    showMessage(message);
    library.hidden = true;
    form.hidden = false;
    title.focus();
  }

  function showLibrary(status) {
    current = undefined;
    resetImage();
    form.hidden = true;
    library.hidden = false;
    renderLibrary();
    showMessage(libraryStatus, status || (items.length ? '' : 'Пока нет объявлений.'));
  }

  function canLeave() {
    if (saving) return false;
    if (form.hidden) return true;
    const changed = title.value.trim() !== (current?.title ?? '') || description.value.trim() !== (current?.description ?? '') ||
      imagePending || imageChange !== undefined;
    return !changed || window.confirm('Закрыть без сохранения изменений?');
  }

  function setSaving(value) {
    saving = value;
    close.disabled = value;
    for (const control of form.elements) control.disabled = value;
    save.disabled = value || imagePending;
  }

  async function mutate(method, data) {
    const entry = current;
    const path = entry ? `${endpoint}/${encodeURIComponent(entry.id)}` : endpoint;
    setSaving(true);
    showMessage(message);
    try {
      const result = await request(path, method, data);
      if (method === 'DELETE') items = items.filter(item => item.id !== entry.id);
      else if (method === 'POST') items = [result.item, ...items];
      else items = items.map(item => item.id === entry.id ? result.item : item);
      renderFeed(section, items);
      showLibrary(method === 'DELETE' ? 'Объявление удалено.' : method === 'POST' ? 'Объявление опубликовано.' : 'Изменения сохранены.');
      (list.querySelector('button') || create).focus();
    } catch (error) {
      needsReload ||= ['not_found', 'stale_version'].includes(error.message);
      showMessage(message, errorMessages[error.message] || errorMessages.announcements_unavailable);
    } finally {
      setSaving(false);
    }
  }

  trigger.addEventListener('click', () => {
    form.hidden = true;
    library.hidden = false;
    dialog.showModal();
    close.focus();
    loadLibrary();
  });
  close.addEventListener('click', () => { if (canLeave()) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (!canLeave()) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    loadRevision++;
    resetImage();
    trigger.focus();
  });
  create.addEventListener('click', () => openForm());
  retry.addEventListener('click', loadLibrary);
  $('[data-announcement-back]').addEventListener('click', () => {
    if (!canLeave()) return;
    showLibrary();
    if (needsReload) {
      close.focus();
      loadLibrary();
    } else create.focus();
  });
  image.addEventListener('change', async () => {
    const file = image.files[0];
    if (!file) return;
    const revision = ++imageRevision;
    imagePending = true;
    save.disabled = true;
    showMessage(imageStatus, 'Готовим изображение…');
    try {
      const data = await prepareImage(file);
      if (revision !== imageRevision) return;
      imageChange = data;
      updateImage();
      showMessage(imageStatus, 'Изображение готово к сохранению.');
    } catch (error) {
      if (revision !== imageRevision) return;
      image.value = '';
      showMessage(imageStatus, errorMessages[error.message] || errorMessages.invalid_image);
    } finally {
      if (revision === imageRevision) {
        imagePending = false;
        save.disabled = saving;
      }
    }
  });
  removeImage.addEventListener('click', () => {
    resetImage();
    imageChange = current?.imageUrl ? null : undefined;
    updateImage();
    image.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (saving || imagePending) return;
    const data = { title: title.value.trim(), description: description.value.trim() };
    if (!data.title || !data.description) {
      showMessage(message, errorMessages.invalid_text);
      (data.title ? description : title).focus();
      return;
    }
    if (imageChange !== undefined) data.image = imageChange;
    if (current) data.updatedAt = current.updatedAt;
    mutate(current ? 'PUT' : 'POST', data);
  });
  remove.addEventListener('click', () => {
    if (!saving && window.confirm('Удалить это объявление с главной страницы?')) {
      mutate('DELETE', { updatedAt: current.updatedAt });
    }
  });
}

async function prepareImage(file) {
  if (file.size > 30 * 1024 * 1024) throw new Error('image_too_large');
  const url = URL.createObjectURL(file);
  const source = new Image();
  try {
    source.src = url;
    await source.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    let scale = Math.min(1, 1600 / Math.max(source.naturalWidth, source.naturalHeight));
    for (let attempt = 0; attempt < 5; attempt++) {
      canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const quality = .87 - attempt * .06;
      let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
      if (blob?.type !== 'image/webp') blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob?.size && blob.size <= 550 * 1024) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener('load', () => resolve(reader.result));
          reader.addEventListener('error', reject);
          reader.readAsDataURL(blob);
        });
      }
      scale *= .8;
    }
    throw new Error('image_too_large');
  } finally {
    URL.revokeObjectURL(url);
  }
}
