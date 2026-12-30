/**
 * Périmètre tenant pour l'ancien snapshot JSONB (`app_state`), le temps de la
 * migration progressive vers les tables relationnelles (RoaDV2 §22, §28).
 *
 * - Un utilisateur salon ne voit et ne peut réécrire que ses établissements.
 * - Un client sans membership voit uniquement le catalogue public publié
 *   et ses propres commandes.
 * - Les hash PIN du personnel ne quittent jamais le serveur dans une réponse.
 * - Seul un SuperAdmin peut modifier plans, CMS et paramètres plateforme.
 */
import type { HairyCutDatabase } from '../src/types/domain.ts';
import type { TenantMembership } from '../src/domain/permissions.ts';

export interface LegacyStateScope {
  userId: string;
  establishmentIds: string[];
  organizationIds: string[];
}

export function computeLegacyScope(
  payload: HairyCutDatabase,
  userId: string,
  memberships: TenantMembership[]
): LegacyStateScope {
  const organizationIds = new Set<string>(memberships.map((m) => m.organizationId));
  for (const org of payload.organizations) {
    if (org.ownerUserId === userId) organizationIds.add(org.id);
  }
  const establishmentIds = new Set<string>(memberships.map((m) => m.establishmentId));
  for (const est of payload.establishments) {
    if (organizationIds.has(est.organizationId)) establishmentIds.add(est.id);
  }
  return {
    userId,
    organizationIds: [...organizationIds],
    establishmentIds: [...establishmentIds],
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type HasEstablishmentId = { establishmentId: string };

function byEstablishment<T extends HasEstablishmentId>(rows: T[], establishmentIds: Set<string>): T[] {
  return rows.filter((r) => establishmentIds.has(r.establishmentId));
}

function filterOrdersForEstablishments(payload: HairyCutDatabase, establishmentIds: Set<string>) {
  const orders: HairyCutDatabase['orders'] = [];
  for (const order of payload.orders) {
    const subOrders = order.subOrders.filter((s) => establishmentIds.has(s.establishmentId));
    if (subOrders.length === 0) continue;
    if (subOrders.length === order.subOrders.length) {
      orders.push(clone(order));
      continue;
    }
    const subtotalXof = subOrders.reduce((sum, s) => sum + s.subtotalXof, 0);
    const platformCommissionXof = subOrders.reduce((sum, s) => sum + s.platformCommissionXof, 0);
    orders.push({
      ...clone(order),
      subOrders: clone(subOrders),
      subtotalXof,
      platformCommissionXof,
      totalXof: subtotalXof + order.deliveryFeeXof,
      idempotencyKey: undefined,
    });
  }
  return orders;
}

export function filterStateForUser(payload: HairyCutDatabase, scope: LegacyStateScope): HairyCutDatabase {
  const establishmentIds = new Set(scope.establishmentIds);
  const organizationIds = new Set(scope.organizationIds);
  const isPublicView = establishmentIds.size === 0;
  const publishedEstIds = new Set(
    payload.establishments.filter((e) => e.isPublished && e.status === 'active').map((e) => e.id)
  );
  const publicOrgIds = new Set(
    payload.establishments.filter((e) => publishedEstIds.has(e.id)).map((e) => e.organizationId)
  );

  const base: HairyCutDatabase = {
    users: [],
    organizations: [],
    establishments: [],
    staff: [],
    services: [],
    products: [],
    inventoryMovements: [],
    customers: [],
    seats: [],
    tickets: [],
    bookings: [],
    expenses: [],
    commissions: [],
    cashClosings: [],
    orders: [],
    plans: clone(payload.plans),
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: clone(payload.platformSettings),
    idempotencyKeys: [],
    cashSessionOpenByEst: {},
    cms: payload.cms ? clone(payload.cms) : undefined,
    customerPreferences: undefined,
  };

  if (isPublicView) {
    return {
      ...base,
      users: payload.users.filter((u) => u.id === scope.userId).map(clone),
      organizations: payload.organizations.filter((o) => publicOrgIds.has(o.id)).map(clone),
      establishments: payload.establishments.filter((e) => publishedEstIds.has(e.id)).map(clone),
      staff: byEstablishment(payload.staff, publishedEstIds)
        .filter((s) => s.active)
        .map((s) => ({ ...clone(s), pinHash: '' })),
      services: byEstablishment(payload.services, publishedEstIds).map(clone),
      products: byEstablishment(payload.products, publishedEstIds)
        .filter((p) => p.publishedToMarketplace && p.moderationStatus === 'approved')
        .map(clone),
      // Ses propres réservations (compte connecté) : indispensables à l'espace client.
      bookings: payload.bookings.filter((b) => b.customerId === scope.userId).map(clone),
      orders: payload.orders
        .filter((o) => o.customerUserId === scope.userId)
        .map((o) => ({ ...clone(o), idempotencyKey: undefined })),
    };
  }

  const allowedOrgNames = new Set(
    payload.organizations.filter((o) => organizationIds.has(o.id)).map((o) => o.name)
  );
  const cashSessionOpenByEst: HairyCutDatabase['cashSessionOpenByEst'] = {};
  for (const [estId, session] of Object.entries(payload.cashSessionOpenByEst)) {
    if (establishmentIds.has(estId)) cashSessionOpenByEst[estId] = clone(session);
  }

  return {
    ...base,
    users: payload.users
      .filter(
        (u) =>
          u.id === scope.userId ||
          u.organizationIds.some((id) => organizationIds.has(id)) ||
          u.establishmentIds.some((id) => establishmentIds.has(id))
      )
      .map((u) => ({ ...clone(u), establishmentIds: u.establishmentIds.filter((id) => establishmentIds.has(id)) })),
    organizations: payload.organizations.filter((o) => organizationIds.has(o.id)).map(clone),
    establishments: payload.establishments.filter((e) => establishmentIds.has(e.id)).map(clone),
    staff: byEstablishment(payload.staff, establishmentIds).map((s) => ({ ...clone(s), pinHash: '' })),
    services: byEstablishment(payload.services, establishmentIds).map(clone),
    products: byEstablishment(payload.products, establishmentIds).map(clone),
    inventoryMovements: byEstablishment(payload.inventoryMovements, establishmentIds).map(clone),
    customers: byEstablishment(payload.customers, establishmentIds).map(clone),
    seats: byEstablishment(payload.seats, establishmentIds).map(clone),
    tickets: byEstablishment(payload.tickets, establishmentIds).map(clone),
    bookings: byEstablishment(payload.bookings, establishmentIds).map(clone),
    expenses: byEstablishment(payload.expenses, establishmentIds).map(clone),
    commissions: byEstablishment(payload.commissions, establishmentIds).map(clone),
    cashClosings: byEstablishment(payload.cashClosings, establishmentIds).map(clone),
    orders: filterOrdersForEstablishments(payload, establishmentIds),
    paymentRequests: payload.paymentRequests.filter((r) => organizationIds.has(r.organizationId)).map(clone),
    supportTickets: payload.supportTickets.filter((t) => allowedOrgNames.has(t.organizationName)).map(clone),
    auditLogs: payload.auditLogs
      .filter((a) => a.establishmentId !== undefined && establishmentIds.has(a.establishmentId))
      .map(clone),
    notifications: payload.notifications
      .filter((n) => n.establishmentId !== undefined && establishmentIds.has(n.establishmentId))
      .map(clone),
    cashSessionOpenByEst,
  };
}

function upsertById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const map = new Map(current.map((row) => [row.id, row]));
  for (const row of incoming) map.set(row.id, clone(row));
  return [...map.values()];
}

function replaceEstablishmentSlice<T extends HasEstablishmentId>(
  current: T[],
  incoming: T[],
  establishmentIds: Set<string>
): T[] {
  const preserved = current.filter((r) => !establishmentIds.has(r.establishmentId));
  const replacement = incoming.filter((r) => establishmentIds.has(r.establishmentId)).map(clone);
  return [...preserved, ...replacement];
}

/**
 * Fusionne l'instantané envoyé par un client salon dans l'instantané serveur
 * en ne réécrivant que son périmètre. Le reste du dépôt (autres tenants,
 * plans, CMS, paramètres) est préservé à l'identique.
 */
export function mergeScopedState(
  current: HairyCutDatabase,
  incoming: HairyCutDatabase,
  scope: LegacyStateScope
): HairyCutDatabase {
  const establishmentIds = new Set(scope.establishmentIds);
  const organizationIds = new Set(scope.organizationIds);
  const allowedOrgNames = new Set(
    current.organizations.filter((o) => organizationIds.has(o.id)).map((o) => o.name)
  );

  const ordersPreserved = current.orders.filter(
    (o) => !o.subOrders.some((s) => establishmentIds.has(s.establishmentId))
  );
  const ordersIncoming = filterOrdersForEstablishments(incoming, establishmentIds);

  const auditById = new Map(current.auditLogs.map((a) => [a.id, a]));
  for (const entry of incoming.auditLogs) {
    if (entry.establishmentId !== undefined && establishmentIds.has(entry.establishmentId)) {
      auditById.set(entry.id, clone(entry));
    }
  }
  const notificationsById = new Map(current.notifications.map((n) => [n.id, n]));
  for (const notification of incoming.notifications) {
    if (notification.establishmentId !== undefined && establishmentIds.has(notification.establishmentId)) {
      notificationsById.set(notification.id, clone(notification));
    }
  }

  const cashSessionOpenByEst: HairyCutDatabase['cashSessionOpenByEst'] = {};
  for (const [estId, session] of Object.entries(current.cashSessionOpenByEst)) {
    if (!establishmentIds.has(estId)) cashSessionOpenByEst[estId] = clone(session);
  }
  for (const [estId, session] of Object.entries(incoming.cashSessionOpenByEst)) {
    if (establishmentIds.has(estId)) cashSessionOpenByEst[estId] = clone(session);
  }

  return {
    ...clone(current),
    users: upsertById(
      current.users,
      incoming.users.filter(
        (u) =>
          u.id === scope.userId ||
          u.organizationIds.some((id) => organizationIds.has(id)) ||
          u.establishmentIds.some((id) => establishmentIds.has(id))
      )
    ),
    organizations: upsertById(
      current.organizations,
      incoming.organizations.filter((o) => organizationIds.has(o.id))
    ),
    establishments: upsertById(
      current.establishments,
      incoming.establishments.filter((e) => establishmentIds.has(e.id))
    ),
    staff: replaceEstablishmentSlice(current.staff, incoming.staff, establishmentIds).map((row) => {
      const currentRow = current.staff.find((s) => s.id === row.id);
      // Les hash PIN sont masques en lecture (pinHash = ''). La valeur recue
      // d'un client salon ne doit jamais effacer le hash serveur existant ;
      // un membre cree localement arrive avec un hash non vide et est conserve.
      return !row.pinHash && currentRow?.pinHash ? { ...row, pinHash: currentRow.pinHash } : row;
    }),
    services: replaceEstablishmentSlice(current.services, incoming.services, establishmentIds),
    products: replaceEstablishmentSlice(current.products, incoming.products, establishmentIds),
    inventoryMovements: replaceEstablishmentSlice(current.inventoryMovements, incoming.inventoryMovements, establishmentIds),
    customers: replaceEstablishmentSlice(current.customers, incoming.customers, establishmentIds),
    seats: replaceEstablishmentSlice(current.seats, incoming.seats, establishmentIds),
    tickets: replaceEstablishmentSlice(current.tickets, incoming.tickets, establishmentIds),
    bookings: replaceEstablishmentSlice(current.bookings, incoming.bookings, establishmentIds),
    expenses: replaceEstablishmentSlice(current.expenses, incoming.expenses, establishmentIds),
    commissions: replaceEstablishmentSlice(current.commissions, incoming.commissions, establishmentIds),
    cashClosings: replaceEstablishmentSlice(current.cashClosings, incoming.cashClosings, establishmentIds),
    orders: [...ordersPreserved.map(clone), ...ordersIncoming],
    paymentRequests: [
      ...current.paymentRequests.filter((r) => !organizationIds.has(r.organizationId)).map(clone),
      ...incoming.paymentRequests.filter((r) => organizationIds.has(r.organizationId)).map(clone),
    ],
    supportTickets: [
      ...current.supportTickets.filter((t) => !allowedOrgNames.has(t.organizationName)).map(clone),
      ...incoming.supportTickets.filter((t) => allowedOrgNames.has(t.organizationName)).map(clone),
    ],
    auditLogs: [...auditById.values()].slice(0, 1000),
    notifications: [...notificationsById.values()],
    idempotencyKeys: [...new Set([...current.idempotencyKeys, ...incoming.idempotencyKeys])],
    cashSessionOpenByEst,
    // Tâches récurrentes & power-ups : remplacés dans le périmètre si le client les envoie,
    // sinon conservés tels quels (compatibilité avec les anciens clients).
    recurringTasks: incoming.recurringTasks
      ? replaceEstablishmentSlice(current.recurringTasks ?? [], incoming.recurringTasks, establishmentIds)
      : clone(current.recurringTasks ?? []),
    taskCompletions: incoming.taskCompletions
      ? replaceEstablishmentSlice(current.taskCompletions ?? [], incoming.taskCompletions, establishmentIds)
      : clone(current.taskCompletions ?? []),
    powerUpLedger: incoming.powerUpLedger
      ? replaceEstablishmentSlice(current.powerUpLedger ?? [], incoming.powerUpLedger, establishmentIds)
      : clone(current.powerUpLedger ?? []),
    establishmentBoosts: incoming.establishmentBoosts
      ? replaceEstablishmentSlice(current.establishmentBoosts ?? [], incoming.establishmentBoosts, establishmentIds)
      : clone(current.establishmentBoosts ?? []),
    // plans, platformSettings, cms, customerPreferences : inchangés côté salon.
  };
}
