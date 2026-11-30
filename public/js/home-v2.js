const page = document.querySelector('.home-v2');
const sign = document.querySelector('.passage-nav');
const links = [...sign.querySelectorAll('a')];
const stops = links.map(link => document.getElementById(link.hash.slice(1)));
const catalog = document.querySelector('.directory');
const school = document.querySelector('.school');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let pendingFrame = 0;
let activeStop = -1;
let previousLight = '';
let activeJump = null;

function lightAt(sectionTop, viewportHeight) {
  return Math.max(0, Math.min(1, (viewportHeight * .82 - sectionTop) / (viewportHeight * .55)));
}

function updatePassage() {
  pendingFrame = 0;
  const height = window.innerHeight;
  if (activeJump && Math.abs(window.scrollY - activeJump.top) <= 2) activeJump = null;
  const catalogTop = catalog.getBoundingClientRect().top;
  const schoolTop = school.getBoundingClientRect().top;
  const signHeight = sign.offsetHeight;
  const readingLine = Math.max(signHeight + 28, height * .32);
  const maxScroll = document.documentElement.scrollHeight - height;
  const atEnd = window.scrollY > 0 && window.scrollY >= maxScroll - 2;
  const catalogClamped = atEnd && location.hash === '#services'
    && stops[1].getBoundingClientRect().top >= signHeight;

  let nextStop = 0;
  if (catalogClamped) nextStop = 1;
  else if (schoolTop <= readingLine || (atEnd && schoolTop < height * .82)) nextStop = 2;
  else if (catalogTop <= readingLine) nextStop = 1;

  if (maxScroll <= 1) {
    nextStop = Math.max(0, links.findIndex(link => link.hash === location.hash));
  }

  if (nextStop !== activeStop) {
    links[activeStop]?.removeAttribute('aria-current');
    links[nextStop].setAttribute('aria-current', 'location');
    sign.style.setProperty('--active-stop', nextStop);
    activeStop = nextStop;
  }

  if (reducedMotion.matches) return;
  const approachingCatalog = lightAt(catalogTop, height);
  const approachingSchool = lightAt(schoolTop, height);
  const light = [approachingCatalog, approachingCatalog * (1 - approachingSchool), approachingSchool]
    .map(value => value.toFixed(3));
  const nextLight = light.join('/');
  if (nextLight === previousLight) return;

  page.style.setProperty('--corridor-progress', light[0]);
  page.style.setProperty('--catalog-light', light[1]);
  page.style.setProperty('--school-light', light[2]);
  previousLight = nextLight;
}

function scheduleUpdate() {
  if (!pendingFrame) pendingFrame = requestAnimationFrame(updatePassage);
}

function moveToStop(stop, behavior) {
  const margin = parseFloat(getComputedStyle(stop).scrollMarginTop);
  const requestedTop = window.scrollY + stop.getBoundingClientRect().top - margin;
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const top = Math.max(0, Math.min(maxScroll, requestedTop));

  // Stop an in-flight jump before moving focus and starting the next one.
  window.scrollTo({ top: window.scrollY, behavior: 'auto' });
  stop.focus({ preventScroll: true });
  activeJump = behavior === 'smooth' ? { stop, top } : null;
  window.scrollTo({ top, behavior });
  scheduleUpdate();
}

document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey
    || event.metaKey || event.shiftKey) return;

  const link = event.target.closest('a[href^="#"]:not([download])');
  if (!link || (link.target && link.target !== '_self')) return;

  const index = links.findIndex(destination => destination.hash === link.hash);
  if (index === -1) return;

  event.preventDefault();
  if (location.hash !== link.hash) history.pushState(null, '', link.hash);
  moveToStop(stops[index], reducedMotion.matches ? 'auto' : 'smooth');
});

window.addEventListener('popstate', () => {
  const { hash } = location;
  const index = links.findIndex(link => link.hash === hash);
  if (index < 0) return scheduleUpdate();
  requestAnimationFrame(() => {
    if (location.hash === hash) moveToStop(stops[index], 'auto');
  });
});

function releaseJump() {
  activeJump = null;
}

window.addEventListener('wheel', releaseJump, { passive: true });
window.addEventListener('pointerdown', releaseJump, { passive: true });
window.addEventListener('keydown', releaseJump, { passive: true });
window.addEventListener('scroll', scheduleUpdate, { passive: true });
window.addEventListener('resize', scheduleUpdate);
window.addEventListener('pageshow', scheduleUpdate);
window.addEventListener('hashchange', scheduleUpdate);

const sectionSize = new ResizeObserver(scheduleUpdate);
sectionSize.observe(page);

reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches && activeJump) moveToStop(activeJump.stop, 'auto');
  page.style.removeProperty('--corridor-progress');
  page.style.removeProperty('--catalog-light');
  page.style.removeProperty('--school-light');
  previousLight = '';
  scheduleUpdate();
});

updatePassage();
