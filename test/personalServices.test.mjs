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
    assert.doesNotMatch(html, /data-service-finder|data-service-name|personal-services\./);
    assert.match(html, /href="\/test"/);
  }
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
