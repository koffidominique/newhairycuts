/**
 * Machines à états des workflows métier — RoaDV2 §5.2, §8.3, §10.3, §13.3,
 * §14.2 et §16.3. Toute transition non listée est refusée et historisée.
 */

export const SALON_APPLICATION_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'UNDER_REVIEW',
  'INFORMATION_REQUESTED',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
] as const;
export type SalonApplicationStatus = (typeof SALON_APPLICATION_STATUSES)[number];

export const SALON_APPLICATION_TRANSITIONS: Record<SalonApplicationStatus, SalonApplicationStatus[]> = {
  DRAFT: ['PENDING_REVIEW'],
  PENDING_REVIEW: ['UNDER_REVIEW', 'INFORMATION_REQUESTED', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  UNDER_REVIEW: ['INFORMATION_REQUESTED', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  INFORMATION_REQUESTED: ['UNDER_REVIEW', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  APPROVED: ['SUSPENDED'],
  REJECTED: ['PENDING_REVIEW'],
  SUSPENDED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED'],
};

export const PRODUCT_MODERATION_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'UNDER_REVIEW',
  'CHANGES_REQUESTED',
  'APPROVED',
  'REJECTED',
  'PUBLISHED',
  'SUSPENDED',
  'OUT_OF_STOCK',
  'ARCHIVED',
] as const;
export type ProductModerationStatusV2 = (typeof PRODUCT_MODERATION_STATUSES)[number];

export const PRODUCT_MODERATION_TRANSITIONS: Record<
  ProductModerationStatusV2,
  ProductModerationStatusV2[]
> = {
  DRAFT: ['PENDING_REVIEW', 'ARCHIVED'],
  PENDING_REVIEW: ['UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  UNDER_REVIEW: ['CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  CHANGES_REQUESTED: ['DRAFT', 'PENDING_REVIEW', 'UNDER_REVIEW', 'REJECTED', 'ARCHIVED'],
  APPROVED: ['PUBLISHED', 'SUSPENDED', 'OUT_OF_STOCK', 'ARCHIVED'],
  REJECTED: ['DRAFT', 'PENDING_REVIEW', 'ARCHIVED'],
  PUBLISHED: ['SUSPENDED', 'OUT_OF_STOCK', 'ARCHIVED'],
  SUSPENDED: ['APPROVED', 'PUBLISHED', 'ARCHIVED'],
  OUT_OF_STOCK: ['PUBLISHED', 'SUSPENDED', 'ARCHIVED'],
  ARCHIVED: [],
};

export const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'STOCK_RESERVED',
  'PREPARING',
  'READY_FOR_DELIVERY',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'RETURN_REQUESTED',
  'RETURNED',
  'REFUNDED',
  'DISPUTED',
] as const;
export type OrderStatusV2 = (typeof ORDER_STATUSES)[number];

export const ORDER_TRANSITIONS: Record<OrderStatusV2, OrderStatusV2[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['STOCK_RESERVED', 'CANCELLED', 'DISPUTED'],
  STOCK_RESERVED: ['PREPARING', 'CANCELLED', 'RETURN_REQUESTED', 'DISPUTED'],
  PREPARING: ['READY_FOR_DELIVERY', 'CANCELLED', 'RETURN_REQUESTED', 'DISPUTED'],
  READY_FOR_DELIVERY: ['OUT_FOR_DELIVERY', 'RETURN_REQUESTED', 'DISPUTED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'RETURN_REQUESTED', 'DISPUTED'],
  DELIVERED: ['RETURN_REQUESTED', 'DISPUTED'],
  RETURN_REQUESTED: ['RETURNED', 'REFUNDED', 'DISPUTED'],
  RETURNED: ['REFUNDED', 'DISPUTED'],
  REFUNDED: [],
  CANCELLED: [],
  DISPUTED: ['RETURN_REQUESTED', 'REFUNDED', 'RETURNED'],
};

export const SUBSCRIPTION_STATUSES = [
  'TRIALING',
  'PENDING',
  'ACTIVE',
  'PAST_DUE',
  'GRACE_PERIOD',
  'PAUSED',
  'SUSPENDED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type SubscriptionStatusV2 = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_TRANSITIONS: Record<SubscriptionStatusV2, SubscriptionStatusV2[]> = {
  TRIALING: ['ACTIVE', 'PAST_DUE', 'CANCELLED', 'SUSPENDED'],
  PENDING: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['PAST_DUE', 'GRACE_PERIOD', 'PAUSED', 'SUSPENDED', 'EXPIRED', 'CANCELLED'],
  PAST_DUE: ['GRACE_PERIOD', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'],
  GRACE_PERIOD: ['ACTIVE', 'SUSPENDED', 'EXPIRED'],
  PAUSED: ['ACTIVE', 'EXPIRED', 'CANCELLED'],
  SUSPENDED: ['ACTIVE', 'EXPIRED', 'CANCELLED'],
  EXPIRED: ['PENDING', 'ACTIVE'],
  CANCELLED: ['PENDING', 'ACTIVE'],
};

export const CMS_EDITORIAL_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'PUBLISHED',
  'SCHEDULED',
  'ARCHIVED',
] as const;
export type CmsEditorialStatus = (typeof CMS_EDITORIAL_STATUSES)[number];

export const CMS_EDITORIAL_TRANSITIONS: Record<CmsEditorialStatus, CmsEditorialStatus[]> = {
  DRAFT: ['PENDING_REVIEW', 'PUBLISHED', 'SCHEDULED', 'ARCHIVED'],
  PENDING_REVIEW: ['DRAFT', 'PUBLISHED', 'SCHEDULED', 'ARCHIVED'],
  PUBLISHED: ['DRAFT', 'SCHEDULED', 'ARCHIVED'],
  SCHEDULED: ['PUBLISHED', 'DRAFT', 'ARCHIVED'],
  ARCHIVED: ['DRAFT'],
};

export class WorkflowTransitionError extends Error {
  readonly status = 409;
  constructor(entity: string, from: string, to: string) {
    super(`Transition ${entity} refusée : ${from} → ${to}.`);
    this.name = 'WorkflowTransitionError';
  }
}

export function canTransition<T extends string>(
  transitions: Record<T, T[]>,
  from: string,
  to: string
): boolean {
  return Boolean(transitions[from as T]?.includes(to as T));
}

export function assertTransition<T extends string>(
  entity: string,
  transitions: Record<T, T[]>,
  from: string,
  to: string
): void {
  if (!canTransition(transitions, from, to)) {
    throw new WorkflowTransitionError(entity, from, to);
  }
}
