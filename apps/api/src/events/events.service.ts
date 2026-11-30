import { Injectable } from '@nestjs/common';
import { Subject, type Observable, filter } from 'rxjs';

export type BranchEventType =
  | 'order.created'
  | 'order.updated'
  | 'order.paid'
  | 'order.cancelled'
  | 'kitchen.updated'
  | 'qr.pending'
  | 'table.updated';

export interface BranchEvent {
  organizationId: string;
  branchId: string;
  type: BranchEventType;
  orderId?: string;
  tableId?: string | null;
  orderNumber?: number;
}

/**
 * In-process event bus for live screens (kitchen, waiter, POS). Events only carry ids; screens
 * refetch through the normal (RLS-protected) API. Single API instance on Railway; for several
 * instances swap the Subject for Redis pub/sub.
 */
@Injectable()
export class EventsService {
  private readonly bus = new Subject<BranchEvent>();

  emit(event: BranchEvent): void {
    this.bus.next(event);
  }

  forBranch(organizationId: string, branchId: string): Observable<BranchEvent> {
    return this.bus.pipe(filter((e) => e.organizationId === organizationId && e.branchId === branchId));
  }
}
