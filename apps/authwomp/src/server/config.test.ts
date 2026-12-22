import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from './config.ts';

const issuer = { AUTHWOMP_ISSUER: 'https://auth.example/' };

describe('loadConfig', () => {
  it('requires the issuer', () => {
    assert.throws(() => loadConfig({}), /AUTHWOMP_ISSUER/);
  });

  it('drops a trailing slash from the issuer and applies the documented defaults', () => {
    const config = loadConfig(issuer);
    assert.equal(config.issuer, 'https://auth.example');
    assert.equal(config.port, 8788);
    assert.match(config.databasePath, /data\/authwomp\.db$/);
  });

  it('turns on a sign-in service only when both of its settings are present', () => {
    const config = loadConfig({
      ...issuer,
      GITHUB_CLIENT_ID: 'id',
      GITHUB_CLIENT_SECRET: 'secret',
      WORDPRESS_CLIENT_ID: 'id',
    });
    assert.deepEqual(config.github, { clientId: 'id', clientSecret: 'secret' });
    assert.equal(config.wordpress, undefined);
  });

  it('leaves email links off unless AUTHWOMP_MAIL is set', () => {
    assert.equal(loadConfig(issuer).mail, undefined);
    const local = { AUTHWOMP_ISSUER: 'http://localhost:8788', AUTHWOMP_MAIL: 'console' };
    assert.deepEqual(loadConfig(local).mail, { kind: 'console' });
  });

  it('turns on telemetry only when an OTLP endpoint is set', () => {
    assert.equal(loadConfig(issuer).telemetry, false);
    assert.equal(loadConfig({ ...issuer, OTEL_EXPORTER_OTLP_ENDPOINT: '' }).telemetry, false);
    const endpoint = { ...issuer, OTEL_EXPORTER_OTLP_ENDPOINT: 'https://telemetry.example' };
    assert.equal(loadConfig(endpoint).telemetry, true);
  });

  it('allows the console mailer only for a localhost issuer', () => {
    const consoleMail = { AUTHWOMP_MAIL: 'console' };
    assert.throws(
      () => loadConfig({ ...issuer, ...consoleMail }),
      /AUTHWOMP_MAIL=console .*localhost/,
    );
    assert.deepEqual(
      loadConfig({ AUTHWOMP_ISSUER: 'http://127.0.0.1:8788', ...consoleMail }).mail,
      {
        kind: 'console',
      },
    );
  });

  it('trusts X-Forwarded-For only when AUTHWOMP_TRUST_PROXY is 1', () => {
    assert.equal(loadConfig(issuer).trustProxy, false);
    assert.equal(loadConfig({ ...issuer, AUTHWOMP_TRUST_PROXY: '1' }).trustProxy, true);
    assert.throws(() => loadConfig({ ...issuer, AUTHWOMP_TRUST_PROXY: 'yes' }), /TRUST_PROXY/);
  });

  it('reaches apps at private addresses only when told to, or when it runs on localhost', () => {
    assert.equal(loadConfig(issuer).allowPrivateNetworks, false);
    const allowed = { ...issuer, AUTHWOMP_ALLOW_PRIVATE_NETWORKS: '1' };
    assert.equal(loadConfig(allowed).allowPrivateNetworks, true);
    const local = { AUTHWOMP_ISSUER: 'http://localhost:8788' };
    assert.equal(loadConfig(local).allowPrivateNetworks, true);
  });

  it('requires the settings the chosen mailer needs', () => {
    assert.throws(() => loadConfig({ ...issuer, AUTHWOMP_MAIL: 'brevo' }), /BREVO_API_KEY/);
    assert.deepEqual(
      loadConfig({
        ...issuer,
        AUTHWOMP_MAIL: 'smtp',
        SMTP_URL: 'smtps://u:p@mail.example:465',
        AUTHWOMP_MAIL_FROM: 'auth@example.com',
      }).mail,
      { kind: 'smtp', url: 'smtps://u:p@mail.example:465', from: 'auth@example.com' },
    );
  });
});
