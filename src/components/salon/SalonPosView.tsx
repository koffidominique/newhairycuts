import React, { useMemo, useState } from 'react';
import {
  Plus,
  Minus,
  Trash2,
  Printer,
  CheckCircle2,
  Armchair,
  CreditCard,
} from 'lucide-react';
import type {
  Establishment,
  EstablishmentRole,
  HairyCutDatabase,
  PaymentMethod,
  SeatStatus,
  StaffMember,
  TicketRecord,
} from '../../types/domain';
import { hasPermission } from '../../config/permissions';
import { formatDateTimeFr, formatXof, generateId } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import { getCustomerTier } from '../../domain/queueInsights';
import { executeAtomicSale } from '../../services/hairycutStore';
import { createSaleViaApi } from '../../services/tenantApiClient';

const SEAT_STATUS_META: Record<SeatStatus, { label: string; colorClass: string }> = {
  free: { label: 'Libre', colorClass: 'text-success' },
  occupied: { label: 'Occupé', colorClass: 'text-ink' },
  waiting: { label: 'En attente', colorClass: 'text-warning' },
  in_progress: { label: 'En cours', colorClass: 'text-info' },
  cleaning: { label: 'Nettoyage', colorClass: 'text-muted' },
};

interface SalonPosViewProps {
  db: HairyCutDatabase;
  establishment: Establishment;
  operatorName: string;
  operatorRole: EstablishmentRole;
  /** Membre complet : permet de tenir compte des accès personnalisés (Gérant). */
  operatorStaff?: StaffMember | null;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  /** Si présent, la vente est encaissée via l'API serveur (prix relus côté serveur). */
  authToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
}

export function SalonPosView({
  db,
  establishment,
  operatorName,
  operatorRole,
  operatorStaff,
  onUpdateDb,
  onNotify,
  authToken,
  onServerSynced,
}: SalonPosViewProps) {
  const [saleBusy, setSaleBusy] = useState(false);
  const [catalogMode, setCatalogMode] = useState<'services' | 'products'>('services');
  const [selectedSeatId, setSelectedSeatId] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [walkInName, setWalkInName] = useState('Client de passage');
  const [selectedStylistId, setSelectedStylistId] = useState<string>(
    db.staff.find((s) => s.establishmentId === establishment.id && s.active)?.id ?? ''
  );
  const [ticketItems, setTicketItems] = useState<{ kind: 'service' | 'product'; refId: string; name: string; priceXof: number; qty: number }[]>([]);
  const [discountXof, setDiscountXof] = useState(0);
  const [payMethod, setPayMethod] = useState<Exclude<PaymentMethod, 'combined'>>('cash');
  const [payRef, setPayRef] = useState('');
  const [secondaryMethod, setSecondaryMethod] = useState<Exclude<PaymentMethod, 'combined'> | ''>('');
  const [secondaryAmount, setSecondaryAmount] = useState(0);
  const [receiptTicket, setReceiptTicket] = useState<TicketRecord | null>(null);
  const receiptCustomer = receiptTicket?.customerId
    ? db.customers.find((c) => c.id === receiptTicket.customerId) ?? null
    : null;
  const receiptTier = receiptCustomer ? getCustomerTier(receiptCustomer) : null;
  // Même règle que la caisse (hairycutStore) : 1 point fidélité par tranche de 500 XOF encaissés.
  const receiptPointsEarned = receiptTicket ? Math.floor(receiptTicket.totalXof / 500) : 0;

  const canDiscount = hasPermission(operatorRole, 'sales.discount', operatorStaff);
  const canValidate = hasPermission(operatorRole, 'sales.validate', operatorStaff);

  const seats = useMemo(
    () => db.seats.filter((s) => s.establishmentId === establishment.id),
    [db.seats, establishment.id]
  );
  const services = useMemo(
    () => db.services.filter((s) => s.establishmentId === establishment.id && s.active),
    [db.services, establishment.id]
  );
  const products = useMemo(
    () => db.products.filter((p) => p.establishmentId === establishment.id),
    [db.products, establishment.id]
  );
  const customers = useMemo(
    () => db.customers.filter((c) => c.establishmentId === establishment.id),
    [db.customers, establishment.id]
  );
  const staff = useMemo(
    () => db.staff.filter((s) => s.establishmentId === establishment.id && s.active),
    [db.staff, establishment.id]
  );

  const subtotal = ticketItems.reduce((s, i) => s + i.priceXof * i.qty, 0);
  const safeDiscount = canDiscount ? Math.min(subtotal, Math.max(0, discountXof)) : 0;
  const total = subtotal - safeDiscount;
  const primaryAmount = secondaryMethod ? Math.max(0, total - secondaryAmount) : total;

  function cycleSeatStatus(seatId: string) {
    const order: SeatStatus[] = ['free', 'waiting', 'in_progress', 'cleaning'];
    const seat = seats.find((s) => s.id === seatId);
    if (!seat) return;
    const nextStatus = order[(order.indexOf(seat.status) + 1) % order.length];
    onUpdateDb({
      ...db,
      seats: db.seats.map((s) => (s.id === seatId ? { ...s, status: nextStatus } : s)),
    });
    if (nextStatus === 'in_progress') setSelectedSeatId(seatId);
    onNotify(`${seat.label} → ${SEAT_STATUS_META[nextStatus].label}`, 'info');
  }

  function addItem(kind: 'service' | 'product', refId: string, name: string, priceXof: number, maxStock?: number) {
    const existing = ticketItems.find((i) => i.kind === kind && i.refId === refId);
    if (existing) {
      if (maxStock !== undefined && existing.qty >= maxStock) {
        onNotify(`Stock maximal atteint pour ${name}.`, 'error');
        return;
      }
      setTicketItems(
        ticketItems.map((i) =>
          i.kind === kind && i.refId === refId ? { ...i, qty: i.qty + 1 } : i
        )
      );
    } else {
      if (maxStock !== undefined && maxStock <= 0) {
        onNotify(`${name} est en rupture de stock.`, 'error');
        return;
      }
      setTicketItems([...ticketItems, { kind, refId, name, priceXof, qty: 1 }]);
    }
  }

  function updateQty(kind: 'service' | 'product', refId: string, delta: number) {
    setTicketItems(
      ticketItems
        .map((i) => {
          if (i.kind !== kind || i.refId !== refId) return i;
          const nextQty = i.qty + delta;
          if (nextQty <= 0) return null;
          if (kind === 'product') {
            const p = products.find((pr) => pr.id === refId);
            if (p && nextQty > p.stockQty) return i;
          }
          return { ...i, qty: nextQty };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    );
  }

  async function handleValidateSale() {
    if (!canValidate || saleBusy) {
      if (!canValidate) onNotify('Permission refusée : ce rôle ne peut pas encaisser.', 'error');
      return;
    }
    const cust = customers.find((c) => c.id === selectedCustomerId);
    const payments: { method: Exclude<PaymentMethod, 'combined'>; amountXof: number; reference?: string }[] = [
      { method: payMethod, amountXof: primaryAmount, reference: payRef || undefined },
    ];
    if (secondaryMethod && secondaryAmount > 0) {
      payments.push({ method: secondaryMethod, amountXof: secondaryAmount });
    }
    const saleInput = {
      customerId: cust?.id,
      customerName: cust?.fullName ?? walkInName,
      stylistId: selectedStylistId || undefined,
      seatId: selectedSeatId || undefined,
      items: ticketItems.map((i) => ({ kind: i.kind, refId: i.refId, qty: i.qty })),
      discountXof: safeDiscount,
      payments,
      idempotencyKey: generateId('idem_sale'),
    };
    setSaleBusy(true);
    try {
      if (authToken) {
        const { ticket } = await createSaleViaApi(authToken, establishment.id, saleInput);
        setReceiptTicket(ticket);
        setTicketItems([]);
        setDiscountXof(0);
        setPayRef('');
        setSecondaryMethod('');
        setSecondaryAmount(0);
        setSelectedSeatId('');
        onNotify(`Vente ${ticket.reference} encaissée (${formatXof(ticket.totalXof)})`, 'success');
        await onServerSynced?.();
        return;
      }
      const { db: nextDb, ticket } = executeAtomicSale(db, {
        establishmentId: establishment.id,
        ...saleInput,
        operatorName,
        operatorRole,
      });
      onUpdateDb(nextDb);
      setReceiptTicket(ticket);
      setTicketItems([]);
      setDiscountXof(0);
      setPayRef('');
      setSecondaryMethod('');
      setSecondaryAmount(0);
      setSelectedSeatId('');
      onNotify(`Vente ${ticket.reference} encaissée (${formatXof(ticket.totalXof)})`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur transaction caisse.', 'error');
    } finally {
      setSaleBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Seats Strip */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-ink">
            Sièges de l’établissement ({seats.length})
          </h2>
          <p className="text-xs text-ink">
            Cliquez sur un siège pour changer son statut
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {seats.map((seat) => {
            const meta = SEAT_STATUS_META[seat.status];
            const stylist = staff.find((s) => s.id === seat.assignedStylistId);
            const selected = selectedSeatId === seat.id;
            return (
              <ElevatedCard
                key={seat.id}
                onClick={() => {
                  setSelectedSeatId(seat.id);
                  cycleSeatStatus(seat.id);
                }}
                className={`p-3.5 ${selected ? 'ring-2 ring-focus' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <Armchair className="w-4 h-4 text-ink" />
                  <span className={`text-[11px] font-semibold ${meta.colorClass}`}>{meta.label}</span>
                </div>
                <p className="mt-2 text-sm font-bold text-ink">{seat.label}</p>
                <p className="text-[11px] text-ink truncate">
                  {stylist?.fullName ?? 'Non assigné'}
                </p>
              </ElevatedCard>
            );
          })}
        </div>
      </div>

      {/* POS Split: Catalog + Active Ticket Builder */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <SegmentedControl
              layoutId="pos-catalog-mode"
              value={catalogMode}
              onChange={setCatalogMode}
              options={[
                { value: 'services', label: `Prestations (${services.length})` },
                { value: 'products', label: `Produits (${products.length})` },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {catalogMode === 'services'
              ? services.map((srv) => (
                  <ElevatedCard
                    key={srv.id}
                    onClick={() => addItem('service', srv.id, srv.name, srv.priceXof)}
                    className="p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-ink">
                        {srv.category} · {srv.durationMin} min
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-ink truncate">
                        {srv.name}
                      </p>
                    </div>
                    <span className="text-sm font-mono font-bold tabular-nums shrink-0 text-ink">
                      {formatXof(srv.priceXof)}
                    </span>
                  </ElevatedCard>
                ))
              : products.map((prod) => (
                  <ElevatedCard
                    key={prod.id}
                    onClick={() =>
                      addItem(
                        'product',
                        prod.id,
                        prod.name,
                        prod.promoPriceXof ?? prod.priceXof,
                        prod.stockQty
                      )
                    }
                    className="p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-ink">
                        {prod.category} · Stock : {prod.stockQty}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-ink truncate">
                        {prod.name}
                      </p>
                    </div>
                    <span className="text-sm font-mono font-bold tabular-nums shrink-0 text-ink">
                      {formatXof(prod.promoPriceXof ?? prod.priceXof)}
                    </span>
                  </ElevatedCard>
                ))}
          </div>
        </div>

        {/* Active Ticket Panel */}
        <ElevatedCard interactive={false} className="xl:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-line">
            <div>
              <h3 className="text-base font-bold text-ink">Ticket en cours</h3>
              <p className="text-xs text-ink">
                Prix certifiés catalogue · Déduction atomique stock
              </p>
            </div>
            {selectedSeatId && (
              <span className="text-xs font-mono font-semibold text-ink">
                {seats.find((s) => s.id === selectedSeatId)?.label}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>Client</label>
              <select
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Client de passage</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Coiffeur (commission)</label>
              <select
                value={selectedStylistId}
                onChange={(e) => setSelectedStylistId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Aucun</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.serviceCommissionRate}%)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!selectedCustomerId && (
            <div>
              <label className={LABEL_CLASS}>Nom client (optionnel)</label>
              <input value={walkInName} onChange={(e) => setWalkInName(e.target.value)} className={INPUT_CLASS} />
            </div>
          )}

          <div className="space-y-2 max-h-56 overflow-y-auto py-1">
            {ticketItems.length === 0 ? (
              <p className="text-xs text-center text-ink py-6">
                Sélectionnez une prestation ou un produit à gauche pour composer le ticket.
              </p>
            ) : (
              ticketItems.map((item) => (
                <div
                  key={`${item.kind}_${item.refId}`}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-surface"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-ink truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] font-mono text-ink">
                      {formatXof(item.priceXof)} × {item.qty}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateQty(item.kind, item.refId, -1)}
                      className="w-6 h-6 rounded border border-line bg-surface flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateQty(item.kind, item.refId, 1)}
                      className="w-6 h-6 rounded border border-line bg-surface flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateQty(item.kind, item.refId, -999)}
                      className="ml-1 text-ink hover:text-ink cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-line">
            <div>
              <label className={LABEL_CLASS}>Remise XOF {!canDiscount ? '(restreint)' : ''}</label>
              <input
                type="number"
                min={0}
                step={500}
                disabled={!canDiscount}
                value={discountXof}
                onChange={(e) => setDiscountXof(Number(e.target.value) || 0)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Paiement principal</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                className={INPUT_CLASS}
              >
                <option value="cash">Espèces</option>
                <option value="wave">Wave</option>
                <option value="orange_money">Orange Money</option>
                <option value="mtn_momo">MTN MoMo</option>
                <option value="card">Carte bancaire</option>
              </select>
            </div>
          </div>

          {payMethod !== 'cash' && (
            <div>
              <label className={LABEL_CLASS}>Référence transaction {payMethod}</label>
              <input
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="Ex. WV-884210"
                className={INPUT_CLASS}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>Complément (combiné)</label>
              <select
                value={secondaryMethod}
                onChange={(e) => setSecondaryMethod(e.target.value as typeof secondaryMethod)}
                className={INPUT_CLASS}
              >
                <option value="">Aucun</option>
                <option value="cash">Espèces</option>
                <option value="wave">Wave</option>
                <option value="orange_money">Orange Money</option>
                <option value="mtn_momo">MTN MoMo</option>
              </select>
            </div>
            {secondaryMethod && (
              <div>
                <label className={LABEL_CLASS}>Montant complément</label>
                <input
                  type="number"
                  min={0}
                  max={total}
                  step={500}
                  value={secondaryAmount}
                  onChange={(e) => setSecondaryAmount(Number(e.target.value) || 0)}
                  className={INPUT_CLASS}
                />
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-surface space-y-1.5 text-sm">
            <div className="flex justify-between text-ink">
              <span>Sous-total</span>
              <span className="font-mono tabular-nums">{formatXof(subtotal)}</span>
            </div>
            {safeDiscount > 0 && (
              <div className="flex justify-between text-ink">
                <span>Remise autorisée</span>
                <span className="font-mono tabular-nums">-{formatXof(safeDiscount)}</span>
              </div>
            )}
            <div className="pt-1.5 border-t border-line flex justify-between text-base font-extrabold text-ink">
              <span>Net à encaisser</span>
              <span className="font-mono tabular-nums">{formatXof(total)}</span>
            </div>
          </div>

          <MotionButton
            variant="accent"
            size="lg"
            className="w-full"
            disabled={ticketItems.length === 0 || !canValidate || saleBusy}
            onClick={handleValidateSale}
          >
            <CreditCard className="w-4 h-4" />
            Encaisser &amp; générer reçu
          </MotionButton>
        </ElevatedCard>
      </div>

      {/* Printable Receipt Modal */}
      <ModalDialog
        open={Boolean(receiptTicket)}
        onClose={() => setReceiptTicket(null)}
        title="Reçu de caisse certifié"
        subtitle={receiptTicket ? `Référence ${receiptTicket.reference}` : undefined}
        maxWidth="max-w-md"
      >
        {receiptTicket && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl border-[1.5px] border-dashed border-line bg-surface text-sm space-y-3">
              <div className="text-center border-b border-line pb-3">
                <p className="text-base font-extrabold">{establishment.name}</p>
                <p className="text-xs text-ink">{establishment.address}</p>
                <p className="text-xs text-ink">{establishment.phone}</p>
              </div>
              <div className="text-xs space-y-1 text-ink">
                <div className="flex justify-between">
                  <span>Ticket</span>
                  <span className="font-mono font-semibold text-ink">{receiptTicket.reference}</span>
                </div>
                <div className="flex justify-between">
                  <span>Date</span>
                  <span>{formatDateTimeFr(receiptTicket.paidAt ?? receiptTicket.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Client</span>
                  <span>{receiptTicket.customerName}</span>
                </div>
                {receiptTicket.stylistName && (
                  <div className="flex justify-between">
                    <span>Coiffeur</span>
                    <span>{receiptTicket.stylistName}</span>
                  </div>
                )}
              </div>
              <div className="border-t border-b border-line py-2.5 space-y-1.5">
                {receiptTicket.items.map((it) => (
                  <div key={it.id} className="flex justify-between text-xs">
                    <span>
                      {it.qty} × {it.name}
                    </span>
                    <span className="font-mono tabular-nums">{formatXof(it.unitPriceXof * it.qty)}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                {receiptTicket.discountXof > 0 && (
                  <div className="flex justify-between text-xs text-ink">
                    <span>Remise</span>
                    <span className="font-mono tabular-nums">-{formatXof(receiptTicket.discountXof)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-base">
                  <span>Total payé</span>
                  <span className="font-mono tabular-nums">{formatXof(receiptTicket.totalXof)}</span>
                </div>
                <div className="text-[11px] text-ink pt-1">
                  Règlement :{' '}
                  {receiptTicket.payments.map((p) => `${p.method} (${formatXof(p.amountXof)})`).join(' + ')}
                </div>
                {receiptCustomer && receiptTier && (
                  <div className="text-[11px] text-ink border-t border-line pt-2 space-y-0.5">
                    <div className="flex justify-between">
                      <span>Fidélité</span>
                      <span className="font-semibold">
                        Niveau {receiptTier} · solde {receiptCustomer.loyaltyPoints} pts
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Points gagnés sur cette visite</span>
                      <span className="font-mono tabular-nums">+{receiptPointsEarned} pts</span>
                    </div>
                    <p className="text-muted">Merci de votre visite — présentez ce reçu lors de votre prochain rendez-vous.</p>
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <MotionButton variant="secondary" onClick={() => window.print()}>
                <Printer className="w-4 h-4" />
                Imprimer / PDF
              </MotionButton>
              <MotionButton onClick={() => setReceiptTicket(null)}>
                <CheckCircle2 className="w-4 h-4" />
                Terminer
              </MotionButton>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
