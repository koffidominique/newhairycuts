export type GlobalRole = 'super_admin' | 'platform_support' | 'customer';

export type EstablishmentRole =
  | 'owner'
  | 'manager'
  | 'supervisor'
  | 'cashier'
  | 'stylist'
  | 'inventory_manager';

export type Permission =
  | 'dashboard.view'
  | 'establishment.view'
  | 'establishment.update'
  | 'bookings.view'
  | 'bookings.create'
  | 'bookings.update'
  | 'bookings.cancel'
  | 'sales.view'
  | 'sales.create'
  | 'sales.validate'
  | 'sales.refund'
  | 'sales.discount'
  | 'cash.view'
  | 'cash.open'
  | 'cash.close'
  | 'services.view'
  | 'services.create'
  | 'services.update'
  | 'services.delete'
  | 'customers.view'
  | 'customers.create'
  | 'customers.update'
  | 'staff.view'
  | 'staff.create'
  | 'staff.update'
  | 'staff.suspend'
  | 'inventory.view'
  | 'inventory.update'
  | 'finance.view'
  | 'finance.expenses.manage'
  | 'finance.reports.view'
  | 'subscriptions.view'
  | 'subscriptions.manage'
  | 'marketplace.manage'
  | 'staff.manager_invite'
  | 'finance.reports.advanced'
  | 'permissions.manage'
  | 'audit.view';

export type SubscriptionPlanId = 'trial' | 'essentiel' | 'pro' | 'reseau';

export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'past_due'
  | 'suspended'
  | 'expired'
  | 'cancelled';

export type SeatStatus = 'free' | 'occupied' | 'waiting' | 'in_progress' | 'cleaning';

export type TicketStatus =
  | 'draft'
  | 'open'
  | 'in_progress'
  | 'pending_payment'
  | 'paid'
  | 'cancelled'
  | 'refunded';

export type PaymentMethod = 'cash' | 'wave' | 'orange_money' | 'mtn_momo' | 'card' | 'combined';

export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'return_requested'
  | 'cancelled'
  | 'refunded';

export type ProductModerationStatus = 'approved' | 'pending' | 'rejected' | 'suspended';

export interface UserAccount {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  globalRole: GlobalRole;
  status: 'active' | 'suspended';
  createdAt: string;
  organizationIds: string[];
  establishmentIds: string[];
}

export interface Organization {
  id: string;
  name: string;
  ownerUserId: string;
  subscriptionPlanId: SubscriptionPlanId;
  subscriptionStatus: SubscriptionStatus;
  subscriptionRenewsAt: string;
  gracePeriodDays: number;
  /** Plan cible d'un downgrade programmé (prend effet à subscriptionPendingEffectiveAt). */
  subscriptionPendingPlanId?: SubscriptionPlanId;
  subscriptionPendingEffectiveAt?: string;
  status: 'active' | 'suspended';
  suspensionReason?: string;
  createdAt: string;
}

export interface OpeningHour {
  day: string;
  open: string;
  close: string;
  closed: boolean;
}

export interface OnboardingState {
  infoCompleted: boolean;
  servicesCompleted: boolean;
  teamCompleted: boolean;
  hoursCompleted: boolean;
  cashCompleted: boolean;
  published: boolean;
}

export type SalonAudience = 'homme' | 'dame' | 'enfant';

export interface Establishment {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string;
  phone: string;
  email: string;
  address: string;
  commune: string;
  city: string;
  country: string;
  imageUrl?: string;
  audiences?: SalonAudience[];
  serviceCategories?: string[];
  rating: number;
  reviewCount: number;
  seatCount: number;
  isPublished: boolean;
  status: 'active' | 'suspended';
  openingHours: OpeningHour[];
  onboarding: OnboardingState;
  defaultCommissionRate: number; // integer percentage e.g. 30
  productCommissionRate: number; // integer percentage e.g. 10
  createdAt: string;
}

export interface StaffMember {
  id: string;
  /** Compte utilisateur lie (proprietaire cree a l'approbation Webmaster), si applicable. */
  userId?: string;
  establishmentId: string;
  fullName: string;
  role: EstablishmentRole;
  specialty: string;
  phone: string;
  pinHash: string;
  failedPinAttempts: number;
  pinLocked: boolean;
  /**
   * Accès personnalisés définis par le Propriétaire — en pratique pour le rôle
   * Gérant (« manager ») : quand ce tableau est défini, il restreint la matrice
   * du rôle (principe du moindre privilège, comme les customPermissions des
   * adhésions serveur). Un tableau vide = aucun accès.
   */
  customPermissions?: Permission[];
  serviceCommissionRate: number; // integer %
  productCommissionRate: number; // integer %
  active: boolean;
  createdAt: string;
}

export interface ServiceItem {
  id: string;
  establishmentId: string;
  category: string;
  name: string;
  description: string;
  priceXof: number; // integer XOF
  durationMin: number;
  active: boolean;
  popular?: boolean;
}

export interface ProductItem {
  id: string;
  establishmentId: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  priceXof: number; // integer XOF
  promoPriceXof?: number;
  stockQty: number;
  lowStockThreshold: number;
  imageUrl?: string;
  publishedToMarketplace: boolean;
  moderationStatus: ProductModerationStatus;
  rejectionReason?: string;
  rating: number;
  reviewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMovement {
  id: string;
  establishmentId: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'sale' | 'return' | 'adjustment' | 'loss';
  deltaQty: number;
  resultingQty: number;
  reason: string;
  referenceId?: string;
  operatorName: string;
  createdAt: string;
}

export interface CustomerRecord {
  id: string;
  establishmentId: string;
  fullName: string;
  phone: string;
  email: string;
  loyaltyPoints: number;
  totalVisits: number;
  totalSpentXof: number; // integer XOF
  notes: string;
  lastVisitAt?: string;
  createdAt: string;
}

export interface SalonSeat {
  id: string;
  establishmentId: string;
  number: number;
  label: string;
  status: SeatStatus;
  assignedStylistId?: string;
  activeTicketId?: string;
}

export interface TicketLineItem {
  id: string;
  kind: 'service' | 'product';
  refId: string;
  name: string;
  unitPriceXof: number; // integer XOF
  qty: number;
}

export interface PaymentEntry {
  id: string;
  method: Exclude<PaymentMethod, 'combined'>;
  amountXof: number; // integer XOF
  reference?: string;
  createdAt: string;
}

export interface TicketRecord {
  id: string;
  reference: string;
  establishmentId: string;
  customerId?: string;
  customerName: string;
  stylistId?: string;
  stylistName?: string;
  seatId?: string;
  items: TicketLineItem[];
  subtotalXof: number;
  discountXof: number;
  totalXof: number;
  paidXof: number;
  payments: PaymentEntry[];
  status: TicketStatus;
  refundReason?: string;
  idempotencyKey?: string;
  createdAt: string;
  paidAt?: string;
}

export interface BookingRecord {
  id: string;
  reference: string;
  establishmentId: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  serviceId: string;
  serviceName: string;
  stylistId: string;
  stylistName: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  durationMin: number;
  amountXof: number;
  depositXof: number;
  status: BookingStatus;
  notes?: string;
  createdAt: string;
}

export interface ExpenseRecord {
  id: string;
  establishmentId: string;
  category: string;
  label: string;
  amountXof: number;
  paymentMethod: Exclude<PaymentMethod, 'combined'>;
  operatorName: string;
  date: string;
  createdAt: string;
}

export interface CommissionTransaction {
  id: string;
  establishmentId: string;
  ticketId: string;
  ticketReference: string;
  stylistId: string;
  stylistName: string;
  kind: 'service' | 'product';
  baseAmountXof: number;
  ratePercent: number; // snapshot at sale time
  commissionXof: number;
  createdAt: string;
}

export interface CashClosingRecord {
  id: string;
  establishmentId: string;
  openingFloatXof: number;
  cashInXof: number;
  cashExpensesXof: number;
  cashRefundsXof: number;
  theoreticalBalanceXof: number;
  actualBalanceXof: number;
  varianceXof: number;
  operatorName: string;
  notes: string;
  closedAt: string;
}

export interface MarketplaceOrderItem {
  productId: string;
  productName: string;
  establishmentId: string;
  establishmentName: string;
  vendorUnitPriceXof?: number;
  unitPriceXof: number;
  qty: number;
  lineTotalXof: number;
  commissionRatePercent: number;
  platformCommissionXof: number;
  /** Part de la remise code promo affectée à cette ligne (0/absent = aucune). */
  discountXof?: number;
}

export interface VendorSubOrder {
  id: string;
  parentOrderId: string;
  reference: string;
  establishmentId: string;
  establishmentName: string;
  items: MarketplaceOrderItem[];
  subtotalXof: number;
  platformCommissionXof: number;
  vendorNetXof: number;
  /** Remise code promo de cette sous-commande (déjà déduite du sous-total). */
  discountXof?: number;
  /** Points fidélité crédités à la livraison de cette sous-commande. */
  loyaltyCreditedAt?: string;
  loyaltyPointsCredited?: number;
  status: OrderStatus;
  fulfillmentMode: 'pickup' | 'seller_delivery';
  updatedAt: string;
  /**
   * Vérification de disponibilité (modèle dropshipping) : le webmaster
   * contacte la boutique pour confirmer le stock, ou la confirmation de
   * la commande par le salon vaut vérification. La préparation est
   * bloquée tant que le résultat n'est pas 'available'.
   */
  availabilityOutcome?: 'available' | 'unavailable';
  availabilityCheckedAt?: string;
  availabilityCheckedBy?: string;
  availabilityNote?: string;
}

/** Avis client vérifié sur un produit marketplace (achat expédié/livré requis). */
export interface ProductReview {
  id: string;
  productId: string;
  establishmentId: string;
  orderId: string;
  customerName: string;
  /** Clé d'unicité par client (compte > téléphone > nom normalisé). */
  customerKey: string;
  rating: number; // 1..5
  comment: string;
  createdAt: string;
}

/** Demande de retour d'une sous-commande livrée, décidée par le salon vendeur. */
export interface MarketplaceReturnRequest {
  id: string;
  reference: string;
  orderId: string;
  subOrderId: string;
  subOrderReference: string;
  establishmentId: string;
  establishmentName: string;
  customerName: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  /** Vrai si les articles ont été restitués en stock à l'acceptation. */
  restocked: boolean;
  decisionNote?: string;
  createdAt: string;
  decidedAt?: string;
}

/** Code promo marketplace : plateforme (establishmentId null) ou d'un salon vendeur. */
export interface MarketplaceCoupon {
  id: string;
  code: string;
  description: string;
  /** Null = code plateforme (webmaster), applicable à tout le panier. */
  establishmentId: string | null;
  kind: 'percent' | 'fixed';
  /** Pourcentage entier (1-90) si kind=percent, montant XOF si kind=fixed. */
  value: number;
  /** Sous-total éligible minimum requis (0 = aucun seuil). */
  minSubtotalXof: number;
  /** Plafond de remise (optionnel, surtout pour les pourcentages). */
  maxDiscountXof?: number;
  startsAt?: string;
  expiresAt?: string;
  /** Limite totale d'utilisations (optionnel). */
  usageLimit?: number;
  usedCount: number;
  active: boolean;
  createdByName: string;
  createdAt: string;
}

export interface MarketplaceOrder {
  id: string;
  reference: string;
  customerUserId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  fulfillmentMode: 'pickup' | 'seller_delivery';
  paymentMethod: Exclude<PaymentMethod, 'combined'>;
  paymentStatus: 'pending_verification' | 'confirmed';
  subtotalXof: number;
  deliveryFeeXof: number;
  totalXof: number;
  platformCommissionXof: number;
  /** Code promo appliqué (normalisé majuscules), le cas échéant. */
  couponCode?: string;
  /** Remise totale du code promo (déjà déduite du sous-total). */
  discountXof?: number;
  /** Points fidélité échangés pour cette commande, le cas échéant. */
  loyaltyPointsUsed?: number;
  loyaltyDiscountXof?: number;
  subOrders: VendorSubOrder[];
  idempotencyKey?: string;
  createdAt: string;
}

/**
 * Identifiants stables des fonctionnalités des forfaits SaaS.
 * Distincts des permissions métier (rôles) et des quotas quantitatifs :
 * l'accès effectif = abonnement actif + fonctionnalité du plan + rôle + périmètre.
 */
export type FeatureKey =
  | 'dashboard.basic'
  | 'pos'
  | 'tickets'
  | 'cash.closing'
  | 'services.management'
  | 'customers.management'
  | 'booking'
  | 'queue'
  | 'team.basic'
  | 'manager.accounts'
  | 'team.advanced'
  | 'planning.advanced'
  | 'commissions'
  | 'inventory.basic'
  | 'inventory.advanced'
  | 'finance.basic'
  | 'finance.advanced'
  | 'reports.advanced'
  | 'marketplace'
  | 'customer.loyalty'
  | 'marketing.campaigns'
  | 'exports'
  | 'multi.establishment'
  | 'network.analytics'
  | 'permissions.custom'
  | 'audit.advanced'
  | 'support.priority'
  | 'showcase.gallery'
  | 'showcase.featured';

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  name: string;
  description: string;
  monthlyPriceXof: number;
  trialDays: number;
  maxEstablishments: number;
  maxStaff: number;
  /** Comptes Gérants actifs maximum (les invitations en attente réservent une place). */
  maxManagerAccounts: number;
  /**
   * Fonctionnalités incluses (catalogue central). Absent = défaut du catalogue
   * pour cet identifiant de plan ; les anciens drapeaux marketplaceEnabled /
   * advancedReportsEnabled restent lus comme compatibilité (voir resolvePlanFeatures).
   */
  features?: FeatureKey[];
  marketplaceEnabled: boolean;
  advancedReportsEnabled: boolean;
  visible: boolean;
  /** Plan mis en avant commercialement (« recommandé »). */
  recommended?: boolean;
  /** Archivé : non sélectionnable pour une nouvelle souscription, historique conservé. */
  archived?: boolean;
  /** Version de configuration commerciale (incrémentée à chaque modification SuperAdmin). */
  version?: number;
  updatedAt?: string;
  sortOrder: number;
}

export interface ManualSubscriptionPaymentRequest {
  id: string;
  organizationId: string;
  organizationName: string;
  requestedPlanId: SubscriptionPlanId;
  /** Instantané serveur (prix et version du plan au moment de la demande) — jamais fourni par le client. */
  planVersion?: number;
  planName?: string;
  amountXof: number;
  provider: 'wave' | 'orange_money' | 'mtn_momo' | 'virement';
  paymentReference: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  createdAt: string;
  reviewedAt?: string;
}

export interface SupportTicket {
  id: string;
  reference: string;
  organizationName: string;
  requesterName: string;
  category: 'technique' | 'facturation' | 'marketplace' | 'compte';
  priority: 'basse' | 'normale' | 'haute';
  subject: string;
  status: 'open' | 'in_progress' | 'resolved';
  messages: { sender: string; body: string; createdAt: string }[];
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  establishmentId?: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  channel: 'in_app' | 'email' | 'sms' | 'whatsapp';
  status: 'unread' | 'read';
  target: 'salon' | 'superadmin' | 'customer';
  establishmentId?: string;
  /** Utilisateur destinataire (compte client connecté), le cas échéant. */
  userId?: string;
  /** Auteur du message lorsqu’il provient d’un utilisateur (messagerie interne). */
  senderUserId?: string;
  senderName?: string;
  createdAt: string;
}

export interface PlatformAnnouncement {
  title: string;
  message: string;
  level: 'info' | 'warning';
  active: boolean;
  updatedAt: string;
}

export interface PlatformSettings {
  platformName: string;
  supportPhone: string;
  supportEmail: string;
  defaultCurrency: 'XOF';
  timezone: 'Africa/Abidjan';
  marketplaceCommissionRate: number; // integer %
  deliveryFeeXof: number;
  maintenanceMode: boolean;
  /** Annonce du SuperAdmin affichée en bannière dans les salons (optionnelle). */
  announcement?: PlatformAnnouncement;
  /** Programme de fidélité boutique (optionnel : défauts du domaine si absent). */
  loyalty?: LoyaltySettings;
}

export interface LoyaltySettings {
  enabled: boolean;
  /** 1 point gagné par tranche de ce montant (XOF). */
  earnUnitXof: number;
  /** Valeur d'un point en XOF lors de l'échange. */
  pointValueXof: number;
  /** Nombre minimum de points pour échanger. */
  minRedeemPoints: number;
  /** Plafond d'échange en % du sous-total du panier. */
  maxRedeemPercentOfSubtotal: number;
}

/** Compte de points boutique d'un client (clé téléphone normalisé). */
export interface LoyaltyAccount {
  customerKey: string;
  customerName: string;
  customerPhone: string;
  balancePoints: number;
  lifetimeEarnedPoints: number;
  lifetimeRedeemedPoints: number;
  updatedAt: string;
}

export interface LoyaltyTransaction {
  id: string;
  customerKey: string;
  customerName: string;
  type: 'earn' | 'redeem' | 'clawback' | 'adjustment';
  /** Signé : positif = crédit, négatif = débit. */
  points: number;
  balanceAfter: number;
  label: string;
  orderId?: string;
  subOrderId?: string;
  reference?: string;
  createdAt: string;
}

export interface CmsFeatureCard {
  id: string;
  title: string;
  description: string;
  active: boolean;
}

export interface CmsTestimonial {
  id: string;
  author: string;
  role: string;
  quote: string;
  rating: number;
  visible: boolean;
}

export interface CmsArticle {
  id: string;
  title: string;
  summary: string;
  body?: string;
  tag: string;
  authorName?: string;
  readTimeMin?: number;
  publishedAt: string;
  imageUrl?: string;
  featured?: boolean;
  published: boolean;
}

export interface CmsRevenuePillar {
  id: string;
  title: string;
  description: string;
  badge?: string;
  active: boolean;
}

export interface SiteCmsContent {
  announcementEnabled: boolean;
  announcementText: string;
  announcementCta: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  heroImageUrl: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  visionTitle: string;
  visionBody: string;
  features: CmsFeatureCard[];
  testimonialsTitle: string;
  testimonials: CmsTestimonial[];
  newsTitle: string;
  editorialTitle?: string;
  editorialSubtitle?: string;
  articles: CmsArticle[];
  businessModelTitle?: string;
  businessModelSubtitle?: string;
  revenuePillars?: CmsRevenuePillar[];
  ambitionTitle?: string;
  ambitionBody?: string;
  ambitionTagline?: string;
  ambitionCta?: string;
  updatedAt: string;
}

export interface CustomerPreferences {
  fullName: string;
  phone: string;
  email: string;
  address: string;
  favoriteSalonIds: string[];
  favoriteProductIds: string[];
}

export type TaskRecurrence = 'daily' | 'weekly' | 'monthly';

/** Modèle de routine prédéfini proposé aux salons (activable en un clic). */
export interface RecurringTaskTemplate {
  id: string;
  title: string;
  description: string;
  recurrence: TaskRecurrence;
  /** Jour de semaine pour les tâches hebdomadaires : 0 = dimanche … 6 = samedi (convention Date.getDay()). */
  weekday?: number;
  /** Jour du mois (1..28) pour les tâches mensuelles. */
  dayOfMonth?: number;
  powerUpsReward: number;
}

/** Une tâche récurrente d'un établissement (issue d'un modèle ou créée sur mesure). */
export interface RecurringTask {
  id: string;
  establishmentId: string;
  title: string;
  description: string;
  recurrence: TaskRecurrence;
  weekday?: number;
  dayOfMonth?: number;
  /** Membre assigné ; absent = toute l'équipe peut valider. */
  assigneeStaffId?: string;
  /** PowerUps ⚡ gagnés par une validation à temps (moitié, arrondie au supérieur, si en retard). */
  powerUpsReward: number;
  templateId?: string;
  active: boolean;
  createdByStaffId?: string;
  createdAt: string;
}

/** Validation d'une occurrence datée d'une tâche récurrente, par un membre de l'équipe. */
export interface TaskCompletion {
  id: string;
  taskId: string;
  establishmentId: string;
  /** Date d'échéance de l'occurrence validée (yyyy-mm-dd). */
  occurrenceDate: string;
  completedByStaffId: string;
  completedAt: string;
  onTime: boolean;
  powerUpsEarned: number;
}

export type PowerUpLedgerKind = 'task_reward' | 'boost_purchase';

/** Écriture du portefeuille PowerUp d'un opérateur (solde = somme des écritures). */
export interface PowerUpLedgerEntry {
  id: string;
  staffId: string;
  establishmentId: string;
  kind: PowerUpLedgerKind;
  /** Positif : gain ; négatif : dépense. */
  amount: number;
  balanceAfter: number;
  label: string;
  taskCompletionId?: string;
  boostId?: string;
  createdAt: string;
}

/** Boost de visibilité d'un établissement, acheté avec les PowerUps d'un opérateur. */
export interface EstablishmentBoost {
  id: string;
  establishmentId: string;
  activatedByStaffId: string;
  activatedAt: string;
  expiresAt: string;
  costPowerUps: number;
  durationHours: number;
}

export interface HairyCutDatabase {
  users: UserAccount[];
  organizations: Organization[];
  establishments: Establishment[];
  staff: StaffMember[];
  services: ServiceItem[];
  products: ProductItem[];
  inventoryMovements: InventoryMovement[];
  customers: CustomerRecord[];
  seats: SalonSeat[];
  tickets: TicketRecord[];
  bookings: BookingRecord[];
  expenses: ExpenseRecord[];
  commissions: CommissionTransaction[];
  cashClosings: CashClosingRecord[];
  orders: MarketplaceOrder[];
  plans: SubscriptionPlan[];
  paymentRequests: ManualSubscriptionPaymentRequest[];
  supportTickets: SupportTicket[];
  auditLogs: AuditLogEntry[];
  notifications: AppNotification[];
  platformSettings: PlatformSettings;
  idempotencyKeys: string[];
  /** Tâches récurrentes, validations, portefeuille PowerUp et boosts de visibilité.
   *  Optionnels : les états persistés antérieurs ne les contiennent pas (backfill à la lecture). */
  recurringTasks?: RecurringTask[];
  taskCompletions?: TaskCompletion[];
  powerUpLedger?: PowerUpLedgerEntry[];
  establishmentBoosts?: EstablishmentBoost[];
  /** Avis produits marketplace (optionnel : états persistés antérieurs sans avis). */
  productReviews?: ProductReview[];
  /** Demandes de retour marketplace (optionnel : états persistés antérieurs). */
  marketplaceReturns?: MarketplaceReturnRequest[];
  marketplaceCoupons?: MarketplaceCoupon[];
  /** Comptes et grand livre du programme de fidélité boutique (optionnels). */
  loyaltyAccounts?: LoyaltyAccount[];
  loyaltyTransactions?: LoyaltyTransaction[];
  cashSessionOpenByEst: Record<string, { openedAt: string; openingFloatXof: number; operatorName: string } | null>;
  cms?: SiteCmsContent;
  customerPreferences?: CustomerPreferences;
}

export type AppUniverse = 'public' | 'customer' | 'salon' | 'superadmin';
export type PublicTab = 'home' | 'salons' | 'boutique' | 'salon_detail' | 'editorial' | 'editorial_detail';
export type SalonNavSection =
  | 'overview'
  | 'pos'
  | 'tickets'
  | 'calendar'
  | 'services'
  | 'customers'
  | 'team'
  | 'inventory'
  | 'finance'
  | 'boutique'
  | 'chat'
  | 'queue'
  | 'tasks'
  | 'onboarding'
  | 'gallery'
  | 'settings';
export type AdminNavSection =
  | 'overview'
  | 'chat'
  | 'salons'
  | 'applications'
  | 'users'
  | 'plans'
  | 'payments'
  | 'marketplace'
  | 'cms'
  | 'support'
  | 'audit'
  | 'settings';
