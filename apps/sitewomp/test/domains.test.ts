import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { parseDomain } from '../src/domain.ts';
import { personIdOf } from '../src/site.ts';
import { Lab, Laptop, siteName } from './lab.ts';

const OWN = 'https://blog.sites.example';
let lab: Lab;

before(async () => {
  lab = await Lab.start();
  await lab.add(new Laptop(join(lab.root, 'ada')));
  await lab.add(new Laptop(join(lab.root, 'notes')), siteName('notes'));
});
after(() => lab.stop());

const add = (domain: string, name = 'blog') => lab.submit(`/sites/${name}/domains`, { domain });
const makeMain = (domain: string) => lab.submit('/sites/blog/main-domain', { domain });
const leadsTo = async (address: string) => {
  const { status, headers } = await lab.visit(address);
  return status === 302 ? headers.get('location') : status;
};
const hasCertificate = async (domain: string) =>
  (await lab.visit(`http://127.0.0.1:8794/domain-check?domain=${domain}`)).status === 200;

describe('a domain of a site', () => {
  it('leads to the main address, until it is the main one itself', async () => {
    assert.equal(await hasCertificate('ada.example'), false);
    await add('https://Ada.example/');
    await add('www.ada.example');
    assert.equal(await hasCertificate('ada.example'), true);
    assert.equal(await leadsTo('https://ada.example/about/?x=1'), `${OWN}/about/?x=1`);
    assert.equal(await leadsTo(`${OWN}/`), 200);

    await makeMain('ada.example');
    assert.equal(await leadsTo('https://ada.example/'), 200);
    assert.equal(await leadsTo('https://www.ada.example/about/'), 'https://ada.example/about/');
    assert.equal(await leadsTo(`${OWN}//evil.example/`), 'https://ada.example//evil.example/');
    assert.match(await (await lab.open('/')).text(), /href="https:\/\/ada\.example\/"/);

    await makeMain('');
    assert.equal(await leadsTo('https://ada.example/'), `${OWN}/`);
  });

  it('is gone when it is removed, also when it was the main one', async () => {
    await add('old.example');
    await makeMain('old.example');
    await lab.submit('/sites/blog/remove-domain', { domain: 'old.example' });
    assert.equal(await leadsTo('https://old.example/'), 404);
    assert.equal(await hasCertificate('old.example'), false);
    assert.equal(await leadsTo(`${OWN}/`), 200);
  });

  it('belongs to one site only', async () => {
    await add('one.example');
    const response = await add('one.example', 'notes');
    assert.equal(response.status, 409);
    assert.match(await response.text(), /A site here has this domain[\s\S]*/);
    await lab.submit('/sites/notes/remove-domain', { domain: 'one.example' });
    await lab.submit('/sites/notes/main-domain', { domain: 'one.example' });
    assert.equal(await leadsTo('https://one.example/'), `${OWN}/`);
    assert.equal(await leadsTo('https://notes.sites.example/'), 200);
  });

  it('is free again when its site is removed', async () => {
    lab.sites.add({ name: siteName('draft'), owner: personIdOf('ada'), remote: 'x' });
    await add('free.example', 'draft');
    await lab.submit('/sites/draft/remove');
    assert.equal((await add('free.example')).status, 303);
  });

  it('is not one of SiteWomp itself', async () => {
    for (const domain of [
      'sites.example',
      'x.sites.example',
      'site.example',
      'auth.example',
      '10.0.0.1',
      '',
    ]) {
      assert.equal((await add(domain)).status, 400, domain);
    }
  });
});

describe('a typed domain', () => {
  it('is read in the form that browsers send', () => {
    assert.equal(parseDomain(' WWW.Example.com '), 'www.example.com');
    assert.equal(parseDomain('https://example.com/page?x'), 'example.com');
    assert.equal(parseDomain('bücher.example'), 'xn--bcher-kva.example');
    for (const text of ['localhost', 'a b.example', '[::1]', '1.2.3.4', 'example.com.', 'a..b']) {
      assert.equal(parseDomain(text), undefined, text);
    }
  });
});
