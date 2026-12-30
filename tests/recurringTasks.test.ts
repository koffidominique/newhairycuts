import { describe, expect, it } from 'vitest';
import { createSeedDatabase } from '../src/data/seedData';
import {
  TASK_TEMPLATES,
  VISIBILITY_BOOST_COST_POWERUPS,
  activateTaskTemplate,
  completeRecurringTask,
  computeCompletionStreak,
  countPendingTaskOccurrences,
  createCustomRecurringTask,
  getActiveBoost,
  getOperatorPowerUpStats,
  getPowerUpBalance,
  isSalonBoosted,
  isTaskDueOn,
  listTaskOccurrences,
  purchaseVisibilityBoost,
  setRecurringTaskActive,
} from '../src/services/hairycutStore';
import type { HairyCutDatabase } from '../src/types/domain';

const EST = 'est_test';
const ALICE = 'stf_test_alice';
const BOB = 'stf_test_bob';

// Repères 2026 : 26/12 = samedi, 27/12 = dimanche, 30/12 = mercredi, 10/12 présent.
const WEDNESDAY = '2026-12-30';

function dbWithTasks(): HairyCutDatabase {
  let db = createSeedDatabase();
  db = createCustomRecurringTask(db, {
    establishmentId: EST,
    title: 'Nettoyage quotidien',
    recurrence: 'daily',
    powerUpsReward: 4,
    actorName: 'Alice Test',
    actorRole: 'owner',
  });
  db = createCustomRecurringTask(db, {
    establishmentId: EST,
    title: 'Inventaire du samedi',
    recurrence: 'weekly',
    weekday: 6,
    powerUpsReward: 12,
    actorName: 'Alice Test',
    actorRole: 'owner',
  });
  db = createCustomRecurringTask(db, {
    establishmentId: EST,
    title: 'Revue mensuelle',
    recurrence: 'monthly',
    dayOfMonth: 10,
    powerUpsReward: 25,
    actorName: 'Alice Test',
    actorRole: 'owner',
  });
  return db;
}

function taskByTitle(db: HairyCutDatabase, title: string) {
  const task = (db.recurringTasks ?? []).find((t) => t.establishmentId === EST && t.title === title);
  if (!task) throw new Error(`Tâche de test introuvable : ${title}`);
  return task;
}

function complete(
  db: HairyCutDatabase,
  title: string,
  occurrenceDate: string,
  todayIso: string,
  staffId = ALICE
): HairyCutDatabase {
  const task = taskByTitle(db, title);
  return completeRecurringTask(db, {
    taskId: task.id,
    occurrenceDate,
    staffId,
    staffName: staffId === ALICE ? 'Alice Test' : 'Bob Test',
    staffRole: 'owner',
    todayIso,
    nowIso: `${todayIso}T09:00:00.000Z`,
  });
}

describe('Modèles de tâches prédéfinis', () => {
  it('expose des routines valides et uniques', () => {
    expect(TASK_TEMPLATES.length).toBeGreaterThanOrEqual(6);
    expect(new Set(TASK_TEMPLATES.map((t) => t.id)).size).toBe(TASK_TEMPLATES.length);
    for (const template of TASK_TEMPLATES) {
      expect(template.title.trim().length).toBeGreaterThan(0);
      expect(template.powerUpsReward).toBeGreaterThan(0);
      if (template.recurrence === 'weekly') expect(template.weekday).toBeGreaterThanOrEqual(0);
      if (template.recurrence === 'monthly') expect(template.dayOfMonth).toBeGreaterThanOrEqual(1);
    }
  });

  it('active un modèle une seule fois par établissement', () => {
    let db = createSeedDatabase();
    db = activateTaskTemplate(db, EST, 'tpl_nettoyage', 'Alice Test', 'owner');
    db = activateTaskTemplate(db, EST, 'tpl_nettoyage', 'Alice Test', 'owner');
    const active = (db.recurringTasks ?? []).filter(
      (t) => t.establishmentId === EST && t.templateId === 'tpl_nettoyage' && t.active
    );
    expect(active).toHaveLength(1);
    expect(active[0].title).toBe('Nettoyage & désinfection');
  });
});

describe('Échéances des tâches récurrentes', () => {
  it('détermine les jours dus selon la récurrence', () => {
    expect(isTaskDueOn({ recurrence: 'daily' }, '2026-12-30')).toBe(true);
    expect(isTaskDueOn({ recurrence: 'weekly', weekday: 6 }, '2026-12-26')).toBe(true); // samedi
    expect(isTaskDueOn({ recurrence: 'weekly', weekday: 6 }, '2026-12-27')).toBe(false); // dimanche
    expect(isTaskDueOn({ recurrence: 'monthly', dayOfMonth: 10 }, '2026-12-10')).toBe(true);
    expect(isTaskDueOn({ recurrence: 'monthly', dayOfMonth: 10 }, '2026-12-11')).toBe(false);
  });

  it('liste les occurrences validables (aujourd’hui, en retard, terminées)', () => {
    const db = dbWithTasks();
    const views = listTaskOccurrences(db, EST, WEDNESDAY);
    const key = (title: string, date: string) =>
      views.find((v) => v.task.title === title && v.occurrenceDate === date);

    // Quotidienne : hier (en retard) + aujourd’hui (à faire)
    expect(key('Nettoyage quotidien', '2026-12-29')?.status).toBe('overdue');
    expect(key('Nettoyage quotidien', WEDNESDAY)?.status).toBe('due');
    // Hebdomadaire du samedi : dernière échéance le 26/12, en retard
    expect(key('Inventaire du samedi', '2026-12-26')?.status).toBe('overdue');
    // Mensuelle du 10 : dernière échéance le 10/12, en retard
    expect(key('Revue mensuelle', '2026-12-10')?.status).toBe('overdue');
    expect(countPendingTaskOccurrences(db, EST, WEDNESDAY)).toBe(4);
  });

  it('une tâche en pause ne produit plus d’occurrences', () => {
    let db = dbWithTasks();
    db = setRecurringTaskActive(db, taskByTitle(db, 'Nettoyage quotidien').id, false, 'Alice Test', 'owner');
    const views = listTaskOccurrences(db, EST, WEDNESDAY);
    expect(views.some((v) => v.task.title === 'Nettoyage quotidien')).toBe(false);
    expect(() => complete(db, 'Nettoyage quotidien', WEDNESDAY, WEDNESDAY)).toThrow(/mise en pause/);
  });
});

describe('Validation et récompenses PowerUp', () => {
  it('récompense intégralement une validation à temps et alimente le solde', () => {
    let db = dbWithTasks();
    db = complete(db, 'Nettoyage quotidien', WEDNESDAY, WEDNESDAY);
    expect(getPowerUpBalance(db, ALICE)).toBe(4);
    expect(getPowerUpBalance(db, BOB)).toBe(0);
    const completion = (db.taskCompletions ?? [])[0];
    expect(completion.onTime).toBe(true);
    expect(completion.powerUpsEarned).toBe(4);
    expect(completion.completedByStaffId).toBe(ALICE);
    // L’occurrence du jour passe en « terminée »
    const view = listTaskOccurrences(db, EST, WEDNESDAY).find(
      (v) => v.task.title === 'Nettoyage quotidien' && v.occurrenceDate === WEDNESDAY
    );
    expect(view?.status).toBe('done');
    expect(countPendingTaskOccurrences(db, EST, WEDNESDAY)).toBe(3);
  });

  it('refuse une double validation de la même occurrence', () => {
    let db = dbWithTasks();
    db = complete(db, 'Nettoyage quotidien', WEDNESDAY, WEDNESDAY);
    expect(() => complete(db, 'Nettoyage quotidien', WEDNESDAY, WEDNESDAY)).toThrow(/déjà été validée/);
    expect(getPowerUpBalance(db, ALICE)).toBe(4);
  });

  it('réduit de moitié (arrondi supérieur) une validation en retard', () => {
    let db = dbWithTasks();
    // Quotidienne d’hier validée aujourd’hui : ceil(4/2) = 2
    db = complete(db, 'Nettoyage quotidien', '2026-12-29', WEDNESDAY);
    expect(getPowerUpBalance(db, ALICE)).toBe(2);
    expect((db.taskCompletions ?? [])[0].onTime).toBe(false);
    // Hebdomadaire du samedi validée le dimanche : ceil(12/2) = 6
    db = complete(db, 'Inventaire du samedi', '2026-12-26', '2026-12-27');
    expect(getPowerUpBalance(db, ALICE)).toBe(8);
  });

  it('refuse une occurrence expirée (quotidienne d’il y a deux jours)', () => {
    const db = dbWithTasks();
    expect(() => complete(db, 'Nettoyage quotidien', '2026-12-28', WEDNESDAY)).toThrow(/ne peut plus/);
  });

  it('calcule les séries de jours consécutifs', () => {
    let db = dbWithTasks();
    db = complete(db, 'Nettoyage quotidien', '2026-12-27', '2026-12-27');
    db = complete(db, 'Nettoyage quotidien', '2026-12-28', '2026-12-28');
    db = complete(db, 'Nettoyage quotidien', '2026-12-29', '2026-12-29');
    // Série se terminant hier : 3 jours
    expect(computeCompletionStreak(db, ALICE, WEDNESDAY)).toBe(3);
    db = complete(db, 'Nettoyage quotidien', WEDNESDAY, WEDNESDAY);
    expect(computeCompletionStreak(db, ALICE, WEDNESDAY)).toBe(4);
    expect(computeCompletionStreak(db, BOB, WEDNESDAY)).toBe(0);
  });

  it('valide la saisie des tâches personnalisées', () => {
    const db = createSeedDatabase();
    expect(() =>
      createCustomRecurringTask(db, {
        establishmentId: EST,
        title: 'ab',
        recurrence: 'daily',
        powerUpsReward: 5,
        actorName: 'Alice Test',
        actorRole: 'owner',
      })
    ).toThrow(/au moins 3 caractères/);
  });
});

describe('Niveaux et boost de visibilité', () => {
  function dbWithRichOperator(): HairyCutDatabase {
    let db = createSeedDatabase();
    db = createCustomRecurringTask(db, {
      establishmentId: EST,
      title: 'Grande routine',
      recurrence: 'daily',
      powerUpsReward: 100,
      actorName: 'Alice Test',
      actorRole: 'owner',
    });
    return complete(db, 'Grande routine', WEDNESDAY, WEDNESDAY);
  }

  it('attribue le niveau selon les gains cumulés', () => {
    const db = dbWithRichOperator();
    const stats = getOperatorPowerUpStats(db, ALICE);
    expect(stats.totalEarned).toBe(100);
    expect(stats.level).toBe(2);
    expect(stats.levelLabel).toBe('Confirmé');
    expect(stats.nextLevelAt).toBe(150);
  });

  it('achète un boost de 24 h, le prolonge par empilement et débite le solde', () => {
    let db = dbWithRichOperator();
    const nowIso = '2026-12-30T10:00:00.000Z';
    db = purchaseVisibilityBoost(db, {
      establishmentId: EST,
      staffId: ALICE,
      staffName: 'Alice Test',
      staffRole: 'owner',
      nowIso,
    });
    expect(getPowerUpBalance(db, ALICE)).toBe(100 - VISIBILITY_BOOST_COST_POWERUPS);
    const boost = getActiveBoost(db, EST, new Date('2026-12-30T12:00:00Z'));
    expect(boost?.expiresAt).toBe('2026-12-31T10:00:00.000Z');
    expect(isSalonBoosted(db, EST, new Date('2026-12-31T11:00:00Z'))).toBe(false);

    // Deuxième achat immédiat : la durée s’empile à partir de l’expiration courante
    db = purchaseVisibilityBoost(db, {
      establishmentId: EST,
      staffId: ALICE,
      staffName: 'Alice Test',
      staffRole: 'owner',
      nowIso,
    });
    expect(isSalonBoosted(db, EST, new Date('2027-01-01T09:00:00Z'))).toBe(true);
    expect(isSalonBoosted(db, EST, new Date('2027-01-01T11:00:00Z'))).toBe(false);
    expect(getPowerUpBalance(db, ALICE)).toBe(100 - 2 * VISIBILITY_BOOST_COST_POWERUPS);
  });

  it('refuse un achat avec un solde insuffisant', () => {
    const db = dbWithRichOperator();
    expect(() =>
      purchaseVisibilityBoost(db, {
        establishmentId: EST,
        staffId: BOB,
        staffName: 'Bob Test',
        staffRole: 'stylist',
        nowIso: '2026-12-30T10:00:00.000Z',
      })
    ).toThrow(/Solde insuffisant/);
  });
});
