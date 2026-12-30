import React, { useMemo, useState } from 'react';
import { Download, Lock, Plus, Wallet } from 'lucide-react';
import type { Establishment, EstablishmentRole, HairyCutDatabase, PaymentMethod } from '../../types/domain';
import { getOrganizationEntitlements } from '../../domain/entitlements';
import { computePayrollSummary, listCommissionPeriods } from '../../domain/payroll';
import { FeatureGate } from '../entitlements/Gates';
import { exportRowsToCsv, formatDateTimeFr, formatXof, todayIsoDate } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import { closeCashSession, createExpenseRecord } from '../../services/hairycutStore';
import {
  closeCashSessionViaApi,
  createExpenseViaApi,
  openCashSessionViaApi,
} from '../../services/tenantApiClient';

export function SalonFinanceView({
  db,
  establishment,
  operatorName,
  operatorRole = 'owner',
  onUpdateDb,
  onNotify,
  authToken,
  onServerSynced,
}: {
  db: HairyCutDatabase;
  establishment: Establishment;
  operatorName: string;
  /** Rôle de l'opérateur courant (gates d'entitlements). */
  operatorRole?: EstablishmentRole;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  /** Si présent, caisse et dépenses passent par les API serveur. */
  authToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
}) {
  const [financeBusy, setFinanceBusy] = useState(false);
  const [subTab, setSubTab] = useState<'closing' | 'expenses' | 'commissions'>('closing');
  const [payrollPeriod, setPayrollPeriod] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [payrollChargesRate, setPayrollChargesRate] = useState('0');
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expCategory, setExpCategory] = useState('Consommables');
  const [expLabel, setExpLabel] = useState('');
  const [expAmount, setExpAmount] = useState(5000);
  const [expMethod, setExpMethod] = useState<Exclude<PaymentMethod, 'combined'>>('cash');

  const [openingFloatInput, setOpeningFloatInput] = useState(20000);
  const [actualCashCount, setActualCashCount] = useState(0);
  const [closingNotes, setClosingNotes] = useState('');

  const today = todayIsoDate();
  const openSession = db.cashSessionOpenByEst[establishment.id];

  const advancedStats = useMemo(() => {
    const paidTickets = db.tickets.filter(
      (t) => t.establishmentId === establishment.id && t.status === 'paid'
    );
    const ticketTotal = (t: (typeof paidTickets)[number]) =>
      t.payments.reduce((sum, p) => sum + p.amountXof, 0);
    const monthKey = (iso: string) => iso.slice(0, 7);
    const byMonth = new Map<string, { collected: number; count: number }>();
    for (const ticket of paidTickets) {
      const key = monthKey(ticket.paidAt ?? ticket.createdAt);
      const current = byMonth.get(key) ?? { collected: 0, count: 0 };
      current.collected += ticketTotal(ticket);
      current.count += 1;
      byMonth.set(key, current);
    }
    const monthly = [...byMonth.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 6)
      .map(([month, value]) => ({
        month,
        label: new Date(`${month}-15T00:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }),
        collected: value.collected,
        count: value.count,
      }));
    const byStylist = new Map<string, number>();
    for (const ticket of paidTickets) {
      const name = ticket.stylistName ?? 'Comptoir';
      byStylist.set(name, (byStylist.get(name) ?? 0) + 1);
    }
    const topStylists = [...byStylist.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    const totalCollected = paidTickets.reduce((sum, t) => sum + ticketTotal(t), 0);
    return {
      monthly,
      topStylists,
      averageBasketXof: paidTickets.length > 0 ? Math.round(totalCollected / paidTickets.length) : 0,
    };
  }, [db.tickets, establishment.id]);

  const todayStats = useMemo(() => {
    const estTickets = db.tickets.filter((t) => t.establishmentId === establishment.id);
    const cashIn = estTickets
      .filter((t) => t.status === 'paid' && t.paidAt?.slice(0, 10) === today)
      .reduce((s, t) => s + t.payments.filter((p) => p.method === 'cash').reduce((ps, p) => ps + p.amountXof, 0), 0);
    const cashRefunds = estTickets
      .filter((t) => t.status === 'refunded' && t.paidAt?.slice(0, 10) === today)
      .reduce((s, t) => s + t.payments.filter((p) => p.method === 'cash').reduce((ps, p) => ps + p.amountXof, 0), 0);
    const cashExpenses = db.expenses
      .filter((e) => e.establishmentId === establishment.id && e.paymentMethod === 'cash' && e.date === today)
      .reduce((s, e) => s + e.amountXof, 0);
    const opening = openSession?.openingFloatXof ?? 0;
    const theoretical = opening + cashIn - cashExpenses - cashRefunds;
    return { opening, cashIn, cashRefunds, cashExpenses, theoretical };
  }, [db.tickets, db.expenses, establishment.id, today, openSession]);

  const expenses = db.expenses.filter((e) => e.establishmentId === establishment.id);
  const commissions = db.commissions.filter((c) => c.establishmentId === establishment.id);

  const commissionPeriods = useMemo(() => listCommissionPeriods(db, establishment.id), [db, establishment.id]);
  const effectivePayrollPeriod = commissionPeriods.includes(payrollPeriod)
    ? payrollPeriod
    : commissionPeriods[0] ?? payrollPeriod;
  const payrollSummary = useMemo(
    () => computePayrollSummary(db, establishment.id, effectivePayrollPeriod, Number(payrollChargesRate) || 0),
    [db, establishment.id, effectivePayrollPeriod, payrollChargesRate]
  );
  const closings = db.cashClosings.filter((c) => c.establishmentId === establishment.id);

  async function handleOpenCash() {
    if (financeBusy) return;
    setFinanceBusy(true);
    try {
      if (authToken) {
        await openCashSessionViaApi(authToken, establishment.id, Math.round(openingFloatInput));
        onNotify(`Caisse ouverte avec ${formatXof(openingFloatInput)}`, 'success');
        await onServerSynced?.();
        return;
      }
      onUpdateDb({
        ...db,
        cashSessionOpenByEst: {
          ...db.cashSessionOpenByEst,
          [establishment.id]: {
            openedAt: new Date().toISOString(),
            openingFloatXof: Math.round(openingFloatInput),
            operatorName,
          },
        },
      });
      onNotify(`Caisse ouverte avec ${formatXof(openingFloatInput)}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur ouverture de caisse.', 'error');
    } finally {
      setFinanceBusy(false);
    }
  }

  async function handleCloseCash(e: React.FormEvent) {
    e.preventDefault();
    if (financeBusy) return;
    setFinanceBusy(true);
    try {
      if (authToken) {
        const { closing } = await closeCashSessionViaApi(
          authToken,
          establishment.id,
          actualCashCount,
          closingNotes
        );
        setClosingNotes('');
        onNotify(
          `Clôture enregistrée : théorique ${formatXof(closing.theoreticalBalanceXof)}, écart ${formatXof(closing.varianceXof)}.`,
          'success'
        );
        await onServerSynced?.();
        return;
      }
      const next = closeCashSession(db, {
        establishmentId: establishment.id,
        actualBalanceXof: actualCashCount,
        notes: closingNotes,
        operatorName,
      });
      onUpdateDb(next);
      setClosingNotes('');
      onNotify('Clôture de caisse enregistrée et verrouillée.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur clôture', 'error');
    } finally {
      setFinanceBusy(false);
    }
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (financeBusy) return;
    setFinanceBusy(true);
    try {
      if (authToken) {
        await createExpenseViaApi(authToken, establishment.id, {
          category: expCategory,
          label: expLabel,
          amountXof: expAmount,
          paymentMethod: expMethod,
          date: today,
        });
        setExpenseOpen(false);
        setExpLabel('');
        onNotify('Dépense enregistrée.', 'success');
        await onServerSynced?.();
        return;
      }
      const next = createExpenseRecord(db, {
        establishmentId: establishment.id,
        category: expCategory,
        label: expLabel,
        amountXof: expAmount,
        paymentMethod: expMethod,
        operatorName,
        date: today,
      });
      onUpdateDb(next);
      setExpenseOpen(false);
      setExpLabel('');
      onNotify('Dépense enregistrée.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur dépense.', 'error');
    } finally {
      setFinanceBusy(false);
    }
  }

  function handleExportCsv() {
    const rows = commissions.map((c) => [
      c.ticketReference,
      c.stylistName,
      c.kind,
      c.baseAmountXof,
      `${c.ratePercent}%`,
      c.commissionXof,
      c.createdAt,
    ]);
    exportRowsToCsv(
      `hairycut-commissions-${establishment.slug}.csv`,
      ['Ticket', 'Coiffeur', 'Type', 'Base XOF', 'Taux', 'Commission XOF', 'Date'],
      rows
    );
    onNotify('Export CSV généré.', 'success');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SegmentedControl
          layoutId="finance-subtab"
          value={subTab}
          onChange={setSubTab}
          options={[
            { value: 'closing', label: 'Clôture de caisse' },
            { value: 'expenses', label: `Dépenses (${expenses.length})` },
            { value: 'commissions', label: `Commissions (${commissions.length})` },
          ]}
        />
        <div className="flex items-center gap-2">
          <MotionButton variant="secondary" size="sm" onClick={handleExportCsv}>
            <Download className="w-3.5 h-3.5" />
            Exporter CSV
          </MotionButton>
          <MotionButton variant="accent" size="sm" onClick={() => setExpenseOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Nouvelle dépense
          </MotionButton>
        </div>
      </div>

      {subTab === 'closing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <ElevatedCard interactive={false} className="lg:col-span-6 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Session de caisse du jour</h3>
              <span className="text-xs font-semibold text-ink">
                {openSession ? 'Ouverte' : 'Fermée'}
              </span>
            </div>
            {!openSession ? (
              <div className="space-y-4">
                <p className="text-sm text-ink">
                  Ouvrez une session de caisse en déclarant le fond de caisse initial.
                </p>
                <div>
                  <label className={LABEL_CLASS}>Fond d’ouverture (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={openingFloatInput}
                    onChange={(e) => setOpeningFloatInput(Number(e.target.value) || 0)}
                    className={INPUT_CLASS}
                  />
                </div>
                <MotionButton variant="accent" onClick={handleOpenCash}>
                  <Wallet className="w-4 h-4" />
                  Ouvrir la caisse
                </MotionButton>
              </div>
            ) : (
              <form onSubmit={handleCloseCash} className="space-y-4">
                <div className="space-y-2 p-4 rounded-xl bg-surface text-sm">
                  <div className="flex justify-between">
                    <span className="text-ink">Fond d’ouverture</span>
                    <span className="font-mono tabular-nums">{formatXof(todayStats.opening)}</span>
                  </div>
                  <div className="flex justify-between text-ink">
                    <span>Entrées espèces</span>
                    <span className="font-mono tabular-nums">+{formatXof(todayStats.cashIn)}</span>
                  </div>
                  <div className="flex justify-between text-ink">
                    <span>Dépenses espèces</span>
                    <span className="font-mono tabular-nums">-{formatXof(todayStats.cashExpenses)}</span>
                  </div>
                  <div className="flex justify-between text-ink">
                    <span>Remboursements espèces</span>
                    <span className="font-mono tabular-nums">-{formatXof(todayStats.cashRefunds)}</span>
                  </div>
                  <div className="pt-2 border-t border-line flex justify-between font-bold text-base">
                    <span>Solde théorique</span>
                    <span className="font-mono tabular-nums">{formatXof(todayStats.theoretical)}</span>
                  </div>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Solde réel compté en caisse (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={actualCashCount}
                    onChange={(e) => setActualCashCount(Number(e.target.value) || 0)}
                    className={INPUT_CLASS}
                  />
                  <p className="mt-1 text-xs font-mono tabular-nums text-ink">
                    Écart calculé : {formatXof(actualCashCount - todayStats.theoretical)}
                  </p>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Observation / justification d’écart</label>
                  <input
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    placeholder="Ex. monnaie vérifiée par gérant"
                    className={INPUT_CLASS}
                  />
                </div>
                <MotionButton type="submit" variant="primary" className="w-full">
                  <Lock className="w-4 h-4" />
                  Valider &amp; verrouiller la clôture
                </MotionButton>
              </form>
            )}
          </ElevatedCard>

          <ElevatedCard interactive={false} className="lg:col-span-6 p-6 space-y-4">
            <h3 className="text-lg font-bold">Historique des clôtures</h3>
            <div className="space-y-3">
              {closings.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl bg-surface border border-line text-sm"
                >
                  <div className="flex justify-between text-xs text-ink">
                    <span>{formatDateTimeFr(c.closedAt)}</span>
                    <span>{c.operatorName}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                    <div>
                      <p className="text-ink">Théorique</p>
                      <p className="font-bold">{formatXof(c.theoreticalBalanceXof)}</p>
                    </div>
                    <div>
                      <p className="text-ink">Réel</p>
                      <p className="font-bold">{formatXof(c.actualBalanceXof)}</p>
                    </div>
                    <div>
                      <p className="text-ink">Écart</p>
                      <p className={`font-bold tabular-nums ${c.varianceXof === 0 ? 'text-success' : 'text-danger'}`}>
                        {formatXof(c.varianceXof)}
                      </p>
                    </div>
                  </div>
                  {c.notes && <p className="mt-2 text-xs text-ink">{c.notes}</p>}
                </div>
              ))}
            </div>
          </ElevatedCard>
        </div>
      )}

      {subTab === 'expenses' && (
        <ElevatedCard interactive={false} className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                <tr>
                  <th className="px-5 py-3 font-semibold">Date</th>
                  <th className="px-5 py-3 font-semibold">Catégorie</th>
                  <th className="px-5 py-3 font-semibold">Libellé</th>
                  <th className="px-5 py-3 font-semibold">Moyen</th>
                  <th className="px-5 py-3 font-semibold text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {expenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3 font-mono text-xs">{ex.date}</td>
                    <td className="px-5 py-3 text-xs">{ex.category}</td>
                    <td className="px-5 py-3 font-medium">{ex.label}</td>
                    <td className="px-5 py-3 text-xs text-ink">{ex.paymentMethod}</td>
                    <td className="px-5 py-3 font-mono font-bold tabular-nums text-right">
                      {formatXof(ex.amountXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ElevatedCard>
      )}

      {subTab === 'commissions' && (
        <ElevatedCard interactive={false} className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                <tr>
                  <th className="px-5 py-3 font-semibold">Ticket</th>
                  <th className="px-5 py-3 font-semibold">Coiffeur</th>
                  <th className="px-5 py-3 font-semibold">Nature</th>
                  <th className="px-5 py-3 font-semibold text-right">Base</th>
                  <th className="px-5 py-3 font-semibold text-right">Taux figé</th>
                  <th className="px-5 py-3 font-semibold text-right">Commission</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {commissions.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{c.ticketReference}</td>
                    <td className="px-5 py-3 font-medium">{c.stylistName}</td>
                    <td className="px-5 py-3 text-xs">{c.kind === 'service' ? 'Prestation' : 'Produit'}</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-right">{formatXof(c.baseAmountXof)}</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-right">{c.ratePercent}%</td>
                    <td className="px-5 py-3 font-mono font-bold tabular-nums text-right text-ink">
                      {formatXof(c.commissionXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ElevatedCard>
      )}

      {/* Bulletin de paie des coiffeurs (fonctionnalité commissions) */}
      <FeatureGate
        feature="commissions"
        entitlements={getOrganizationEntitlements(db, establishment.organizationId)}
        role={operatorRole}
        plans={db.plans}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">Bulletin de paie — commissions des coiffeurs</h3>
              <p className="text-xs text-ink mt-1 max-w-xl">
                Synthèse mensuelle par collaborateur : chiffre d'affaires généré, commissions dues
                (prestations + produits) et coût total provisionné avec vos charges patronales estimées.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className={LABEL_CLASS} htmlFor="payroll-period">Mois</label>
                <select
                  id="payroll-period"
                  className={INPUT_CLASS}
                  value={effectivePayrollPeriod}
                  onChange={(e) => setPayrollPeriod(e.target.value)}
                >
                  {commissionPeriods.length === 0 && <option value={payrollPeriod}>{payrollPeriod}</option>}
                  {commissionPeriods.map((period) => (
                    <option key={period} value={period}>{period}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL_CLASS} htmlFor="payroll-charges">Charges patronales estimées (%)</label>
                <input
                  id="payroll-charges"
                  type="number"
                  min={0}
                  max={100}
                  step="1"
                  className={INPUT_CLASS}
                  value={payrollChargesRate}
                  onChange={(e) => setPayrollChargesRate(e.target.value)}
                />
              </div>
              <MotionButton
                variant="secondary"
                size="sm"
                disabled={payrollSummary.rows.length === 0}
                onClick={() => {
                  exportRowsToCsv(
                    `hairycut-paie-${establishment.slug}-${effectivePayrollPeriod}.csv`,
                    ['Coiffeur', 'Prestations (nb)', 'CA prestations XOF', 'Comm. prestations XOF', 'Produits (nb)', 'CA produits XOF', 'Comm. produits XOF', 'Brut dû XOF', 'Charges estimées XOF', 'Coût total XOF'],
                    [
                      ...payrollSummary.rows.map((r) => [
                        r.fullName,
                        r.serviceTransactions,
                        r.serviceBaseXof,
                        r.serviceCommissionXof,
                        r.productTransactions,
                        r.productBaseXof,
                        r.productCommissionXof,
                        r.grossCommissionXof,
                        r.estimatedChargesXof,
                        r.totalCostXof,
                      ]),
                      [
                        'TOTAL',
                        payrollSummary.totals.serviceTransactions,
                        payrollSummary.totals.serviceBaseXof,
                        payrollSummary.totals.serviceCommissionXof,
                        payrollSummary.totals.productTransactions,
                        payrollSummary.totals.productBaseXof,
                        payrollSummary.totals.productCommissionXof,
                        payrollSummary.totals.grossCommissionXof,
                        payrollSummary.totals.estimatedChargesXof,
                        payrollSummary.totals.totalCostXof,
                      ],
                    ]
                  );
                  onNotify('Bulletin de paie exporté en CSV.', 'success');
                }}
              >
                <Download className="w-3.5 h-3.5" /> Bulletin CSV
              </MotionButton>
            </div>
          </div>
          {payrollSummary.rows.length === 0 ? (
            <ElevatedCard interactive={false} className="p-4">
              <p className="text-xs text-ink">Aucune commission sur cette période.</p>
            </ElevatedCard>
          ) : (
            <ElevatedCard interactive={false} className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Coiffeur</th>
                      <th className="px-5 py-3 font-semibold text-right">Prestations · CA → comm.</th>
                      <th className="px-5 py-3 font-semibold text-right">Produits · CA → comm.</th>
                      <th className="px-5 py-3 font-semibold text-right">Brut dû</th>
                      <th className="px-5 py-3 font-semibold text-right">Charges estimées</th>
                      <th className="px-5 py-3 font-semibold text-right">Coût total salon</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {payrollSummary.rows.map((row) => (
                      <tr key={row.stylistId} className="hover:bg-surface-2">
                        <td className="px-5 py-3 font-medium">{row.fullName}</td>
                        <td className="px-5 py-3 font-mono tabular-nums text-right text-xs">
                          {row.serviceTransactions} · {formatXof(row.serviceBaseXof)} → {formatXof(row.serviceCommissionXof)}
                        </td>
                        <td className="px-5 py-3 font-mono tabular-nums text-right text-xs">
                          {row.productTransactions} · {formatXof(row.productBaseXof)} → {formatXof(row.productCommissionXof)}
                        </td>
                        <td className="px-5 py-3 font-mono tabular-nums text-right font-bold">{formatXof(row.grossCommissionXof)}</td>
                        <td className="px-5 py-3 font-mono tabular-nums text-right">{formatXof(row.estimatedChargesXof)}</td>
                        <td className="px-5 py-3 font-mono tabular-nums text-right font-bold">{formatXof(row.totalCostXof)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line font-bold">
                      <td className="px-5 py-3">Total établissement</td>
                      <td className="px-5 py-3 font-mono tabular-nums text-right text-xs">
                        {payrollSummary.totals.serviceTransactions} · {formatXof(payrollSummary.totals.serviceBaseXof)} → {formatXof(payrollSummary.totals.serviceCommissionXof)}
                      </td>
                      <td className="px-5 py-3 font-mono tabular-nums text-right text-xs">
                        {payrollSummary.totals.productTransactions} · {formatXof(payrollSummary.totals.productBaseXof)} → {formatXof(payrollSummary.totals.productCommissionXof)}
                      </td>
                      <td className="px-5 py-3 font-mono tabular-nums text-right">{formatXof(payrollSummary.totals.grossCommissionXof)}</td>
                      <td className="px-5 py-3 font-mono tabular-nums text-right">{formatXof(payrollSummary.totals.estimatedChargesXof)}</td>
                      <td className="px-5 py-3 font-mono tabular-nums text-right">{formatXof(payrollSummary.totals.totalCostXof)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="px-5 py-3 text-[11px] text-muted border-t border-line">
                Commissions aux taux figés à la vente. Les charges sont estimées au taux saisi (simulation) :
                le coût total = brut dû + charges provisionnées par le salon.
              </p>
            </ElevatedCard>
          )}
        </div>
      </FeatureGate>

      {/* Rapports avancés (plan Pro+) — synthèse multi-mois calculée localement */}
      <FeatureGate
        feature="reports.advanced"
        entitlements={getOrganizationEntitlements(db, establishment.organizationId)}
        role={operatorRole}
        plans={db.plans}
      >
        <div className="space-y-4">
          <h3 className="text-sm font-bold">Rapports de rentabilité avancés</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ElevatedCard interactive={false} className="p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-muted mb-2">Encaissements par mois (6 derniers mois)</p>
              <div className="space-y-1.5">
                {advancedStats.monthly.map((row) => (
                  <div key={row.month} className="flex items-center justify-between text-sm">
                    <span className="text-ink">{row.label}</span>
                    <span className="font-mono tabular-nums">
                      {formatXof(row.collected)} <span className="text-ink">· {row.count} ticket(s)</span>
                    </span>
                  </div>
                ))}
                {advancedStats.monthly.length === 0 && <p className="text-xs text-ink">Aucun encaissement sur la période.</p>}
              </div>
            </ElevatedCard>
            <ElevatedCard interactive={false} className="p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-muted mb-2">Collaborateurs les plus actifs (tickets soldés)</p>
              <div className="space-y-1.5">
                {advancedStats.topStylists.map((row) => (
                  <div key={row.name} className="flex items-center justify-between text-sm">
                    <span>{row.name}</span>
                    <span className="font-mono tabular-nums text-ink">{row.count} ticket(s)</span>
                  </div>
                ))}
                {advancedStats.topStylists.length === 0 && <p className="text-xs text-ink">Aucune donnée.</p>}
                <div className="flex items-center justify-between text-sm pt-2 border-t border-line">
                  <span className="text-ink">Panier moyen encaissé</span>
                  <span className="font-mono tabular-nums font-semibold">{formatXof(advancedStats.averageBasketXof)}</span>
                </div>
              </div>
            </ElevatedCard>
          </div>
        </div>
      </FeatureGate>

      <ModalDialog open={expenseOpen} onClose={() => setExpenseOpen(false)} title="Enregistrer une dépense">
        <form onSubmit={handleAddExpense} className="space-y-4">
          <div>
            <label className={LABEL_CLASS}>Catégorie</label>
            <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className={INPUT_CLASS}>
              <option>Consommables</option>
              <option>Électricité &amp; Eau</option>
              <option>Entretien</option>
              <option>Loyer &amp; Charges</option>
              <option>Fournitures</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS}>Libellé</label>
            <input value={expLabel} onChange={(e) => setExpLabel(e.target.value)} required className={INPUT_CLASS} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Montant (FCFA)</label>
              <input type="number" min={100} step={100} value={expAmount} onChange={(e) => setExpAmount(Number(e.target.value) || 0)} required className={INPUT_CLASS} />
            </div>
            <div>
              <label className={LABEL_CLASS}>Moyen de règlement</label>
              <select value={expMethod} onChange={(e) => setExpMethod(e.target.value as typeof expMethod)} className={INPUT_CLASS}>
                <option value="cash">Espèces</option>
                <option value="wave">Wave</option>
                <option value="orange_money">Orange Money</option>
                <option value="mtn_momo">MTN MoMo</option>
              </select>
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setExpenseOpen(false)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">Enregistrer</MotionButton>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
