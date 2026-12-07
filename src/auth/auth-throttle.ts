import type { ThrottlerOptions } from '@nestjs/throttler';

const MINUTE = 60_000;

// how many requests one ip address can make to each auth route before it
// gets a 429. counted per route, so using up the login attempts doesn't
// block asking for a reset link
//
// login: slows down guessing passwords, but still lets someone who mistypes
// theirs a few times (or a few people behind the same wifi) log in
// forgot-password: each request sends an email, so this stops someone
// filling a person's inbox with reset links
// reset-password: the token is too long to guess, so this only stops spam
export const AUTH_THROTTLE = {
  login: { default: { limit: 10, ttl: MINUTE } },
  forgotPassword: { default: { limit: 5, ttl: 15 * MINUTE } },
  resetPassword: { default: { limit: 10, ttl: 15 * MINUTE } },
} satisfies Record<
  string,
  Record<'default', Pick<ThrottlerOptions, 'limit' | 'ttl'>>
>;

export const TOO_MANY_REQUESTS_MESSAGE =
  'Too many attempts, please try again later';
