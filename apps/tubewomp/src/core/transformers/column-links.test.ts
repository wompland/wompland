import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stubContext } from '../testing.ts';
import { columnLinksTransformer } from './column-links.ts';

// The shape of https://nownownow.com/nownownow.txt.
const NOW = [
  'name\tcity\tstate\tcountry\tcreated\tupdated\tchecked\turl',
  'Ada\tHarrisburg\tPA\tUS\t2015-10-30\t2025-10-07\t2026-12-04\thttps://ada.example/now',
  'Bob\tDelft\t\tNL\t2015-10-30\t2026-04-05\t2026-12-22\thttps://bob.example/now#top',
  'Cleo\tOslo\t\tNO\t2016-01-01\t2026-06-01\t2026-12-22\tnot a url',
  'Dan\tAustin\tTX\tUS\t2016-01-01\t2026-06-01\t2026-12-22\thttps://dan.example/now',
  'Dan again\tAustin\tTX\tUS\t2016-01-01\t\t2026-12-22\thttps://dan.example/now',
  '',
].join('\n');

async function links(config: unknown, text = NOW): Promise<unknown> {
  const value = { format: 'text', list: false, data: { text } } as const;
  const parsed = columnLinksTransformer.configSchema.parse(config);
  return (await columnLinksTransformer.run({ in: value }, parsed, stubContext({}))).out?.data;
}

describe('column-links transformer', () => {
  it('lists the URLs in a column once each, leaving out cells that are not URLs', async () => {
    const urls = ['https://ada.example/now', 'https://bob.example/now', 'https://dan.example/now'];
    assert.deepEqual(await links({ column: 'url' }), urls);
    assert.deepEqual(await links({ column: '-1' }), urls);
  });

  it('keeps only rows that pass every filter', async () => {
    const us = { column: 'country', value: 'US' };
    assert.deepEqual(await links({ column: 'url', filters: [us] }), [
      'https://ada.example/now',
      'https://dan.example/now',
    ]);
    const recent = { column: 'updated', comparison: 'at least', value: '2026-01-01' };
    assert.deepEqual(await links({ column: 'url', filters: [us, recent] }), [
      'https://dan.example/now',
    ]);
    const nowhere = { column: 'country', value: 'XX' };
    assert.deepEqual(await links({ column: 'url', filters: [nowhere] }), []);
  });

  it('reads CSV with no header by column number', async () => {
    const csv = '"Doe, Jane",https://jane.example/\nhttps://ignored.example/,https://joe.example/';
    const config = { separator: 'comma', header: false, column: '2' };
    assert.deepEqual(await links(config, csv), ['https://jane.example/', 'https://joe.example/']);
  });

  it('explains a column or a table it cannot find', async () => {
    const misspelled = { column: 'url', filters: [{ column: 'land', value: 'US' }] };
    await assert.rejects(async () => links(misspelled), /No column "land".*country/);
    await assert.rejects(async () => links({ column: 'url' }, ' \n'), /table is empty/);
  });
});
