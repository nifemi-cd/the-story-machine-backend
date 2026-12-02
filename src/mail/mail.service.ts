import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  renderMail,
  type MailTemplateName,
  type MailTemplates,
} from './mail-templates.js';

// one email to send. text is for email apps that don't show html
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

// give up if brevo hasn't answered by then
const TIMEOUT_MS = 10_000;

// what's needed to send through brevo
interface BrevoConfig {
  apiKey: string;
  // the email has to be a sender verified in brevo
  sender: { name: string; email: string };
}

// Keeps all the email code in one place, so any feature that needs to send
// an email (password reset, welcome, story published) just calls
// sendTemplate() with the template's name and values.
// Sends through Brevo when BREVO_API_KEY and BREVO_SENDER_EMAIL are set.
// Without them it only logs the email outside production, so flows like
// password reset can still be tested locally.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly production: boolean;
  // null when brevo isn't set up
  private readonly brevo: BrevoConfig | null;

  constructor(configService: ConfigService) {
    this.production = configService.get('NODE_ENV') === 'production';
    this.brevo = brevoConfig(configService);
  }

  // fills in the template and sends it. like send(), it never rejects
  async sendTemplate<T extends MailTemplateName>(
    to: string,
    name: T,
    values: MailTemplates[T],
  ): Promise<void> {
    await this.send({ to, ...renderMail(name, values) });
  }

  // sends the email. never rejects, a failure is only logged, so a problem
  // with brevo can't break signing up or publishing. that also means callers
  // don't have to wait for it and can use void
  async send(message: MailMessage): Promise<void> {
    if (!this.brevo) {
      this.logInstead(message);
      return;
    }

    const { to, subject, text, html } = message;
    // never log the text or html here, they can hold a reset link
    try {
      const response = await fetch(BREVO_URL, {
        method: 'POST',
        headers: {
          'api-key': this.brevo.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: this.brevo.sender,
          to: [{ email: to }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        // brevo says what's wrong in the body, like a wrong key or sender
        const reason = (await response.text()).slice(0, 300);
        this.logger.error(
          `Brevo did not accept "${subject}" to ${to}: ${response.status} ${reason}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Could not reach Brevo to send "${subject}" to ${to}: ${String(error)}`,
      );
    }
  }

  // what happens to an email when brevo isn't set up
  private logInstead({ to, subject, text }: MailMessage): void {
    // never log the body in production, emails can hold things like reset
    // links that anyone reading the logs could use
    if (this.production) {
      this.logger.warn(
        `Brevo is not set up, "${subject}" to ${to} was not sent`,
      );
    } else {
      this.logger.log(`Email to ${to}: ${subject}\n${text}`);
    }
  }
}

// returns the brevo settings, or null if the key or sender is missing
function brevoConfig(configService: ConfigService): BrevoConfig | null {
  const apiKey = configService.get<string>('BREVO_API_KEY');
  const email = configService.get<string>('BREVO_SENDER_EMAIL');
  if (!apiKey || !email) {
    return null;
  }
  // || instead of ?? so a name left empty in .env uses the default too
  const name =
    configService.get<string>('BREVO_SENDER_NAME') || 'The Story Machine';
  return { apiKey, sender: { name, email } };
}
