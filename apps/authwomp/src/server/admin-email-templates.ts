import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { EmailTemplate } from '../core/email-template.ts';
import { InvalidTemplateError, parseTemplateForm } from '../core/email-template.ts';
import type { ClientId } from '../core/ids.ts';
import type { TemplateFormProps, TemplateFormValues } from '../ui/email-templates.ts';
import { templateFormPage } from '../ui/email-templates.ts';
import type { AdminEnv } from './admin-form.ts';
import { checkboxValues, knownGroups } from './admin-form.ts';
import type { Store } from './store/store.ts';

const templateFormSchema = z.object({
  key: z.string().default(''),
  subject: z.string().default(''),
  body: z.string().default(''),
  to_addresses: z.string().default(''),
  to_signed_in_user: z.string().optional(),
  reply_to_signed_in_user: z.string().optional(),
  clients: checkboxValues,
  add_sender_to: z.string().default(''),
});

const NEW_TEMPLATE: TemplateFormValues = {
  key: '',
  subject: '',
  body: '',
  toAddresses: '',
  toSignedInUser: false,
  replyToSignedInUser: false,
  clientIds: [],
  addSenderTo: undefined,
};

/** The email templates apps may send, for admins. `mailOn` is whether a mailer is configured. */
export function adminEmailTemplateRoutes(store: Store, mailOn: boolean): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();
  const page = (
    c: Context<AdminEnv>,
    form: Omit<TemplateFormProps, 'user' | 'clients' | 'groups' | 'mailOn'>,
  ) =>
    templateFormPage({
      ...form,
      user: c.var.session.user,
      clients: store.clients.list(),
      groups: store.groups.list(),
      mailOn,
    });

  /** Saves the form as a new template, or over `editing`, or shows it again with what is wrong. */
  async function save(c: Context<AdminEnv>, editing?: EmailTemplate): Promise<Response> {
    const values = await templateForm(c, store);
    let template: EmailTemplate;
    try {
      template = templateOf(values);
      assertKeyIsFree(store, template, editing);
    } catch (error) {
      if (!(error instanceof InvalidTemplateError)) throw error;
      return c.html(page(c, { template: editing, values, error: error.message }), 400);
    }
    if (editing === undefined) store.emailTemplates.create(template, c.var.session.user.id);
    else store.emailTemplates.update(editing.key, template);
    return c.redirect('/admin');
  }

  routes.get('/new', (c) => c.html(page(c, { values: NEW_TEMPLATE })));
  routes.post('/', (c) => save(c));

  routes.get('/:key', (c) => {
    const template = store.emailTemplates.get(c.req.param('key'));
    return c.html(page(c, { template, values: formValuesOf(template) }));
  });
  routes.post('/:key', (c) => save(c, store.emailTemplates.get(c.req.param('key'))));

  routes.post('/:key/delete', (c) => {
    store.emailTemplates.delete(store.emailTemplates.get(c.req.param('key')).key);
    return c.redirect('/admin');
  });

  return routes;
}

function templateOf(values: TemplateFormValues): EmailTemplate {
  const template: EmailTemplate = {
    ...parseTemplateForm(values),
    allowedClientIds: values.clientIds,
  };
  if (values.addSenderTo !== undefined) template.addSenderTo = values.addSenderTo;
  return template;
}

function assertKeyIsFree(store: Store, template: EmailTemplate, editing?: EmailTemplate): void {
  if (template.key === editing?.key) return;
  if (store.emailTemplates.find(template.key) !== undefined) {
    throw new InvalidTemplateError(`A template with the key ${template.key} already exists.`);
  }
}

async function templateForm(c: Context, store: Store): Promise<TemplateFormValues> {
  const form = templateFormSchema.parse(await c.req.parseBody({ all: true }));
  return {
    key: form.key,
    subject: form.subject,
    body: form.body,
    toAddresses: form.to_addresses,
    toSignedInUser: form.to_signed_in_user !== undefined,
    replyToSignedInUser: form.reply_to_signed_in_user !== undefined,
    clientIds: knownClients(store, form.clients),
    addSenderTo: knownGroups(store, [form.add_sender_to])[0],
  };
}

/** Drops ids of apps that were deleted while the form was open. */
function knownClients(store: Store, ids: string[]): ClientId[] {
  return store.clients
    .list()
    .map((client) => client.id)
    .filter((id) => ids.includes(id));
}

function formValuesOf(template: EmailTemplate): TemplateFormValues {
  return {
    key: template.key,
    subject: template.subject,
    body: template.body,
    toAddresses: template.to.addresses.join('\n'),
    toSignedInUser: template.to.signedInUser,
    replyToSignedInUser: template.replyToSignedInUser,
    clientIds: template.allowedClientIds,
    addSenderTo: template.addSenderTo,
  };
}
