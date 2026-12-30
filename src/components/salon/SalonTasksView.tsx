import React, { useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  Flame,
  ListChecks,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Trophy,
  Zap,
} from 'lucide-react';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import type {
  Establishment,
  HairyCutDatabase,
  RecurringTaskTemplate,
  TaskRecurrence,
} from '../../types/domain';
import { formatDateTimeFr, formatTimeFr, todayIsoDate } from '../../utils/format';
import {
  POWERUP_LEVELS,
  TASK_TEMPLATES,
  VISIBILITY_BOOST_COST_POWERUPS,
  VISIBILITY_BOOST_DURATION_HOURS,
  activateTaskTemplate,
  completeRecurringTask,
  computeCompletionStreak,
  createCustomRecurringTask,
  deleteRecurringTask,
  getActiveBoost,
  getOperatorPowerUpStats,
  listTaskOccurrences,
  purchaseVisibilityBoost,
  setRecurringTaskActive,
  taskRecurrenceLabel,
} from '../../services/hairycutStore';
import type { TaskOccurrenceView } from '../../services/hairycutStore';

export interface SalonTasksViewProps {
  db: HairyCutDatabase;
  establishment: Establishment;
  operatorId: string;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
}

const RECURRENCE_OPTIONS: { value: TaskRecurrence; label: string }[] = [
  { value: 'daily', label: 'Quotidienne' },
  { value: 'weekly', label: 'Hebdomadaire' },
  { value: 'monthly', label: 'Mensuelle' },
];

const WEEKDAY_OPTIONS: { value: string; label: string }[] = [
  { value: '1', label: 'Lundi' },
  { value: '2', label: 'Mardi' },
  { value: '3', label: 'Mercredi' },
  { value: '4', label: 'Jeudi' },
  { value: '5', label: 'Vendredi' },
  { value: '6', label: 'Samedi' },
  { value: '0', label: 'Dimanche' },
];

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Une erreur est survenue.';
}

function formatBoostRemaining(expiresAtIso: string): string {
  const remainingMinutes = Math.max(
    0,
    Math.round((new Date(expiresAtIso).getTime() - Date.now()) / 60000)
  );
  if (remainingMinutes < 60) return `${remainingMinutes} min`;
  const hours = Math.floor(remainingMinutes / 60);
  const minutes = remainingMinutes % 60;
  return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
}

function initials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

export function SalonTasksView({ db, establishment, operatorId, onUpdateDb, onNotify }: SalonTasksViewProps) {
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formRecurrence, setFormRecurrence] = useState<TaskRecurrence>('daily');
  const [formWeekday, setFormWeekday] = useState('1');
  const [formDayOfMonth, setFormDayOfMonth] = useState('1');
  const [formAssigneeId, setFormAssigneeId] = useState('');
  const [formReward, setFormReward] = useState('5');

  const today = todayIsoDate();
  const staffOfEstablishment = db.staff.filter((s) => s.establishmentId === establishment.id);
  const operator = staffOfEstablishment.find((s) => s.id === operatorId);

  if (!operator) {
    return (
      <ElevatedCard interactive={false} className="p-5">
        <p className="text-sm text-ink">
          Sélectionnez un membre de l’équipe dans la barre latérale pour utiliser les tâches récurrentes et les
          PowerUps.
        </p>
      </ElevatedCard>
    );
  }

  const staffNameById = new Map(db.staff.map((s) => [s.id, s.fullName] as const));
  const allTasks = (db.recurringTasks ?? []).filter((t) => t.establishmentId === establishment.id);
  const occurrences = listTaskOccurrences(db, establishment.id, today);
  const dueOccurrences = occurrences.filter((o) => o.status === 'due');
  const overdueOccurrences = occurrences.filter((o) => o.status === 'overdue');
  const doneOccurrences = occurrences.filter((o) => o.status === 'done');
  const todayOccurrences = occurrences.filter((o) => o.occurrenceDate === today);
  const todayDoneCount = todayOccurrences.filter((o) => o.status === 'done').length;

  const stats = getOperatorPowerUpStats(db, operator.id);
  const streak = computeCompletionStreak(db, operator.id, today);
  const currentLevelMin = POWERUP_LEVELS[stats.level - 1]?.minEarned ?? 0;
  const levelProgress =
    stats.nextLevelAt === null
      ? 100
      : Math.min(100, Math.round(((stats.totalEarned - currentLevelMin) / (stats.nextLevelAt - currentLevelMin)) * 100));

  const activeBoost = getActiveBoost(db, establishment.id);
  const canAffordBoost = stats.balance >= VISIBILITY_BOOST_COST_POWERUPS;

  const estTasks = [...allTasks].sort(
    (a, b) => Number(b.active) - Number(a.active) || a.title.localeCompare(b.title)
  );
  const activeTemplateTask = (templateId: string) =>
    allTasks.find((t) => t.templateId === templateId && t.active);

  const leaderboard = staffOfEstablishment
    .map((staff) => ({
      staff,
      stats: getOperatorPowerUpStats(db, staff.id),
      streak: computeCompletionStreak(db, staff.id, today),
    }))
    .sort((a, b) => b.stats.totalEarned - a.stats.totalEarned);

  const canComplete = (view: TaskOccurrenceView): boolean => {
    const assigneeId = view.task.assigneeStaffId;
    return (
      !assigneeId ||
      assigneeId === operator.id ||
      operator.role === 'owner' ||
      operator.role === 'manager'
    );
  };

  const earnedFor = (view: TaskOccurrenceView): number =>
    view.occurrenceDate === today
      ? view.task.powerUpsReward
      : Math.max(1, Math.ceil(view.task.powerUpsReward / 2));

  const handleComplete = (view: TaskOccurrenceView) => {
    try {
      onUpdateDb(
        completeRecurringTask(db, {
          taskId: view.task.id,
          occurrenceDate: view.occurrenceDate,
          staffId: operator.id,
          staffName: operator.fullName,
          staffRole: operator.role,
          todayIso: today,
        })
      );
      window.dispatchEvent(
        new CustomEvent('hc-powerup-burst', { detail: { amount: earnedFor(view) } })
      );
      onNotify(
        `« ${view.task.title} » validée : +${earnedFor(view)} ⚡ pour ${operator.fullName.split(' ')[0]}.`,
        'success'
      );
    } catch (err) {
      onNotify(errorMessage(err), 'error');
    }
  };

  const handleToggleTemplate = (template: RecurringTaskTemplate) => {
    try {
      const activeTask = activeTemplateTask(template.id);
      if (activeTask) {
        onUpdateDb(setRecurringTaskActive(db, activeTask.id, false, operator.fullName, operator.role));
        onNotify(`Routine « ${template.title} » mise en pause.`, 'info');
      } else {
        onUpdateDb(activateTaskTemplate(db, establishment.id, template.id, operator.fullName, operator.role));
        onNotify(`Routine « ${template.title} » activée.`, 'success');
      }
    } catch (err) {
      onNotify(errorMessage(err), 'error');
    }
  };

  const handleBuyBoost = () => {
    try {
      onUpdateDb(
        purchaseVisibilityBoost(db, {
          establishmentId: establishment.id,
          staffId: operator.id,
          staffName: operator.fullName,
          staffRole: operator.role,
        })
      );
      window.dispatchEvent(
        new CustomEvent('hc-powerup-burst', { detail: { amount: -VISIBILITY_BOOST_COST_POWERUPS } })
      );
      onNotify(
        `Salon boosté : en tête de la recherche publique pendant ${VISIBILITY_BOOST_DURATION_HOURS} h.`,
        'success'
      );
    } catch (err) {
      onNotify(errorMessage(err), 'error');
    }
  };

  const handleCreateTask = (event: React.FormEvent) => {
    event.preventDefault();
    try {
      onUpdateDb(
        createCustomRecurringTask(db, {
          establishmentId: establishment.id,
          title: formTitle,
          description: formDescription,
          recurrence: formRecurrence,
          weekday: formRecurrence === 'weekly' ? Number(formWeekday) : undefined,
          dayOfMonth: formRecurrence === 'monthly' ? Number(formDayOfMonth) : undefined,
          assigneeStaffId: formAssigneeId || undefined,
          powerUpsReward: Number(formReward),
          createdByStaffId: operator.id,
          actorName: operator.fullName,
          actorRole: operator.role,
        })
      );
      setFormTitle('');
      setFormDescription('');
      setFormReward('5');
      onNotify('Tâche récurrente créée.', 'success');
    } catch (err) {
      onNotify(errorMessage(err), 'error');
    }
  };

  const handleToggleTask = (taskId: string, active: boolean, title: string) => {
    try {
      onUpdateDb(setRecurringTaskActive(db, taskId, active, operator.fullName, operator.role));
      onNotify(active ? `« ${title} » réactivée.` : `« ${title} » mise en pause.`, 'info');
    } catch (err) {
      onNotify(errorMessage(err), 'error');
    }
  };

  const handleDeleteTask = (taskId: string, title: string) => {
    try {
      onUpdateDb(deleteRecurringTask(db, taskId, operator.fullName, operator.role));
      onNotify(`« ${title} » supprimée.`, 'info');
    } catch (err) {
      onNotify(errorMessage(err), 'error');
    }
  };

  const renderOccurrence = (view: TaskOccurrenceView) => {
    const assigneeName = view.task.assigneeStaffId
      ? (staffNameById.get(view.task.assigneeStaffId) ?? 'Membre de l’équipe')
      : null;
    const completable = canComplete(view);
    return (
      <div
        key={`${view.task.id}-${view.occurrenceDate}`}
        className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5"
      >
        {view.status === 'done' && view.completion ? (
          <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" />
        ) : (
          <Clock className={`h-5 w-5 shrink-0 ${view.status === 'overdue' ? 'text-gold' : 'text-ink/50'}`} />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink truncate">
            {view.task.title}
            {view.status === 'overdue' && (
              <span className="ml-2 rounded-full bg-gold px-2 py-0.5 align-middle text-[10px] font-bold text-night">
                En retard
              </span>
            )}
          </p>
          <p className="text-[11px] text-ink/70">
            {taskRecurrenceLabel(view.task)}
            {assigneeName ? ` · assignée à ${assigneeName}` : ' · toute l’équipe'}
            {view.status === 'done' && view.completion
              ? ` · validée par ${staffNameById.get(view.completion.completedByStaffId) ?? 'un membre'} à ${formatTimeFr(view.completion.completedAt)}${view.completion.onTime ? '' : ' (en retard)'}`
              : ''}
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-night">
          <Zap className="h-3 w-3" /> +{earnedFor(view)} ⚡
        </span>
        {view.status !== 'done' && (
          <MotionButton
            type="button"
            size="sm"
            disabled={!completable}
            onClick={() => handleComplete(view)}
            title={completable ? undefined : `Assignée à ${assigneeName}`}
          >
            Valider
          </MotionButton>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Statistiques de l'opérateur courant */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <ElevatedCard interactive={false} className="p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink/60">
            <Zap className="h-3.5 w-3.5 text-gold" /> PowerUps de {operator.fullName.split(' ')[0]}
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-ink">{stats.balance} ⚡</p>
          <p className="text-[11px] text-ink/70">{stats.totalEarned} ⚡ gagnés depuis le début</p>
        </ElevatedCard>
        <ElevatedCard interactive={false} className="p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink/60">
            <Trophy className="h-3.5 w-3.5 text-gold" /> Niveau {stats.level} — {stats.levelLabel}
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-gold transition-all" style={{ width: `${levelProgress}%` }} />
          </div>
          <p className="mt-1.5 text-[11px] text-ink/70">
            {stats.nextLevelAt === null
              ? 'Niveau maximum atteint'
              : `${stats.nextLevelAt - stats.totalEarned} ⚡ avant le niveau ${stats.level + 1}`}
          </p>
        </ElevatedCard>
        <ElevatedCard interactive={false} className="p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink/60">
            <Flame className="h-3.5 w-3.5 text-gold" /> Série en cours
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-ink">
            {streak} <span className="text-sm font-semibold">jour{streak > 1 ? 's' : ''}</span>
          </p>
          <p className="text-[11px] text-ink/70">De validations consécutives, sans jour manqué</p>
        </ElevatedCard>
        <ElevatedCard interactive={false} className="p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink/60">
            <Sparkles className="h-3.5 w-3.5 text-gold" /> Boost du salon
          </p>
          {activeBoost ? (
            <>
              <p className="mt-1.5 text-lg font-bold text-ink">Actif — encore {formatBoostRemaining(activeBoost.expiresAt)}</p>
              <p className="text-[11px] text-ink/70">Jusqu’au {formatDateTimeFr(activeBoost.expiresAt)}</p>
            </>
          ) : (
            <>
              <p className="mt-1.5 text-lg font-bold text-ink">Aucun boost actif</p>
              <p className="text-[11px] text-ink/70">Le salon n’apparaît pas en tête des résultats</p>
            </>
          )}
        </ElevatedCard>
      </div>

      {/* Achat du boost de visibilité */}
      <ElevatedCard interactive={false} className="p-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1">
            <h3 className="flex items-center gap-2 text-base font-bold text-ink">
              <Zap className="h-5 w-5 text-gold" />
              {activeBoost ? 'Prolonger le boost de visibilité' : 'Booster la visibilité du salon'}
            </h3>
            <p className="mt-1 text-sm text-ink/80">
              Pour <strong>{VISIBILITY_BOOST_COST_POWERUPS} ⚡</strong>, le salon passe{' '}
              <strong>en tête de la recherche publique</strong> pendant {VISIBILITY_BOOST_DURATION_HOURS} h, avec le
              badge « Salon boosté ». Les achats successifs prolongent la durée restante.
            </p>
            {!canAffordBoost && (
              <p className="mt-1 text-xs font-medium text-ink/70">
                Solde de {operator.fullName} : {stats.balance} ⚡ — il vous manque{' '}
                {VISIBILITY_BOOST_COST_POWERUPS - stats.balance} ⚡. Validez les tâches ci-dessous pour en gagner.
              </p>
            )}
            {activeBoost && (
              <p className="mt-1 text-xs text-ink/70">
                Dernier boost activé par {staffNameById.get(activeBoost.activatedByStaffId) ?? 'un membre'} le{' '}
                {formatDateTimeFr(activeBoost.activatedAt)}.
              </p>
            )}
          </div>
          <MotionButton type="button" disabled={!canAffordBoost} onClick={handleBuyBoost}>
            <Zap className="h-4 w-4" />
            {activeBoost
              ? `Prolonger (+${VISIBILITY_BOOST_DURATION_HOURS} h · ${VISIBILITY_BOOST_COST_POWERUPS} ⚡)`
              : `Booster le salon (${VISIBILITY_BOOST_COST_POWERUPS} ⚡)`}
          </MotionButton>
        </div>
      </ElevatedCard>

      {/* Checklist du jour */}
      <ElevatedCard interactive={false} className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink">
            <ListChecks className="h-5 w-5 text-primary" /> À accomplir
          </h3>
          <span className="text-xs font-medium text-ink/70">
            {todayDoneCount}/{todayOccurrences.length} occurrence(s) du jour validée(s)
          </span>
          <div className="ml-auto h-2 w-40 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-gold transition-all"
              style={{
                width: `${todayOccurrences.length === 0 ? 100 : Math.round((todayDoneCount / todayOccurrences.length) * 100)}%`,
              }}
            />
          </div>
        </div>

        {occurrences.length === 0 ? (
          <p className="mt-4 text-sm text-ink/80">
            Aucune tâche récurrente active pour ce salon. Activez une routine prédéfinie ci-dessous ou créez votre
            première tâche personnalisée.
          </p>
        ) : (
          <div className="mt-4 space-y-5">
            {dueOccurrences.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wide text-ink/60">Aujourd’hui</p>
                {dueOccurrences.map(renderOccurrence)}
              </div>
            )}
            {overdueOccurrences.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wide text-ink/60">En retard</p>
                {overdueOccurrences.map(renderOccurrence)}
              </div>
            )}
            {doneOccurrences.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wide text-ink/60">Validées récemment</p>
                {doneOccurrences.map(renderOccurrence)}
              </div>
            )}
          </div>
        )}
      </ElevatedCard>

      {/* Modèles prédéfinis */}
      <ElevatedCard interactive={false} className="p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink">
          <Sparkles className="h-5 w-5 text-primary" /> Routines prédéfinies
        </h3>
        <p className="mt-1 text-sm text-ink/80">
          Activez les routines types en un clic ; elles deviennent des tâches récurrentes du salon.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {TASK_TEMPLATES.map((template) => {
            const activeTask = activeTemplateTask(template.id);
            return (
              <div key={template.id} className="rounded-xl border border-line bg-surface p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-ink">{template.title}</p>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-night">
                    <Zap className="h-3 w-3" /> +{template.powerUpsReward} ⚡
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink/70">{template.description}</p>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink/70">
                    <CalendarDays className="h-3.5 w-3.5" /> {taskRecurrenceLabel(template)}
                  </span>
                  {activeTask ? (
                    <MotionButton type="button" size="sm" variant="secondary" onClick={() => handleToggleTemplate(template)}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Activée — mettre en pause
                    </MotionButton>
                  ) : (
                    <MotionButton type="button" size="sm" onClick={() => handleToggleTemplate(template)}>
                      <Plus className="h-3.5 w-3.5" /> Activer
                    </MotionButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </ElevatedCard>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Tâches du salon */}
        <ElevatedCard interactive={false} className="p-5">
          <h3 className="text-base font-bold text-ink">Tâches du salon</h3>
          {estTasks.length === 0 ? (
            <p className="mt-3 text-sm text-ink/80">Aucune tâche pour le moment.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {estTasks.map((task) => (
                <div
                  key={task.id}
                  className={`flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2 ${task.active ? '' : 'opacity-60'}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink truncate">
                      {task.title}
                      <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 align-middle text-[10px] font-medium text-ink/70">
                        {task.templateId ? 'Routine prédéfinie' : 'Personnalisée'}
                      </span>
                    </p>
                    <p className="text-[11px] text-ink/70">
                      {taskRecurrenceLabel(task)}
                      {task.assigneeStaffId
                        ? ` · ${staffNameById.get(task.assigneeStaffId) ?? 'membre assigné'}`
                        : ' · toute l’équipe'}
                      {' · '}+{task.powerUpsReward} ⚡
                    </p>
                  </div>
                  <MotionButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleToggleTask(task.id, !task.active, task.title)}
                    title={task.active ? 'Mettre en pause' : 'Réactiver'}
                  >
                    {task.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </MotionButton>
                  <MotionButton
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => handleDeleteTask(task.id, task.title)}
                    title="Supprimer la tâche"
                  >
                    <Trash2 className="h-4 w-4" />
                  </MotionButton>
                </div>
              ))}
            </div>
          )}
        </ElevatedCard>

        {/* Création d'une tâche personnalisée */}
        <ElevatedCard interactive={false} className="p-5">
          <h3 className="text-base font-bold text-ink">Nouvelle tâche récurrente</h3>
          <form onSubmit={handleCreateTask} className="mt-3 space-y-3">
            <div>
              <label htmlFor="task-title" className={LABEL_CLASS}>Titre</label>
              <input
                id="task-title"
                className={INPUT_CLASS}
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="Ex. Désinfection des bacs de lavage"
                required
              />
            </div>
            <div>
              <label htmlFor="task-description" className={LABEL_CLASS}>Description (optionnel)</label>
              <input
                id="task-description"
                className={INPUT_CLASS}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Précisions utiles pour l’équipe…"
              />
            </div>
            <div>
              <span className={LABEL_CLASS}>Fréquence</span>
              <SegmentedControl
                layoutId="task-recurrence"
                options={RECURRENCE_OPTIONS}
                value={formRecurrence}
                onChange={setFormRecurrence}
              />
            </div>
            {formRecurrence === 'weekly' && (
              <div>
                <label htmlFor="task-weekday" className={LABEL_CLASS}>Jour de la semaine</label>
                <select
                  id="task-weekday"
                  className={INPUT_CLASS}
                  value={formWeekday}
                  onChange={(e) => setFormWeekday(e.target.value)}
                >
                  {WEEKDAY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
            )}
            {formRecurrence === 'monthly' && (
              <div>
                <label htmlFor="task-day" className={LABEL_CLASS}>Jour du mois (1 à 28)</label>
                <input
                  id="task-day"
                  type="number"
                  min={1}
                  max={28}
                  className={INPUT_CLASS}
                  value={formDayOfMonth}
                  onChange={(e) => setFormDayOfMonth(e.target.value)}
                  required
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="task-assignee" className={LABEL_CLASS}>Assignée à</label>
                <select
                  id="task-assignee"
                  className={INPUT_CLASS}
                  value={formAssigneeId}
                  onChange={(e) => setFormAssigneeId(e.target.value)}
                >
                  <option value="">Toute l’équipe</option>
                  {staffOfEstablishment.map((staff) => (
                    <option key={staff.id} value={staff.id}>{staff.fullName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="task-reward" className={LABEL_CLASS}>Récompense (⚡)</label>
                <input
                  id="task-reward"
                  type="number"
                  min={1}
                  max={100}
                  className={INPUT_CLASS}
                  value={formReward}
                  onChange={(e) => setFormReward(e.target.value)}
                  required
                />
              </div>
            </div>
            <MotionButton type="submit">
              <Plus className="h-4 w-4" /> Créer la tâche
            </MotionButton>
          </form>
        </ElevatedCard>
      </div>

      {/* Classement de l'équipe */}
      <ElevatedCard interactive={false} className="p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink">
          <Trophy className="h-5 w-5 text-primary" /> Classement de l’équipe
        </h3>
        {leaderboard.length === 0 ? (
          <p className="mt-3 text-sm text-ink/80">Aucun membre dans l’équipe.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {leaderboard.map(({ staff, stats: staffStats, streak: staffStreak }, index) => (
              <div
                key={staff.id}
                className={`flex items-center gap-3 rounded-xl border bg-surface px-3.5 py-2.5 ${
                  staff.id === operator.id ? 'border-primary' : 'border-line'
                }`}
              >
                <span className="w-6 shrink-0 text-center text-sm font-bold tabular-nums text-ink/60">
                  {index + 1}
                </span>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-on-primary">
                  {initials(staff.fullName)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">
                    {staff.fullName}
                    {staff.id === operator.id && <span className="ml-2 text-[11px] font-medium text-ink/60">(vous)</span>}
                  </p>
                  <p className="text-[11px] text-ink/70">
                    Niveau {staffStats.level} — {staffStats.levelLabel}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink/80" title="Série de validations">
                  <Flame className="h-3.5 w-3.5 text-gold" /> {staffStreak} j
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-bold tabular-nums text-ink" title="Solde PowerUp">
                  <Zap className="h-4 w-4 text-gold" /> {staffStats.balance} ⚡
                </span>
              </div>
            ))}
          </div>
        )}
      </ElevatedCard>
    </div>
  );
}
