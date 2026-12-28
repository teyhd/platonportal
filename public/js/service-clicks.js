(() => {
  function record(event) {
    if (event.defaultPrevented || event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const ticket = event.target.closest('a[data-service-click]')?.dataset.serviceClick;
    if (!ticket) return;
    const url = '/api/catalog/click';
    if (!navigator.sendBeacon?.(url, ticket)) {
      fetch(url, { method: 'POST', body: ticket, keepalive: true }).catch(() => {});
    }
  }

  document.addEventListener('click', record);
  document.addEventListener('auxclick', record);
})();
