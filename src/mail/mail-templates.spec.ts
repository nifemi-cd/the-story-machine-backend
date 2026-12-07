import { renderMail } from './mail-templates.js';

describe('renderMail', () => {
  const resetLink = 'https://app.test/reset?token=abc123';

  it.each([
    ['welcome', renderMail('welcome', { username: 'ada_writes' })],
    [
      'password-reset',
      renderMail('password-reset', {
        username: 'ada_writes',
        resetLink,
        expiresInMinutes: '30',
      }),
    ],
    [
      'story-published',
      renderMail('story-published', { username: 'ada_writes', title: 'Lions' }),
    ],
  ])('fills in every placeholder of %s', (_name, { subject, html, text }) => {
    expect(html).toContain('<!doctype html>');
    expect(html).toContain(`<title>${subject}</title>`);
    for (const body of [html, text]) {
      expect(body).toContain('ada_writes');
      expect(body).not.toMatch(/\{\{|\}\}/);
    }
  });

  it('puts the reset link in the button and in the plain text', () => {
    const { html, text } = renderMail('password-reset', {
      username: 'ada_writes',
      resetLink,
      expiresInMinutes: '30',
    });

    expect(html).toContain(`href="${resetLink}"`);
    expect(text).toContain(resetLink);
    expect(text).toContain('30 minutes');
  });

  it('escapes html in values, but not in the plain text', () => {
    const title = `<a href="https://evil.test">Tom & Jerry's</a>`;
    const { html, text } = renderMail('story-published', {
      username: 'ada_writes',
      title,
    });

    expect(html).not.toContain('evil.test">');
    expect(html).toContain(
      '&lt;a href=&quot;https://evil.test&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;',
    );
    expect(text).toContain(title);
  });

  it('does not fill in placeholders or $ patterns inside a value', () => {
    const { html, text } = renderMail('story-published', {
      username: 'ada_writes',
      title: '{{username}} $& $1',
    });

    expect(text).toContain('"{{username}} $& $1"');
    // brevo would try to fill in a {{ left in the html
    expect(html).toContain('&#123;&#123;username}} $&amp; $1');
    expect(html).not.toContain('{{');
  });
});
