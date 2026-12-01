import { normalizePortalUrl } from './nginxServices.mjs';

// The service directory and the portal menu have no shared ID.
const SERVICE_MENU = new Map([
  ['portal', ['/users', 'Управление пользователями']],
  ['bookpc', ['https://pc.platoniks.ru/', 'Аренда ПК']],
  ['report', ['https://rep.platoniks.ru/', 'Прогресс репорт']],
  ['rasp', ['https://rasp.platoniks.ru/', 'Расписание']],
  ['msg', ['https://msg.platoniks.ru/', 'Балалайка']],
  ['pdiary', ['https://diary.platoniks.ru/', 'Дневник']],
  ['buy', ['https://buy.platoniks.ru/', 'Закупки']],
  ['atten', ['https://stud.platoniks.ru/', 'Посещаемость']],
  ['vote', ['https://vote.platoniks.ru/', 'Анонимное голосование']],
  ['calendar', ['https://event.platoniks.ru/', 'Мероприятия Школы']],
  ['chess', ['https://chess.platoniks.ru/', 'Шахматы']],
  ['zayavki', ['https://tech.platoniks.ru/', 'Тех. помощь']],
  ['main', ['https://main.platoniks.ru/private', 'Личный дашборд']],
  ['info', ['https://info.platoniks.ru/', 'Схема инфраструктуры']],
  ['proj', ['https://proj.platoniks.ru/', 'Наши работы']],
  ['points', ['https://points.platoniks.ru/', 'Геймификация']],
  ['harmony-admin', ['https://harmony.platoniks.ru/', 'Управление']],
  ['attendance', [null, 'Посещаемость — прежний сервис']],
  ['trainers', ['https://exe.platoniks.ru/', 'Тренажёры']],
]);

function menuTarget(href) {
  const url = normalizePortalUrl(href);
  return url && `${url.domain}${url.pathname}`;
}

const byTitle = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

export function getUserAccessServices(services, cards) {
  const menuCards = new Map();
  for (const card of cards) {
    if (Number(card.type) !== 0) continue;
    const target = menuTarget(card.cont);
    const title = String(card.title ?? '').trim();
    if (!target || !title) continue;
    const visible = Number(card.shows) === 1;
    const previous = menuCards.get(target);
    if (!previous || (visible && !previous.visible)) menuCards.set(target, { title, visible });
  }

  return services.filter(service => Number(service.types) === 0).map(service => {
    const [href, fallback] = SERVICE_MENU.get(service.name) ?? [];
    const menuTitle = menuCards.get(menuTarget(href))?.title ?? fallback;
    return { ...service, menuTitle: menuTitle === service.name ? undefined : menuTitle };
  }).sort((a, b) => byTitle.compare(a.menuTitle ?? a.name, b.menuTitle ?? b.name));
}
