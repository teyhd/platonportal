export function setupAssignments(request, reload) {
  const open = document.querySelector('.pc-assign-open');
  if (!open) return;
  const dialog = document.querySelector('#pc-assignments');
  const get = key => dialog.querySelector(`[data-${key}]`);
  const title = dialog.querySelector('h3');
  const overview = get('overview');
  const list = get('list');
  const editor = get('editor');
  const { computer, label, room, showInImportant } = editor.elements;
  const confirm = get('confirm');
  const status = get('status');
  const retry = get('reload');
  let devices = [];
  let editing;
  let busy = false;
  let needsReload = false;

  function notify(text, error = false) {
    status.textContent = text;
    status.toggleAttribute('data-error', error);
  }

  function show(view, heading) {
    title.textContent = heading;
    for (const section of [overview, editor, confirm, retry]) section.hidden = section !== view;
    notify('');
    dialog.scrollTop = 0;
  }

  function renderList() {
    const focused = document.activeElement?.dataset.editId;
    const rows = [];
    for (const device of devices) {
      if (!device.assignment) continue;
      const { label, room, showInImportant } = device.assignment;
      const row = get('row').content.firstElementChild.cloneNode(true);
      const edit = row.querySelector('button');
      edit.dataset.editId = device.id;
      edit.setAttribute('aria-label', `Изменить закрепление ПК №${device.id}, ${label}`);
      row.querySelector('strong').textContent = device.id;
      row.querySelector('[data-label]').textContent = label;
      const location = row.querySelector('[data-location]');
      if (room) location.textContent = `Кабинет ${room}${showInImportant ? ' · в разделе «Актуально»' : ''}`;
      edit.addEventListener('click', () => editAssignment(device));
      rows.push(row);
    }
    list.replaceChildren(...rows);
    get('empty').hidden = rows.length > 0;
    const allAssigned = devices.every(device => device.assignment);
    get('add').disabled = allAssigned;
    get('add-label').textContent = allAssigned ? 'Нет ноутбуков для закрепления' : 'Закрепить ноутбук';
    if (focused) list.querySelector(`[data-edit-id="${focused}"]`)?.focus({ preventScroll: true });
  }

  function showList() {
    show(overview, 'Закрепления ПК');
    renderList();
    const previous = list.querySelector(`[data-edit-id="${editing?.id}"]`);
    editing = undefined;
    if (dialog.open) (previous || list.querySelector('button') || get('add')).focus();
  }

  function updateFields() {
    const selected = devices.find(device => device.id === Number(computer.value));
    get('occupied').hidden = selected?.state !== 'occupied';
    room.required = showInImportant.checked;
    room.placeholder = room.required ? 'Укажите кабинет' : 'Необязательно';
  }

  function editAssignment(device) {
    editing = device;
    const assignment = device?.assignment;
    show(editor, device ? `Закрепление ПК №${device.id}` : 'Закрепить ноутбук');
    get('device').hidden = Boolean(device);
    computer.replaceChildren(new Option('Выберите ноутбук', ''));
    for (const item of device ? [device] : devices.filter(item => !item.assignment)) {
      const suffix = item.state === 'occupied' ? ' · в аренде' : '';
      computer.add(new Option(`Ноутбук №${item.id}${suffix}`, item.id));
    }
    computer.value = device?.id ?? '';
    label.value = assignment?.label ?? '';
    room.value = assignment?.room ?? '';
    showInImportant.checked = Boolean(assignment?.showInImportant);
    get('remove').hidden = !device;
    get('save').textContent = device ? 'Сохранить' : 'Закрепить';
    updateFields();
    (device ? label : computer).focus();
  }

  function setBusy(value) {
    busy = value;
    editor.querySelector('fieldset').disabled = busy;
    for (const control of [get('close'), get('release'), get('keep'), retry]) control.disabled = busy;
  }

  async function save(assignment) {
    if (busy) return;
    const computerId = Number(computer.value);
    const change = {
      requestId: crypto.randomUUID(), computer_id: computerId,
      version: editing?.assignment.version ?? null, assignment,
    };
    setBusy(true);
    notify('Сохраняем…');
    let result = assignment ? `Закрепление ПК №${computerId} сохранено.` : `Закрепление ПК №${computerId} снято.`;
    let failed = false;
    try {
      await request('/assignment', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
      });
    } catch (error) {
      if (error.status === 400) {
        setBusy(false);
        notify('Проверьте номер ноутбука, имя и кабинет.', true);
        return;
      }
      failed = true;
      if (error.message === 'assignment_changed') result = 'Закрепление уже изменили. Проверьте актуальные данные.';
      else if (error.status === 401 || error.status === 403) result = 'Нет доступа к управлению закреплениями.';
      else if (error.status === 404 || error.status === 409) result = 'Ноутбук недоступен для закрепления.';
      else result = 'Не удалось подтвердить сохранение. Проверьте список.';
    }
    needsReload = true;
    const refreshed = await reload();
    needsReload = !refreshed;
    setBusy(false);
    if (!dialog.open) return;
    if (refreshed) showList();
    else show(retry, 'Закрепления ПК');
    notify(result, failed);
  }

  open.addEventListener('click', () => {
    if (needsReload) show(retry, 'Закрепления ПК');
    else showList();
    dialog.showModal();
    if (needsReload) retry.click();
  });
  get('close').addEventListener('click', () => dialog.close());
  get('add').addEventListener('click', () => editAssignment());
  get('back').addEventListener('click', showList);
  get('remove').addEventListener('click', () => {
    show(confirm, `Снять закрепление ПК №${editing.id}?`);
    const rental = editing.state === 'occupied' ? ' Текущая аренда сохранится.' : '';
    get('question').textContent = `Убрать «${editing.assignment.label}» из списка закреплений?${rental}`;
    get('keep').focus();
  });
  get('keep').addEventListener('click', () => {
    show(editor, `Закрепление ПК №${editing.id}`);
    get('remove').focus();
  });
  get('release').addEventListener('click', () => save(null));
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
    else if (!confirm.hidden) {
      event.preventDefault();
      get('keep').click();
    }
  });
  computer.addEventListener('change', updateFields);
  showInImportant.addEventListener('change', updateFields);
  editor.addEventListener('submit', event => {
    event.preventDefault();
    const name = label.value.trim();
    const location = room.value.trim();
    if (!name || (showInImportant.checked && !location)) {
      notify(!name ? 'Укажите сотрудника.' : 'Укажите кабинет для раздела «Актуально».', true);
      (!name ? label : room).focus();
      return;
    }
    save({ label: name, ...(location && { room: location }), showInImportant: showInImportant.checked });
  });
  retry.addEventListener('click', async () => {
    setBusy(true);
    notify('Обновляем список…');
    const refreshed = await reload();
    setBusy(false);
    if (refreshed) showList();
    else notify('Не удалось обновить список. Повторите попытку.', true);
  });

  return {
    update(inventory, allowed) {
      needsReload = false;
      open.hidden = !allowed;
      devices = allowed ? inventory : [];
      if (!allowed) {
        dialog.close();
        editor.reset();
        list.replaceChildren();
        editing = undefined;
      } else if (dialog.open && !busy) {
        if (!overview.hidden) renderList();
        else if (!editor.hidden) updateFields();
        else if (!retry.hidden) showList();
      }
    },
  };
}
