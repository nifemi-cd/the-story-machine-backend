import { Injectable, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from './jwt-auth.guard.js';

// For public routes that show more to a logged in user, e.g. an author
// seeing their own drafts. No token: let through with no user. A token:
// checked exactly like JwtAuthGuard, so a bad or expired one is still a 401
// instead of quietly being treated as logged out.
// usage @UseGuards(OptionalJwtAuthGuard), then @CurrentUser() is the user or
// undefined
@Injectable()
export class OptionalJwtAuthGuard extends JwtAuthGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.headers.authorization) {
      return true;
    }
    return super.canActivate(context);
  }
}
