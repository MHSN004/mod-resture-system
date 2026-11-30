import { Controller, MessageEvent, Param, ParseUUIDPipe, Sse } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { interval, map, merge, type Observable } from 'rxjs';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { AllowQueryToken, CurrentUser } from '../common/decorators';
import { EventsService } from './events.service';

/**
 * Server-Sent Events stream for one branch: `new EventSource(`${API}/branches/${id}/events?access_token=...`)`.
 * EventSource cannot send headers, so this route alone accepts the access token in the query string.
 */
@Controller('branches/:branchId')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Sse('events')
  @AllowQueryToken()
  @SkipThrottle()
  stream(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string): Observable<MessageEvent> {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    const live = this.events.forBranch(orgId, branchId).pipe(map((e): MessageEvent => ({ type: e.type, data: e })));
    const heartbeat = interval(25_000).pipe(map((): MessageEvent => ({ type: 'ping', data: { t: Date.now() } })));
    return merge(live, heartbeat);
  }
}
