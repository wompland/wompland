import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EmailTemplate, TemplateForm, TemplateKey } from './email-template.ts';
import {
  InvalidFieldsError,
  InvalidTemplateError,
  MAX_VALUE_LENGTH,
  parseCallerValues,
  parseTemplateForm,
  placeholdersOf,
  renderTemplate,
  requiredUserFields,
} from './email-template.ts';

function template(overrides: Partial<EmailTemplate> = {}): EmailTemplate {
  return {
    key: 'beta' as TemplateKey,
    subject: 'Beta: {{user.name}}',
    body: 'Womps: {{ womps }}\nWhy: {{why}}\nFrom {{user.email}} via {{app.name}}',
    to: { addresses: ['andrew@example.com'], signedInUser: false },
    replyToSignedInUser: false,
    allowedClientIds: [],
    ...overrides,
  };
}

function form(overrides: Partial<TemplateForm> = {}): TemplateForm {
  return {
    key: 'beta-application',
    subject: 'Beta: {{user.name}}',
    body: 'Why: {{why}}',
    toAddresses: 'andrew@example.com',
    toSignedInUser: false,
    replyToSignedInUser: false,
    ...overrides,
  };
}

function fieldProblems(work: () => unknown): InvalidFieldsError {
  try {
    work();
  } catch (error) {
    if (error instanceof InvalidFieldsError) return error;
    throw error;
  }
  return assert.fail('no InvalidFieldsError');
}

describe('placeholdersOf', () => {
  it('splits the subject and body placeholders into built-ins and caller fields, once each', () => {
    const t = template({ subject: '{{why}} {{user.name}}' });
    assert.deepEqual(placeholdersOf(t), {
      builtIn: ['user.name', 'user.email', 'app.name'],
      caller: ['why', 'womps'],
    });
  });
});

describe('requiredUserFields', () => {
  it('is the built-ins the placeholders use', () => {
    assert.deepEqual(requiredUserFields(template({ body: '{{user.username}}' })), [
      'user.name',
      'user.username',
    ]);
  });

  it('adds the email when the template goes to, or replies to, the signed-in person', () => {
    const plain = template({ subject: 'Hi', body: 'Hi' });
    assert.deepEqual(requiredUserFields(plain), []);
    assert.deepEqual(requiredUserFields({ ...plain, to: { addresses: [], signedInUser: true } }), [
      'user.email',
    ]);
    assert.deepEqual(requiredUserFields({ ...plain, replyToSignedInUser: true }), ['user.email']);
  });
});

describe('parseCallerValues', () => {
  it('returns the caller fields the template uses', () => {
    assert.deepEqual(parseCallerValues(template(), { womps: 'TubeWomp', why: 'Fun' }), {
      womps: 'TubeWomp',
      why: 'Fun',
    });
  });

  it('lists every field that is missing, unexpected, not a string or too long', () => {
    const t = template({ body: '{{a}} {{b}} {{c}} {{d}}' });
    const error = fieldProblems(() =>
      parseCallerValues(t, {
        b: 3,
        c: 'x'.repeat(MAX_VALUE_LENGTH + 1),
        d: 'ok',
        'user.name': 'Mallory',
      }),
    );
    assert.deepEqual(
      {
        missing: error.missing,
        unexpected: error.unexpected,
        notString: error.notString,
        tooLong: error.tooLong,
      },
      { missing: ['a'], unexpected: ['user.name'], notString: ['b'], tooLong: ['c'] },
    );
  });

  it('treats a body that is not an object as one with no fields', () => {
    assert.deepEqual(fieldProblems(() => parseCallerValues(template(), [1])).missing, [
      'womps',
      'why',
    ]);
    assert.deepEqual(parseCallerValues(template({ body: 'Hi' }), null), {});
  });
});

describe('renderTemplate', () => {
  const values = {
    'user.name': 'Ada',
    'user.email': 'ada@example.com',
    'app.name': 'Home',
    womps: 'TubeWomp',
    why: '<b>Because</b>\n& more',
  };

  it('fills in the subject and the text', () => {
    const rendered = renderTemplate(template(), values);
    assert.equal(rendered.subject, 'Beta: Ada');
    assert.equal(
      rendered.text,
      'Womps: TubeWomp\nWhy: <b>Because</b>\n& more\nFrom ada@example.com via Home',
    );
  });

  it('escapes the HTML and turns line breaks into <br>', () => {
    assert.equal(
      renderTemplate(template({ body: 'Why: {{why}}' }), values).html,
      'Why: &lt;b&gt;Because&lt;/b&gt;<br>\n&amp; more',
    );
  });

  it('turns line breaks in subject values into spaces', () => {
    const t = template({ subject: 'Re: {{why}}', body: '' });
    assert.equal(
      renderTemplate(t, { why: 'a\r\nBcc: x@example.com' }).subject,
      'Re: a Bcc: x@example.com',
    );
  });
});

describe('parseTemplateForm', () => {
  it('reads the template an admin typed', () => {
    assert.deepEqual(
      parseTemplateForm(
        form({ toAddresses: 'Andrew@Example.com\n\nandrew@example.com\nbo@example.com' }),
      ),
      {
        key: 'beta-application',
        subject: 'Beta: {{user.name}}',
        body: 'Why: {{why}}',
        to: { addresses: ['andrew@example.com', 'bo@example.com'], signedInUser: false },
        replyToSignedInUser: false,
      },
    );
  });

  const refusals: [string, Partial<TemplateForm>, RegExp][] = [
    ['a bad key', { key: 'Beta App' }, /key must start/],
    ['no recipient', { toAddresses: '' }, /Add an address/],
    ['a bad address', { toAddresses: 'not-an-address' }, /not-an-address is not an email/],
    ['an unknown built-in', { body: '{{user.foo}}' }, /\{\{user\.foo\}\} is not a built-in/],
    ['a bad field name', { body: '{{Why}}' }, /\{\{Why\}\} is not a field name/],
    ['an empty subject', { subject: ' ' }, /Write a subject/],
  ];
  for (const [what, overrides, message] of refusals) {
    it(`refuses ${what}`, () => {
      assert.throws(
        () => parseTemplateForm(form(overrides)),
        (error) => error instanceof InvalidTemplateError && message.test(error.message),
      );
    });
  }

  it('accepts no fixed address when it goes to the signed-in person', () => {
    const parsed = parseTemplateForm(form({ toAddresses: '', toSignedInUser: true }));
    assert.deepEqual(parsed.to, { addresses: [], signedInUser: true });
  });

  it('refuses more than 50 caller fields', () => {
    const body = Array.from({ length: 51 }, (_, i) => `{{f${i}}}`).join(' ');
    assert.throws(() => parseTemplateForm(form({ body })), /at most 50 fields/);
  });
});
