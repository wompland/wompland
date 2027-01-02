import { html } from 'hono/html';

import type { ImportOutcome } from '../pinboard.ts';
import { PIN_LIMITS } from '../pin.ts';
import { countPins } from './counts.ts';
import { formField } from './form-field.ts';
import { pageLayout, type Html } from './layout.ts';

export interface ToolsProps {
  /** Where browsers reach PinWomp. */
  origin: string;
  /** Whether there is an MCP server here. */
  takesAgents: boolean;
  /** Why a file could not be imported. */
  problem?: string | undefined;
}

export function toolsPage({ origin, takesAgents, problem }: ToolsProps): Html {
  return pageLayout(
    { title: 'Tools', section: 'tools' },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Tools</h1>
      <div class="flex flex-col gap-8">
        ${bookmarkletSection(origin)} ${takesAgents ? agentSection(origin) : ''}
        ${importSection(problem)} ${exportSection()}
      </div>`,
  );
}

const section = (title: string, body: Html): Html =>
  html`<section
    class="border-base-content flex flex-col items-start gap-4 border-t-2 pt-6 [&>p]:max-w-prose"
  >
    <h2 class="text-h3 font-bold">${title}</h2>
    ${body}
  </section>`;

const bookmarkletSection = (origin: string): Html =>
  section(
    'Save from your browser',
    html`<p>
        Drag this button to your bookmarks bar. Click it on any page to save that page. Text that
        you selected becomes the description.
      </p>
      <a class="btn btn-outline border-base-content" href="${bookmarklet(origin)}"
        >Save to PinWomp</a
      >`,
  );

/** Someone who is signed out takes the address through sign-in in a cookie, which holds 4096 bytes. */
const MAX_BOOKMARKLET_QUERY = 2000;

/** Shortens the description, and then the title, until their encoded form fits. */
function bookmarklet(origin: string): string {
  const script = `(()=>{
const d=document,shorter=(text)=>[...text].slice(0,-10).join('');
let title=d.title.slice(0,${PIN_LIMITS.title}),description=(String(getSelection())||d.querySelector('meta[name=description]')?.content||'').slice(0,500),query;
while((query=String(new URLSearchParams({url:location.href,title,description}))).length>${MAX_BOOKMARKLET_QUERY}&&(title||description))description?description=shorter(description):title=shorter(title);
open('${origin}/pins/new?'+query)
})()`;
  return `javascript:${encodeURIComponent(script)}`;
}

const agentSection = (origin: string): Html =>
  section(
    'Connect Claude',
    html`<p>
        Add this address as a custom connector in Claude, or in another agent that speaks MCP. It
        can then find, save and tag pins for you. It never sees your private pins.
      </p>
      <code class="border-base-content bg-base-200 text-small border-2 px-3 py-2 font-mono"
        >${origin}/mcp</code
      >`,
  );

const importSection = (problem: string | undefined): Html =>
  section(
    'Import from Pinboard',
    html`<p>
        Choose the JSON file that Pinboard or PinSquirrel exported. Pins that you already have stay
        as they are, and keep the earlier date. No imported pin is private.
      </p>
      <form
        class="flex flex-col items-start gap-3"
        method="post"
        action="/tools/import"
        enctype="multipart/form-data"
      >
        ${formField({
          name: 'file',
          label: 'JSON file',
          hint: 'Up to 10 MB.',
          error: problem,
          control: (attributes) =>
            html`<input
              class="file-input border-base-content aria-invalid:border-error max-w-full"
              type="file"
              accept=".json,application/json"
              required
              ${attributes}
            />`,
        })}
        <button class="btn btn-outline border-base-content" type="submit">Import</button>
      </form>`,
  );

const exportSection = (): Html =>
  section(
    'Export',
    html`<p>
        This makes a JSON file like the one from Pinboard. It leaves out private pins. Pinboard puts
        spaces between tags, so a tag with a space comes back as two tags.
      </p>
      <a class="btn btn-outline border-base-content" href="/tools/pinboard.json" download
        >Download your pins</a
      >`,
  );

export function importedPage({ added, known, refused }: ImportOutcome): Html {
  return pageLayout(
    { title: 'Import', section: 'tools' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">
        Imported ${countPins(added)}
      </h1>
      ${known === 0 ? '' : html`<p class="mb-4">You already had ${countPins(known)}.</p>`}
      ${
        refused.length === 0
          ? ''
          : html`<h2 class="text-h3 mb-2 font-bold">Could not import</h2>
              <ul class="text-small mb-4 list-disc pl-6">
                ${refused.map(({ name, reason }) => html`<li>${name}: ${reason}</li>`)}
              </ul>`
      }
      <p><a class="link link-primary" href="/pins">Your pins</a></p>`,
  );
}
