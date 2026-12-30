import React, { useMemo, useState } from 'react';
import { Download, Lock, Plus, Wallet } from 'lucide-react';
import type { Establishment, HairyCutDatabase, PaymentMethod } from '../../types/domain';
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
  onUpdateDb,
  onNotify,
  authToken,
  onServerSynced,
}: {
  db: HairyCutDatabase;
  establishment: Establishment;
  operatorName: string;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  /** Si présent, caisse et dépenses passent par les API serveur. */
  authToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
}) {
  const [financeBusy, setFinanceBusy] = useState(false);
  const [subTab, setSubTab] = useState<'closing' | 'expenses' | 'commissions'>('closing');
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
              <span className="text-xs font-semibold text-black">
                {openSession ? 'Ouverte' : 'Fermée'}
              </span>
            </div>
            {!openSession ? (
              <div className="space-y-4">
                <p className="text-sm text-black dark:text-white">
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
                <div className="space-y-2 p-4 rounded-xl bg-white dark:bg-black text-sm">
                  <div className="flex justify-between">
                    <span className="text-black dark:text-white">Fond d’ouverture</span>
                    <span className="font-mono tabular-nums">{formatXof(todayStats.opening)}</span>
                  </div>
                  <div className="flex justify-between text-black">
                    <span>Entrées espèces</span>
                    <span className="font-mono tabular-nums">+{formatXof(todayStats.cashIn)}</span>
                  </div>
                  <div className="flex justify-between text-black">
                    <span>Dépenses espèces</span>
                    <span className="font-mono tabular-nums">-{formatXof(todayStats.cashExpenses)}</span>
                  </div>
                  <div className="flex justify-between text-black">
                    <span>Remboursements espèces</span>
                    <span className="font-mono tabular-nums">-{formatXof(todayStats.cashRefunds)}</span>
                  </div>
                  <div className="pt-2 border-t border-black dark:border-white flex justify-between font-bold text-base">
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
                  <p className="mt-1 text-xs font-mono tabular-nums text-black dark:text-white">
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
                  className="p-4 rounded-xl bg-white dark:bg-black border border-black dark:border-white text-sm"
                >
                  <div className="flex justify-between text-xs text-black dark:text-white">
                    <span>{formatDateTimeFr(c.closedAt)}</span>
                    <span>{c.operatorName}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                    <div>
                      <p className="text-black">Théorique</p>
                      <p className="font-bold">{formatXof(c.theoreticalBalanceXof)}</p>
                    </div>
                    <div>
                      <p className="text-black">Réel</p>
                      <p className="font-bold">{formatXof(c.actualBalanceXof)}</p>
                    </div>
                    <div>
                      <p className="text-black">Écart</p>
                      <p className={`font-bold ${c.varianceXof === 0 ? 'text-black' : 'text-black'}`}>
                        {formatXof(c.varianceXof)}
                      </p>
                    </div>
                  </div>
                  {c.notes && <p className="mt-2 text-xs text-black dark:text-white">{c.notes}</p>}
                </div>
              ))}
            </div>
          </ElevatedCard>
        </div>
      )}

      {subTab === 'expenses' && (
        <ElevatedCard interactive={false} className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white dark:bg-black text-left text-xs text-black dark:text-white border-b border-black dark:border-white">
                <tr>
                  <th className="px-5 py-3 font-semibold">Date</th>
                  <th className="px-5 py-3 font-semibold">Catégorie</th>
                  <th className="px-5 py-3 font-semibold">Libellé</th>
                  <th className="px-5 py-3 font-semibold">Moyen</th>
                  <th className="px-5 py-3 font-semibold text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black dark:divide-white">
                {expenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-white/60 dark:hover:bg-black/60">
                    <td className="px-5 py-3 font-mono text-xs">{ex.date}</td>
                    <td className="px-5 py-3 text-xs">{ex.category}</td>
                    <td className="px-5 py-3 font-medium">{ex.label}</td>
                    <td className="px-5 py-3 text-xs text-black dark:text-white">{ex.paymentMethod}</td>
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
            <table className="w-full text-sm">
              <thead className="bg-white dark:bg-black text-left text-xs text-black dark:text-white border-b border-black dark:border-white">
                <tr>
                  <th className="px-5 py-3 font-semibold">Ticket</th>
                  <th className="px-5 py-3 font-semibold">Coiffeur</th>
                  <th className="px-5 py-3 font-semibold">Nature</th>
                  <th className="px-5 py-3 font-semibold text-right">Base</th>
                  <th className="px-5 py-3 font-semibold text-right">Taux figé</th>
                  <th className="px-5 py-3 font-semibold text-right">Commission</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black dark:divide-white">
                {commissions.map((c) => (
                  <tr key={c.id} className="hover:bg-white/60 dark:hover:bg-black/60">
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{c.ticketReference}</td>
                    <td className="px-5 py-3 font-medium">{c.stylistName}</td>
                    <td className="px-5 py-3 text-xs">{c.kind === 'service' ? 'Prestation' : 'Produit'}</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-right">{formatXof(c.baseAmountXof)}</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-right">{c.ratePercent}%</td>
                    <td className="px-5 py-3 font-mono font-bold tabular-nums text-right text-black">
                      {formatXof(c.commissionXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ElevatedCard>
      )}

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
