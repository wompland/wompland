import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isPrivateAddress } from './addresses.ts';

const PRIVATE = [
  '127.0.0.1',
  '10.1.2.3',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '169.254.169.254',
  '100.64.0.1',
  '0.0.0.0',
  '224.0.0.1',
  '255.255.255.255',
  '::1',
  '::',
  'fc00::1',
  'fd12:3456::1',
  'fe80::1',
  'ff02::1',
  '::ffff:127.0.0.1',
  '::ffff:10.0.0.1',
  '::ffff:7f00:1',
  '::7f00:1',
  '::127.0.0.1',
  '::ffff:0:7f00:1',
  '64:ff9b::7f00:1',
  '64:ff9b:1::a9fe:a9fe',
  '2002:7f00:1::',
  '2002:a9fe:a9fe::1',
  '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  'fec0::1',
  '64:ff9b:1:7f00:0:1:808:808',
  '3fff::1',
  '2001:2::1',
  '2001:10::1',
  '5f00::1',
];

const PUBLIC = [
  '93.184.216.34',
  '1.1.1.1',
  '172.32.0.1',
  '2606:4700:4700::1111',
  '::ffff:1.1.1.1',
  '::8.8.8.8',
  '64:ff9b::101:101',
  '64:ff9b:1::808:808',
  '2002:5db8:d822::1',
];

describe('isPrivateAddress', () => {
  for (const ip of PRIVATE) it(`blocks ${ip}`, () => assert.equal(isPrivateAddress(ip), true));
  for (const ip of PUBLIC) it(`allows ${ip}`, () => assert.equal(isPrivateAddress(ip), false));
});
