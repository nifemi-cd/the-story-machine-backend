import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// every email we send and the values its template needs
// To add an email: add it here and to DETAILS, then add <name>.html and
// <name>.txt to the templates folder with {{key}} where each value goes.
export interface MailTemplates {
  welcome: { username: string };
  'password-reset': {
    username: string;
    resetLink: string;
    expiresInMinutes: string;
  };
  'story-published': { username: string; title: string };
}

export type MailTemplateName = keyof MailTemplates;

// the subject, and the preview inboxes show next to it
const DETAILS: Record<MailTemplateName, { subject: string; preview: string }> =
  {
    welcome: {
      subject: 'Welcome to The Story Machine',
      preview: 'Your account is ready.',
    },
    'password-reset': {
      subject: 'Reset your Story Machine password',
      preview: 'Use the link inside to choose a new password.',
    },
    'story-published': {
      subject: 'Your story has been published',
      preview: 'Readers can now find it and leave comments.',
    },
  };

// the files are read once, when the server starts, so a missing one stops it
// from starting instead of failing when somebody needs the email.
// nest build copies them to dist, see assets in nest-cli.json
const layout = readTemplate('layout.html');
const templates = new Map(
  (Object.keys(DETAILS) as MailTemplateName[]).map((name) => [
    name,
    {
      // a function because a plain string would treat $ in the html specially
      html: layout.replace('{{content}}', () => readTemplate(`${name}.html`)),
      text: readTemplate(`${name}.txt`),
    },
  ]),
);

// returns the email's subject, html and plain text with the values filled in
export function renderMail<T extends MailTemplateName>(
  name: T,
  values: MailTemplates[T],
): { subject: string; html: string; text: string } {
  const { html, text } = templates.get(name)!;
  const all = { ...DETAILS[name], ...values };
  return {
    subject: DETAILS[name].subject,
    // escaped so a story title with html in it shows as text instead of
    // becoming a real link or image in the email
    html: fill(html, all, escapeHtml),
    text: fill(text, all, (value) => value),
  };
}

// returns the template with every {{key}} swapped for its value
// done in one pass, so a value that has {{...}} in it isn't filled in again
function fill(
  template: string,
  values: Record<string, string>,
  format: (value: string) => string,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (placeholder, key: string) =>
    // an unknown key is left as it is, mail-templates.spec.ts checks there are none
    Object.hasOwn(values, key) ? format(values[key]) : placeholder,
  );
}

// returns the text safe to put inside html, including in attributes
// { is escaped too because brevo fills in {{...}} itself, so a story title
// with that in it would be treated as one of brevo's own placeholders
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('{', '&#123;');
}

// returns the contents of a file in the templates folder
function readTemplate(file: string): string {
  return readFileSync(join(import.meta.dirname, 'templates', file), 'utf8');
}
