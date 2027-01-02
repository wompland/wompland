import { html } from 'hono/html';
import type { Group } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import type { EmailTemplate, TemplateForm } from '../core/email-template.ts';
import { BUILT_IN_FIELDS, placeholdersOf } from '../core/email-template.ts';
import type { ClientId, GroupId } from '../core/ids.ts';
import type { Html } from './layout.ts';
import { TO_ADMIN, layout, pageHeading, pageSection } from './layout.ts';

/** The admin page's list of email templates. `mailOn` is whether a mailer is configured. */
export function templatesSection(templates: EmailTemplate[], mailOn: boolean): Html {
  return pageSection(
    {
      title: 'Email templates',
      aside: html`<a class="btn btn-sm btn-primary" href="/admin/email-templates/new"
        >Add a template</a
      >`,
    },
    html`<p class="text-small text-(--muted)">
        Apps send these for the signed-in person with
        <code class="font-mono">POST /email/:key</code>. An app that may email people who are away
        sends them with <code class="font-mono">POST /people/:id/email/:key</code>. That works only
        for a template that goes to the signed-in person and to no other address, and it adds nobody
        to a group.
      </p>
      ${noMailBanner(mailOn)}
      ${
        templates.length === 0
          ? html`<p class="text-(--muted)">No templates yet.</p>`
          : html`<ul class="divide-base-content -my-3 divide-y-2">
              ${templates.map(
                (template) =>
                  html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
                    <a
                      class="link link-primary font-mono font-bold"
                      href="/admin/email-templates/${template.key}"
                      >${template.key}</a
                    >
                    <span class="text-small text-(--muted)">${template.subject}</span>
                  </li>`,
              )}
            </ul>`
      }`,
  );
}

function noMailBanner(mailOn: boolean): Html | string {
  if (mailOn) return '';
  return html`<div class="alert alert-warning" role="status">
    <div>No mailer is configured, so apps get 503 mail_unavailable. Set AUTHWOMP_MAIL to send.</div>
  </div>`;
}

export interface TemplateFormValues extends TemplateForm {
  clientIds: ClientId[];
  addSenderTo: GroupId | undefined;
}

export interface TemplateFormProps {
  user: User;
  values: TemplateFormValues;
  clients: Client[];
  groups: Group[];
  mailOn: boolean;
  template?: EmailTemplate | undefined;
  error?: string | undefined;
}

/** The form that adds an email template, or edits one when `template` is set. */
export function templateFormPage(props: TemplateFormProps): Html {
  const { template, values } = props;
  const title = template === undefined ? 'Add an email template' : template.key;
  const action =
    template === undefined ? '/admin/email-templates' : `/admin/email-templates/${template.key}`;
  return layout(
    { title, user: props.user, section: 'admin' },
    html`${pageHeading(title, TO_ADMIN)}
      <form class="flex flex-col gap-4" method="post" action="${action}">
        ${noMailBanner(props.mailOn)}
        ${
          props.error === undefined
            ? ''
            : html`<div class="alert alert-error" role="alert"><div>${props.error}</div></div>`
        }
        <label class="flex flex-col gap-1">
          <span class="caps-label">Key</span>
          <input
            class="input w-full font-mono"
            name="key"
            value="${values.key}"
            maxlength="40"
            pattern="[a-z][a-z0-9\\-]*"
            placeholder="beta-application"
            required
          />
          <span class="text-label text-(--muted)">
            Apps send it with POST /email/<em>key</em>. Lowercase letters, digits and hyphens.
          </span>
        </label>
        <label class="flex flex-col gap-1">
          <span class="caps-label">Subject</span>
          <input class="input w-full" name="subject" value="${values.subject}" required />
        </label>
        <label class="flex flex-col gap-1">
          <span class="caps-label">Body</span>
          <textarea class="textarea w-full" name="body" rows="10" required>${values.body}</textarea>
          <span class="text-label text-(--muted)">
            Plain text. Write {{ field }} where a value goes. AuthWomp fills in
            ${BUILT_IN_FIELDS.map((field) => `{{${field}}}`).join(', ')} itself.
          </span>
        </label>
        ${callerFields(values)}
        <label class="flex flex-col gap-1">
          <span class="caps-label">Send to</span>
          <textarea
            class="textarea w-full font-mono text-small"
            name="to_addresses"
            rows="2"
            placeholder="you@example.com"
          >
${values.toAddresses}</textarea>
          <span class="text-label text-(--muted)">One address per line.</span>
        </label>
        ${checkbox('to_signed_in_user', values.toSignedInUser, 'Also send to the signed-in person')}
        ${checkbox('reply_to_signed_in_user', values.replyToSignedInUser, 'Replies go to the signed-in person')}
        ${clientsFieldset(props.clients, values.clientIds)}
        ${groupSelect(props.groups, values.addSenderTo)}
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary" type="submit">
            ${template === undefined ? 'Add' : 'Save'}
          </button>
        </div>
      </form>
      ${template === undefined ? '' : deleteSection(template)}`,
  );
}

function callerFields(values: TemplateFormValues): Html {
  const fields = placeholdersOf(values).caller;
  return html`<div class="flex flex-col gap-1">
    <span class="caps-label">Fields apps must send</span>
    <span class="text-small"
      >${
        fields.length === 0
          ? 'None.'
          : fields.map(
              (field, i) => html`${i === 0 ? '' : ', '}<code class="font-mono">${field}</code>`,
            )
      }</span
    >
  </div>`;
}

function checkbox(name: string, checked: boolean, label: string): Html {
  return html`<label class="flex items-center gap-2">
    <input
      class="checkbox checkbox-sm"
      type="checkbox"
      name="${name}"
      ${checked ? 'checked' : ''}
    />
    <span>${label}</span>
  </label>`;
}

function clientsFieldset(clients: Client[], checked: ClientId[]): Html {
  return html`<fieldset class="flex flex-col gap-2">
    <legend class="caps-label mb-1">Apps that may send it</legend>
    ${clients.map(
      (client) =>
        html`<label class="flex items-center gap-2">
          <input
            class="checkbox checkbox-sm"
            type="checkbox"
            name="clients"
            value="${client.id}"
            ${checked.includes(client.id) ? 'checked' : ''}
          />
          <span>${client.name}</span>
        </label>`,
    )}
    <span class="text-label text-(--muted)">With none chosen, no app may send it.</span>
  </fieldset>`;
}

function groupSelect(groups: Group[], selected: GroupId | undefined): Html {
  return html`<label class="flex flex-col gap-1">
    <span class="caps-label">After sending, add the sender to group</span>
    <select class="select w-full" name="add_sender_to">
      <option value="" ${selected === undefined ? 'selected' : ''}>None</option>
      ${groups.map(
        (group) =>
          html`<option value="${group.id}" ${group.id === selected ? 'selected' : ''}>
            ${group.name}
          </option>`,
      )}
    </select>
    <span class="text-label text-(--muted)">
      Only after it is sent. Someone already in the group stays in it.
    </span>
  </label>`;
}

function deleteSection(template: EmailTemplate): Html {
  return pageSection(
    { title: 'Removal' },
    html`<p class="text-small text-(--muted)">
        Apps that send it get 404 unknown_template once it is deleted.
      </p>
      <form method="post" action="/admin/email-templates/${template.key}/delete">
        <button class="btn btn-sm btn-error" type="submit">Delete this template</button>
      </form>`,
  );
}
