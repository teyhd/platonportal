import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Handlebars from 'handlebars';

const view = path => readFile(new URL('../views/' + path, import.meta.url), 'utf8');
const render = Handlebars.compile(await view('new.hbs'));
const options = {
  helpers: {
    eq: (left, right) => String(left) === String(right),
    and: (left, right) => left && right,
  },
  partials: {
    cardsAdmin: '',
    personalServices: await view('partials/personalServices.hbs'),
  },
};

function home(account, canManageCards) {
  return render({
    portalThemeAccount: account,
    canManageCards,
    isGuestHome: !account,
    catalogServices: [{ id: 8, cont: '/test', title: 'План "А" & Б' }],
  }, options);
}

test('only the selected account gets the finder, independent of management rights', () => {
  for (const account of [undefined, 101, 1000]) {
    const html = home(account, Boolean(account));
    assert.doesNotMatch(html, /data-service-finder|data-service-name|personal-services\.|finder-dialog/);
    assert.match(html, /href="\/test"/);
  }
});

test('mobile search opens in-page with labelled controls and no second server-rendered catalog', () => {
  const html = home(100, false);
  assert.match(html, /<button [^>]*aria-controls="finder-dialog"/);
  assert.match(html, /<dialog [^>]*id="finder-dialog" aria-label="Поиск сервисов"/);
  assert.match(html, /<input type="search"[^>]*autofocus[^>]*aria-controls="finder-mobile-results"/);
  assert.match(html, /aria-label="Очистить поиск"/);
  assert.match(html, /id="finder-mobile-results"><\/div>/);
  assert.equal(html.match(/href="\/test"/g)?.length, 1);
});

test('the finder keeps ordinary links and only exposes names from the supplied catalog', () => {
  for (const account of [100, '100']) {
    const html = home(account, account === 100);
    assert.match(html, /data-service-finder/);
    assert.match(html, /href="\/test"/);
    assert.match(html, /data-service-id="8" data-service-name="План &quot;А&quot; &amp; Б"/);
    assert.doesNotMatch(html, /camera-references|api\/oleg|micstreamer/);
  }
});
