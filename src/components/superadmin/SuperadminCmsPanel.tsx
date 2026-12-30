import React, { useState } from 'react';
import { CheckCircle2, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import type {
  CmsArticle,
  CmsFeatureCard,
  CmsRevenuePillar,
  CmsTestimonial,
  HairyCutDatabase,
  SiteCmsContent,
} from '../../types/domain';
import { createDefaultCms, EDITORIAL_THEMES } from '../../data/seedData';
import {
  getEffectiveCms,
  sanitizeProductImageUrl,
  updateCmsContent,
  updatePlatformAnnouncement,
} from '../../services/hairycutStore';
import { formatDateTimeFr, generateId, todayIsoDate } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
  SafeImage,
  SegmentedControl,
} from '../ui/MotionPrimitives';

interface SuperadminCmsPanelProps {
  db: HairyCutDatabase;
  adminName: string;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  /** Token Bearer Superadmin : quand présent, la publication passe par l’API serveur (`PUT /api/admin/cms`, révisions tracées). */
  authToken?: string | null;
  /** Recharge l’état serveur après une mutation API réussie. */
  onServerSynced?: () => void | Promise<void>;
}

type CmsSubTab = 'hero' | 'vision' | 'testimonials' | 'news' | 'business' | 'announcement';

export function SuperadminCmsPanel({
  db,
  adminName,
  onUpdateDb,
  onNotify,
  authToken,
  onServerSynced,
}: SuperadminCmsPanelProps) {
  const [draft, setDraft] = useState<SiteCmsContent>(() => getEffectiveCms(db));
  const [subTab, setSubTab] = useState<CmsSubTab>('hero');
  const [cmsBusy, setCmsBusy] = useState(false);
  // Annonce plateforme (diffusée aux espaces salon) : brouillon local indépendant.
  const [annTitle, setAnnTitle] = useState(db.platformSettings.announcement?.title ?? '');
  const [annMessage, setAnnMessage] = useState(db.platformSettings.announcement?.message ?? '');
  const [annLevel, setAnnLevel] = useState<'info' | 'warning'>(
    db.platformSettings.announcement?.level ?? 'info'
  );
  const [annActive, setAnnActive] = useState(db.platformSettings.announcement?.active ?? true);
  const [annSaved, setAnnSaved] = useState(false);

  const saveAnnouncement = () => {
    onUpdateDb(updatePlatformAnnouncement(db, { title: annTitle, message: annMessage, level: annLevel, active: annActive }));
    setAnnSaved(true);
    window.setTimeout(() => setAnnSaved(false), 2500);
  };
  const clearAnnouncement = () => {
    onUpdateDb(updatePlatformAnnouncement(db, null));
    setAnnTitle('');
    setAnnMessage('');
    setAnnActive(true);
    setAnnSaved(false);
  };
  const [blogBusy, setBlogBusy] = useState<string | null>(null);

  async function handleSave() {
    if (authToken) {
      setCmsBusy(true);
      try {
        const { saveCmsContentViaApi } = await import('../../services/tenantApiClient');
        const result = await saveCmsContentViaApi(authToken, draft);
        setDraft(result.cms);
        await onServerSynced?.();
        onNotify('Contenu CMS publié sur le site public (API serveur).', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur de publication CMS', 'error');
      } finally {
        setCmsBusy(false);
      }
      return;
    }
    onUpdateDb(updateCmsContent(db, draft, adminName));
    onNotify('Contenu CMS publié sur le site public.', 'success');
  }

  async function handleReset() {
    const fresh = createDefaultCms();
    setDraft(fresh);
    if (authToken) {
      setCmsBusy(true);
      try {
        const { saveCmsContentViaApi } = await import('../../services/tenantApiClient');
        await saveCmsContentViaApi(authToken, fresh);
        await onServerSynced?.();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur de réinitialisation CMS', 'error');
      } finally {
        setCmsBusy(false);
      }
    } else {
      onUpdateDb(updateCmsContent(db, fresh, adminName));
    }
    onNotify('Contenu CMS réinitialisé aux valeurs par défaut.', 'info');
  }

  /**
   * Persiste la bascule publié/brouillon d’un article via l’API blog quand
   * un token Superadmin est disponible (sinon le draft local fait foi).
   */
  async function persistArticleStatus(article: CmsArticle, published: boolean) {
    setDraft((prev) => ({
      ...prev,
      articles: prev.articles.map((a) => (a.id === article.id ? { ...a, published } : a)),
    }));
    if (!authToken) return;
    setBlogBusy(article.id);
    try {
      const { updateBlogPostViaApi } = await import('../../services/tenantApiClient');
      await updateBlogPostViaApi(authToken, article.id, { publish: published });
      await onServerSynced?.();
      onNotify(
        published ? `Article « ${article.title} » publié.` : `Article « ${article.title} » repassé en brouillon.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur de mise à jour de l’article', 'error');
    } finally {
      setBlogBusy(null);
    }
  }

  function handleImageUpload(
    file: File | undefined,
    onLoaded: (dataUrl: string) => void
  ) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type)) {
      onNotify('Format accepté : PNG, JPG ou WEBP.', 'error');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      onNotify('Image trop volumineuse (max 1,5 Mo).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const safe = sanitizeProductImageUrl(reader.result);
        if (!safe) {
          onNotify('Image invalide.', 'error');
          return;
        }
        onLoaded(safe);
      }
    };
    reader.readAsDataURL(file);
  }

  function addFeature() {
    const next: CmsFeatureCard = {
      id: generateId('feat'),
      title: 'Nouvelle fonctionnalité',
      description: 'Décrivez l’avantage concret pour les salons ou les clients.',
      active: true,
    };
    setDraft((prev) => ({ ...prev, features: [...prev.features, next] }));
  }

  function addTestimonial() {
    const next: CmsTestimonial = {
      id: generateId('tst'),
      author: 'Nouveau client',
      role: 'Salon partenaire · Abidjan',
      quote: 'Partagez un retour d’expérience authentique.',
      rating: 5,
      visible: true,
    };
    setDraft((prev) => ({ ...prev, testimonials: [...prev.testimonials, next] }));
  }

  function addArticle() {
    const next: CmsArticle = {
      id: generateId('art'),
      title: 'Nouvel article Conseil & Actu',
      summary: 'Présentez un conseil pratique, une tendance coiffure ou une actualité capillaire.',
      body: 'Rédigez ici le contenu complet de votre article. Séparez vos paragraphes par une ligne vide pour une lecture fluide.',
      tag: EDITORIAL_THEMES[0],
      authorName: 'Équipe Éditoriale HairyCut',
      readTimeMin: 3,
      publishedAt: todayIsoDate(),
      featured: false,
      published: true,
    };
    setDraft((prev) => ({ ...prev, articles: [next, ...prev.articles] }));
  }

  function addRevenuePillar() {
    const next: CmsRevenuePillar = {
      id: generateId('rev'),
      title: 'Nouveau levier économique',
      description: 'Décrivez la valeur apportée aux salons ou aux clients.',
      badge: 'Nouveau',
      active: true,
    };
    setDraft((prev) => ({
      ...prev,
      revenuePillars: [...(prev.revenuePillars ?? []), next],
    }));
  }

  return (
    <div className="space-y-6">
      {/* Header & save bar */}
      <ElevatedCard interactive={false} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold">CMS intégré — Site public</h2>
          <p className="text-xs text-ink">
            Modifiez textes, visuels, bannière de campagne, témoignages et actualités sans intervention technique.
            Dernière mise à jour : {formatDateTimeFr(draft.updatedAt)}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MotionButton variant="secondary" size="sm" disabled={cmsBusy} onClick={() => void handleReset()}>
            <RotateCcw className="w-3.5 h-3.5" />
            Réinitialiser
          </MotionButton>
          <MotionButton variant="accent" size="sm" disabled={cmsBusy} onClick={() => void handleSave()}>
            <CheckCircle2 className="w-3.5 h-3.5" />
            {cmsBusy ? 'Publication…' : 'Enregistrer & publier'}
          </MotionButton>
        </div>
      </ElevatedCard>

      <SegmentedControl
        layoutId="cms-subtab"
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'hero', label: 'Bannière & Hero' },
          { value: 'vision', label: `Vision & Fonctions (${draft.features.length})` },
          { value: 'testimonials', label: `Témoignages (${draft.testimonials.length})` },
          { value: 'news', label: `Conseil & Actu (${draft.articles.length})` },
          { value: 'business', label: 'Modèle & Ambition' },
          { value: 'announcement', label: 'Annonces plateforme' },
        ]}
      />

      {subTab === 'hero' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <ElevatedCard interactive={false} className="lg:col-span-7 p-6 space-y-4">
            <h3 className="text-base font-bold">Campagne en haut de page</h3>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={draft.announcementEnabled}
                onChange={(e) => setDraft({ ...draft, announcementEnabled: e.target.checked })}
              />
              Afficher la bannière d’annonce / campagne sur le site public
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className={LABEL_CLASS}>Texte de la bannière</label>
                <input
                  value={draft.announcementText}
                  onChange={(e) => setDraft({ ...draft, announcementText: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Bouton</label>
                <input
                  value={draft.announcementCta}
                  onChange={(e) => setDraft({ ...draft, announcementCta: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="pt-4 border-t border-line space-y-4">
              <h3 className="text-base font-bold">Section principale (Hero)</h3>
              <div>
                <label className={LABEL_CLASS}>Sur-titre</label>
                <input
                  value={draft.heroEyebrow}
                  onChange={(e) => setDraft({ ...draft, heroEyebrow: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Titre principal</label>
                <textarea
                  rows={2}
                  value={draft.heroTitle}
                  onChange={(e) => setDraft({ ...draft, heroTitle: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Sous-titre / Présentation</label>
                <textarea
                  rows={3}
                  value={draft.heroSubtitle}
                  onChange={(e) => setDraft({ ...draft, heroSubtitle: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Bouton principal</label>
                  <input
                    value={draft.heroPrimaryCta}
                    onChange={(e) => setDraft({ ...draft, heroPrimaryCta: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Bouton secondaire</label>
                  <input
                    value={draft.heroSecondaryCta}
                    onChange={(e) => setDraft({ ...draft, heroSecondaryCta: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>
            </div>
          </ElevatedCard>

          <ElevatedCard interactive={false} className="lg:col-span-5 p-6 space-y-4">
            <h3 className="text-base font-bold">Visuel Hero</h3>
            <div className="aspect-[16/10] w-full rounded-xl overflow-hidden border border-line bg-surface">
              <SafeImage src={draft.heroImageUrl} alt="Aperçu Hero CMS" className="w-full h-full" />
            </div>
            <div>
              <label className={LABEL_CLASS}>URL d’image (https:// ou chemin local)</label>
              <input
                value={draft.heroImageUrl.startsWith('data:') ? '' : draft.heroImageUrl}
                onChange={(e) => setDraft({ ...draft, heroImageUrl: e.target.value })}
                placeholder="https://..."
                className={INPUT_CLASS}
              />
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border-[1.5px] border-line text-xs font-medium cursor-pointer hover:border-linestrong">
              <Upload className="w-3.5 h-3.5" />
              Importer un visuel (PNG/JPG/WEBP ≤ 1,5 Mo)
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) =>
                  handleImageUpload(e.target.files?.[0], (url) =>
                    setDraft((prev) => ({ ...prev, heroImageUrl: url }))
                  )
                }
              />
            </label>
          </ElevatedCard>
        </div>
      )}

      {subTab === 'vision' && (
        <div className="space-y-5">
          <ElevatedCard interactive={false} className="p-6 space-y-4">
            <div>
              <label className={LABEL_CLASS}>Titre de la section Vision</label>
              <input
                value={draft.visionTitle}
                onChange={(e) => setDraft({ ...draft, visionTitle: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Texte de présentation de la vision</label>
              <textarea
                rows={3}
                value={draft.visionBody}
                onChange={(e) => setDraft({ ...draft, visionBody: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
          </ElevatedCard>

          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold">Cartes de fonctionnalités mises en avant</h3>
            <MotionButton variant="secondary" size="sm" onClick={addFeature}>
              <Plus className="w-3.5 h-3.5" />
              Ajouter une carte
            </MotionButton>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {draft.features.map((feat) => (
              <ElevatedCard key={feat.id} interactive={false} className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={feat.active}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          features: prev.features.map((f) =>
                            f.id === feat.id ? { ...f, active: e.target.checked } : f
                          ),
                        }))
                      }
                    />
                    Visible sur l’accueil
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        features: prev.features.filter((f) => f.id !== feat.id),
                      }))
                    }
                    className="text-ink hover:text-ink cursor-pointer"
                    aria-label="Supprimer cette carte"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <input
                  value={feat.title}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      features: prev.features.map((f) =>
                        f.id === feat.id ? { ...f, title: e.target.value } : f
                      ),
                    }))
                  }
                  className={`${INPUT_CLASS} font-semibold`}
                />
                <textarea
                  rows={2}
                  value={feat.description}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      features: prev.features.map((f) =>
                        f.id === feat.id ? { ...f, description: e.target.value } : f
                      ),
                    }))
                  }
                  className={`${INPUT_CLASS} text-xs`}
                />
              </ElevatedCard>
            ))}
          </div>
        </div>
      )}

      {subTab === 'testimonials' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex-1 max-w-md">
              <label className={LABEL_CLASS}>Titre de la section Témoignages</label>
              <input
                value={draft.testimonialsTitle}
                onChange={(e) => setDraft({ ...draft, testimonialsTitle: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <MotionButton variant="secondary" size="sm" onClick={addTestimonial}>
              <Plus className="w-3.5 h-3.5" />
              Ajouter un témoignage
            </MotionButton>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {draft.testimonials.map((t) => (
              <ElevatedCard key={t.id} interactive={false} className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={t.visible}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          testimonials: prev.testimonials.map((item) =>
                            item.id === t.id ? { ...item, visible: e.target.checked } : item
                          ),
                        }))
                      }
                    />
                    Afficher
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        testimonials: prev.testimonials.filter((item) => item.id !== t.id),
                      }))
                    }
                    className="text-ink hover:text-ink cursor-pointer"
                    aria-label="Supprimer le témoignage"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={t.author}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        testimonials: prev.testimonials.map((item) =>
                          item.id === t.id ? { ...item, author: e.target.value } : item
                        ),
                      }))
                    }
                    placeholder="Auteur"
                    className={INPUT_CLASS}
                  />
                  <input
                    value={t.role}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        testimonials: prev.testimonials.map((item) =>
                          item.id === t.id ? { ...item, role: e.target.value } : item
                        ),
                      }))
                    }
                    placeholder="Rôle / Salon"
                    className={`${INPUT_CLASS} text-xs`}
                  />
                </div>
                <textarea
                  rows={2}
                  value={t.quote}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      testimonials: prev.testimonials.map((item) =>
                        item.id === t.id ? { ...item, quote: e.target.value } : item
                      ),
                    }))
                  }
                  className={`${INPUT_CLASS} text-xs`}
                />
              </ElevatedCard>
            ))}
          </div>
        </div>
      )}

      {subTab === 'news' && (
        <div className="space-y-5">
          <ElevatedCard interactive={false} className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Titre affiché sur l’accueil</label>
              <input
                value={draft.newsTitle}
                onChange={(e) => setDraft({ ...draft, newsTitle: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Titre de l’espace éditorial</label>
              <input
                value={draft.editorialTitle ?? ''}
                onChange={(e) => setDraft({ ...draft, editorialTitle: e.target.value })}
                placeholder="Conseil & Actu"
                className={INPUT_CLASS}
              />
            </div>
            <div className="md:col-span-2">
              <label className={LABEL_CLASS}>Sous-titre éditorial</label>
              <textarea
                rows={2}
                value={draft.editorialSubtitle ?? ''}
                onChange={(e) => setDraft({ ...draft, editorialSubtitle: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
          </ElevatedCard>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink">
              Rubriques recommandées : {EDITORIAL_THEMES.join(' · ')}.
            </p>
            <MotionButton variant="secondary" size="sm" onClick={addArticle}>
              <Plus className="w-3.5 h-3.5" />
              Nouvel article
            </MotionButton>
          </div>

          <div className="space-y-4">
            {draft.articles.map((art) => (
              <ElevatedCard key={art.id} interactive={false} className="p-5 flex flex-col lg:flex-row gap-4">
                <div className="w-full lg:w-44 h-32 rounded-xl overflow-hidden border border-line bg-surface shrink-0">
                  <SafeImage src={art.imageUrl} alt={art.title} className="w-full h-full" />
                </div>
                <div className="flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={art.published}
                          disabled={blogBusy === art.id}
                          onChange={(e) => void persistArticleStatus(art, e.target.checked)}
                        />
                        Publié
                      </label>
                      {blogBusy === art.id && <span className="text-[11px] text-ink">Enregistrement…</span>}
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(art.featured)}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              articles: prev.articles.map((a) =>
                                a.id === art.id ? { ...a, featured: e.target.checked } : a
                              ),
                            }))
                          }
                        />
                        À la une
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={blogBusy === art.id}
                      onClick={async () => {
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.filter((a) => a.id !== art.id),
                        }));
                        if (!authToken) return;
                        setBlogBusy(art.id);
                        try {
                          const { deleteBlogPostViaApi } = await import('../../services/tenantApiClient');
                          await deleteBlogPostViaApi(authToken, art.id);
                          await onServerSynced?.();
                          onNotify(`Article « ${art.title} » supprimé.`, 'success');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Erreur de suppression de l’article', 'error');
                        } finally {
                          setBlogBusy(null);
                        }
                      }}
                      className="text-ink hover:text-ink cursor-pointer disabled:opacity-40"
                      aria-label="Supprimer l’article"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      value={art.title}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.map((a) =>
                            a.id === art.id ? { ...a, title: e.target.value } : a
                          ),
                        }))
                      }
                      placeholder="Titre de l’article"
                      className={`${INPUT_CLASS} sm:col-span-2 font-semibold`}
                    />
                    <select
                      value={art.tag}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.map((a) =>
                            a.id === art.id ? { ...a, tag: e.target.value } : a
                          ),
                        }))
                      }
                      className={`${INPUT_CLASS} text-xs`}
                    >
                      {!EDITORIAL_THEMES.includes(art.tag as (typeof EDITORIAL_THEMES)[number]) && (
                        <option value={art.tag}>{art.tag}</option>
                      )}
                      {EDITORIAL_THEMES.map((theme) => (
                        <option key={theme} value={theme}>
                          {theme}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      value={art.authorName ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.map((a) =>
                            a.id === art.id ? { ...a, authorName: e.target.value } : a
                          ),
                        }))
                      }
                      placeholder="Auteur (ex: Équipe Éditoriale)"
                      className={`${INPUT_CLASS} text-xs`}
                    />
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={art.readTimeMin ?? 3}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.map((a) =>
                            a.id === art.id ? { ...a, readTimeMin: Number(e.target.value) || 3 } : a
                          ),
                        }))
                      }
                      placeholder="Lecture (min)"
                      className={`${INPUT_CLASS} text-xs`}
                    />
                    <input
                      type="date"
                      value={art.publishedAt}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.map((a) =>
                            a.id === art.id ? { ...a, publishedAt: e.target.value } : a
                          ),
                        }))
                      }
                      className={`${INPUT_CLASS} text-xs`}
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={art.summary}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        articles: prev.articles.map((a) =>
                          a.id === art.id ? { ...a, summary: e.target.value } : a
                        ),
                      }))
                    }
                    placeholder="Résumé court (carte & accueil)"
                    className={`${INPUT_CLASS} text-xs`}
                  />
                  <textarea
                    rows={4}
                    value={art.body ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        articles: prev.articles.map((a) =>
                          a.id === art.id ? { ...a, body: e.target.value } : a
                        ),
                      }))
                    }
                    placeholder="Contenu complet de l’article (séparez les paragraphes par une ligne vide)..."
                    className={`${INPUT_CLASS} text-xs`}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-line text-[11px] font-medium cursor-pointer">
                      <Upload className="w-3 h-3" />
                      Image locale
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) =>
                          handleImageUpload(e.target.files?.[0], (url) =>
                            setDraft((prev) => ({
                              ...prev,
                              articles: prev.articles.map((a) =>
                                a.id === art.id ? { ...a, imageUrl: url } : a
                              ),
                            }))
                          )
                        }
                      />
                    </label>
                    <input
                      value={art.imageUrl?.startsWith('data:') ? '' : art.imageUrl ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          articles: prev.articles.map((a) =>
                            a.id === art.id ? { ...a, imageUrl: e.target.value } : a
                          ),
                        }))
                      }
                      placeholder="...ou URL https://"
                      className={`${INPUT_CLASS} flex-1 min-w-[180px] py-1.5 text-xs`}
                    />
                  </div>
                </div>
              </ElevatedCard>
            ))}
          </div>
        </div>
      )}

      {subTab === 'announcement' && (
        <ElevatedCard interactive={false} className="p-6 space-y-4">
          <div>
            <h3 className="text-lg font-bold mb-1">Annonce plateforme</h3>
            <p className="text-sm text-ink">
              Message diffusé en bannière dans l’espace salon de tous les établissements
              (visible même avec un abonnement bloqué).
            </p>
          </div>

          <div className="space-y-1.5">
            <label className={LABEL_CLASS} htmlFor="ann-title">Titre</label>
            <input
              id="ann-title"
              className={INPUT_CLASS}
              value={annTitle}
              maxLength={120}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Ex. Maintenance dimanche de 2h à 3h"
            />
          </div>

          <div className="space-y-1.5">
            <label className={LABEL_CLASS} htmlFor="ann-message">Message</label>
            <textarea
              id="ann-message"
              className={INPUT_CLASS}
              rows={3}
              value={annMessage}
              maxLength={500}
              onChange={(e) => setAnnMessage(e.target.value)}
              placeholder="Détail de l’annonce affichée aux salons…"
            />
            <p className="text-[11px] text-muted">{annMessage.length}/500</p>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5">
              <span className={LABEL_CLASS}>Niveau</span>
              <SegmentedControl
                value={annLevel}
                options={[
                  { value: 'info', label: 'Information' },
                  { value: 'warning', label: 'Alerte' },
                ]}
                onChange={(v) => setAnnLevel(v as 'info' | 'warning')}
              />
            </div>
            <label className="flex items-center gap-2 text-sm pb-2.5">
              <input
                type="checkbox"
                checked={annActive}
                onChange={(e) => setAnnActive(e.target.checked)}
                className="w-4 h-4 accent-current"
              />
              Annonce active
            </label>
          </div>

          {db.platformSettings.announcement && (
            <p className="text-xs text-muted">
              Actuellement diffusée : « {db.platformSettings.announcement.title} » (
              {db.platformSettings.announcement.level === 'warning' ? 'alerte' : 'info'} ·{' '}
              {db.platformSettings.announcement.active ? 'active' : 'inactive'} · mise à jour le{' '}
              {formatDateTimeFr(db.platformSettings.announcement.updatedAt)})
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <MotionButton variant="accent" onClick={saveAnnouncement}>
              {annSaved ? 'Annonce enregistrée ✓' : 'Publier l’annonce'}
            </MotionButton>
            {db.platformSettings.announcement && (
              <MotionButton variant="danger" onClick={clearAnnouncement}>
                Retirer l’annonce
              </MotionButton>
            )}
          </div>
        </ElevatedCard>
      )}

      {subTab === 'business' && (
        <div className="space-y-6">
          <ElevatedCard interactive={false} className="p-6 space-y-4">
            <h3 className="text-base font-bold">Modèle économique</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>Titre de la section</label>
                <input
                  value={draft.businessModelTitle ?? ''}
                  onChange={(e) => setDraft({ ...draft, businessModelTitle: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Sous-titre</label>
                <input
                  value={draft.businessModelSubtitle ?? ''}
                  onChange={(e) => setDraft({ ...draft, businessModelSubtitle: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs font-semibold text-ink">
                Leviers de revenus ({(draft.revenuePillars ?? []).length})
              </p>
              <MotionButton variant="secondary" size="sm" onClick={addRevenuePillar}>
                <Plus className="w-3.5 h-3.5" />
                Ajouter un levier
              </MotionButton>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(draft.revenuePillars ?? []).map((pillar) => (
                <div
                  key={pillar.id}
                  className="p-4 rounded-xl border border-line bg-surface space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pillar.active}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            revenuePillars: (prev.revenuePillars ?? []).map((p) =>
                              p.id === pillar.id ? { ...p, active: e.target.checked } : p
                            ),
                          }))
                        }
                      />
                      Visible
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          revenuePillars: (prev.revenuePillars ?? []).filter((p) => p.id !== pillar.id),
                        }))
                      }
                      className="text-ink hover:text-ink cursor-pointer"
                      aria-label="Supprimer le levier"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      value={pillar.title}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          revenuePillars: (prev.revenuePillars ?? []).map((p) =>
                            p.id === pillar.id ? { ...p, title: e.target.value } : p
                          ),
                        }))
                      }
                      className={`${INPUT_CLASS} sm:col-span-2 text-xs font-semibold`}
                    />
                    <input
                      value={pillar.badge ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          revenuePillars: (prev.revenuePillars ?? []).map((p) =>
                            p.id === pillar.id ? { ...p, badge: e.target.value } : p
                          ),
                        }))
                      }
                      placeholder="Label"
                      className={`${INPUT_CLASS} text-xs`}
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={pillar.description}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        revenuePillars: (prev.revenuePillars ?? []).map((p) =>
                          p.id === pillar.id ? { ...p, description: e.target.value } : p
                        ),
                      }))
                    }
                    className={`${INPUT_CLASS} text-xs`}
                  />
                </div>
              ))}
            </div>
          </ElevatedCard>

          <ElevatedCard interactive={false} className="p-6 space-y-4">
            <h3 className="text-base font-bold">Notre ambition &amp; signature</h3>
            <div>
              <label className={LABEL_CLASS}>Titre</label>
              <input
                value={draft.ambitionTitle ?? ''}
                onChange={(e) => setDraft({ ...draft, ambitionTitle: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Message d’ambition</label>
              <textarea
                rows={3}
                value={draft.ambitionBody ?? ''}
                onChange={(e) => setDraft({ ...draft, ambitionBody: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className={LABEL_CLASS}>Signature / Slogan</label>
                <input
                  value={draft.ambitionTagline ?? ''}
                  onChange={(e) => setDraft({ ...draft, ambitionTagline: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Bouton d’action</label>
                <input
                  value={draft.ambitionCta ?? ''}
                  onChange={(e) => setDraft({ ...draft, ambitionCta: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          </ElevatedCard>
        </div>
      )}
    </div>
  );
}
