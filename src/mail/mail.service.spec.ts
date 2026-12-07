import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service.js';

// returns a ConfigService that only knows these values
function configWith(values: Record<string, string>) {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('MailService', () => {
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  const message = {
    to: 'reader@example.com',
    subject: 'Hello',
    text: 'secret-link',
    html: '<p>secret-link</p>',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs the whole email outside production', async () => {
    await new MailService(configWith({})).send(message);

    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('reader@example.com'),
    );
    expect(log).toHaveBeenCalledWith(expect.stringContaining('secret-link'));
  });

  it('never logs the body in production', async () => {
    await new MailService(configWith({ NODE_ENV: 'production' })).send(message);

    expect(log).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.not.stringContaining('secret-link'),
    );
  });

  describe('with brevo set up', () => {
    const fetchMock = vi.fn<typeof fetch>();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const settings = {
      NODE_ENV: 'production',
      BREVO_API_KEY: 'test-key',
      BREVO_SENDER_EMAIL: 'team@example.com',
    };

    beforeEach(() => {
      vi.stubGlobal('fetch', fetchMock);
      fetchMock.mockResolvedValue(new Response('{}'));
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // returns the url and options of the request that was sent
    const sentRequest = () => {
      const [url, options] = fetchMock.mock.calls[0];
      const body = JSON.parse(options?.body as string) as Record<
        string,
        unknown
      >;
      return { url, options, body };
    };

    it('sends the email through brevo', async () => {
      await new MailService(configWith(settings)).send(message);

      const { url, options, body } = sentRequest();
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(options).toMatchObject({
        method: 'POST',
        headers: { 'api-key': 'test-key' },
      });
      expect(body).toEqual({
        sender: { name: 'The Story Machine', email: 'team@example.com' },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      });
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });

    it('fills in a template and sends its html and plain text', async () => {
      await new MailService(configWith(settings)).sendTemplate(
        message.to,
        'welcome',
        { username: 'ada_writes' },
      );

      expect(sentRequest().body).toMatchObject({
        to: [{ email: message.to }],
        subject: 'Welcome to The Story Machine',
        htmlContent: expect.stringContaining('Welcome, ada_writes'),
        textContent: expect.stringContaining('Hi ada_writes,'),
      });
    });

    it('uses BREVO_SENDER_NAME when it is set', async () => {
      await new MailService(
        configWith({ ...settings, BREVO_SENDER_NAME: 'Stories' }),
      ).send(message);

      expect(sentRequest().body.sender).toEqual({
        name: 'Stories',
        email: 'team@example.com',
      });
    });

    it.each(['BREVO_API_KEY', 'BREVO_SENDER_EMAIL'])(
      'sends nothing when %s is empty',
      async (key) => {
        await new MailService(configWith({ ...settings, [key]: '' })).send(
          message,
        );

        expect(fetchMock).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
      },
    );

    it('logs why brevo refused the email, without its body', async () => {
      fetchMock.mockResolvedValue(new Response('Forbidden', { status: 401 }));

      await new MailService(configWith(settings)).send(message);

      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('401 Forbidden'),
      );
      expect(error).toHaveBeenCalledWith(
        expect.not.stringContaining('secret-link'),
      );
    });

    it('does not throw when brevo cannot be reached', async () => {
      fetchMock.mockRejectedValue(new Error('no network'));

      await expect(
        new MailService(configWith(settings)).send(message),
      ).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('no network'));
    });
  });
});
