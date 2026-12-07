import {
  ThrottlerStorageService,
  type ThrottlerStorage,
} from '@nestjs/throttler';

// the normal in memory rate limit storage, plus reset() so each test can
// start with the full limit. reset swaps in a new store instead of clearing
// the old one, since the counts are kept in private fields of the package
export class ResettableThrottlerStorage implements ThrottlerStorage {
  private inner = new ThrottlerStorageService();

  increment(...args: Parameters<ThrottlerStorage['increment']>) {
    return this.inner.increment(...args);
  }

  // forgets every count
  reset(): void {
    this.inner.onApplicationShutdown();
    this.inner = new ThrottlerStorageService();
  }

  // stops the old store's cleanup timer when the app closes
  onApplicationShutdown(): void {
    this.inner.onApplicationShutdown();
  }
}
