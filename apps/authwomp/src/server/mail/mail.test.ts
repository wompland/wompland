import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTransport } from 'nodemailer';
import type { Fetch } from '../providers/provider.ts';
import { brevoMailer } from './brevo.ts';
import { consoleMailer } from './console.ts';
import type { MailMessage } from './mailer.ts';
import { MailError, parseAddress } from './mailer.ts';
import { transportMailer } from './smtp.ts';

const message: MailMessage = {
  to: 'ada@example.com',
  subject: 'Your link',
  text: 'Follow https://auth.example/x',
  html: '<a href="https://auth.example/x">link</a>',
};

describe('parseAddress', () => {
  it('reads a name and an address', () => {
    assert.deepEqual(parseAddress('AuthWomp <auth@example.com>'), {
      name: 'AuthWomp',
      email: 'auth@example.com',
    });
  });

  it('reads a bare address', () => {
    assert.deepEqual(parseAddress('auth@example.com'), { email: 'auth@example.com' });
  });
});

describe('consoleMailer', () => {
  it('logs the recipient and the text with its link', async () => {
    const lines: string[] = [];
    await consoleMailer((line) => lines.push(line)).send(message);
    assert.match(lines.join('\n'), /ada@example\.com[\s\S]*https:\/\/auth\.example\/x/);
  });

  it('logs where replies go', async () => {
    const lines: string[] = [];
    await consoleMailer((line) => lines.push(line)).send({ ...message, replyTo: 'bo@example.com' });
    assert.match(lines.join('\n'), /reply to bo@example\.com/);
  });
});

describe('the SMTP mailer', () => {
  it('hands nodemailer the message from the configured sender', async () => {
    const transport = createTransport({ jsonTransport: true });
    const sent: string[] = [];
    const recording = {
      sendMail: async (mail: Parameters<typeof transport.sendMail>[0]) => {
        const info = await transport.sendMail(mail);
        sent.push(String(info.message));
        return info;
      },
    };
    await transportMailer(recording, 'AuthWomp <auth@example.com>').send(message);
    const mail = JSON.parse(sent[0] ?? '') as Record<string, unknown>;
    assert.deepEqual(mail['from'], { address: 'auth@example.com', name: 'AuthWomp' });
    assert.deepEqual(mail['to'], [{ address: 'ada@example.com', name: '' }]);
    assert.equal(mail['subject'], 'Your link');
    assert.equal(mail['html'], message.html);
  });

  it('hands nodemailer the reply-to address', async () => {
    const transport = createTransport({ jsonTransport: true });
    let sent = '';
    const recording = {
      sendMail: async (mail: Parameters<typeof transport.sendMail>[0]) => {
        const info = await transport.sendMail(mail);
        sent = String(info.message);
        return info;
      },
    };
    await transportMailer(recording, 'auth@example.com').send({
      ...message,
      replyTo: 'bo@example.com',
    });
    const mail = JSON.parse(sent) as Record<string, unknown>;
    assert.deepEqual(mail['replyTo'], [{ address: 'bo@example.com', name: '' }]);
  });

  it('reports a failed delivery as a MailError', async () => {
    const broken = { sendMail: () => Promise.reject(new Error('ECONNREFUSED')) };
    await assert.rejects(transportMailer(broken, 'auth@example.com').send(message), MailError);
  });
});

describe('the Brevo mailer', () => {
  function fakeBrevo(status: number) {
    const requests: { url: string; headers: Headers; body: unknown }[] = [];
    const fetcher: Fetch = (input, init) => {
      requests.push({
        url: input instanceof Request ? input.url : input.toString(),
        headers: new Headers(init?.headers),
        body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}'),
      });
      return Promise.resolve(Response.json({ messageId: 'm' }, { status }));
    };
    return { fetcher, requests };
  }

  it('posts the message to Brevo with the API key', async () => {
    const { fetcher, requests } = fakeBrevo(201);
    await brevoMailer('key-1', 'AuthWomp <auth@example.com>', fetcher).send(message);
    assert.equal(requests[0]?.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(requests[0]?.headers.get('api-key'), 'key-1');
    assert.deepEqual(requests[0]?.body, {
      sender: { name: 'AuthWomp', email: 'auth@example.com' },
      to: [{ email: 'ada@example.com' }],
      subject: 'Your link',
      htmlContent: message.html,
      textContent: message.text,
    });
  });

  it('sends the reply-to address to Brevo', async () => {
    const { fetcher, requests } = fakeBrevo(201);
    await brevoMailer('key-1', 'auth@example.com', fetcher).send({
      ...message,
      replyTo: 'bo@example.com',
    });
    assert.deepEqual((requests[0]?.body as Record<string, unknown>)['replyTo'], {
      email: 'bo@example.com',
    });
  });

  it('reports a refused message as a MailError', async () => {
    const { fetcher } = fakeBrevo(401);
    await assert.rejects(brevoMailer('bad', 'auth@example.com', fetcher).send(message), MailError);
  });
});
