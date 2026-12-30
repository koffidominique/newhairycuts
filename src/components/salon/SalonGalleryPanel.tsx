/**
 * Panneau « Galerie vitrine » du salon : les réalisations (coupes,
 * coiffures, modèles…) publiées sur la page publique de l'établissement
 * pour attirer la clientèle.
 *
 * Les garde-fous sont appliqués par le serveur selon le plan
 * (`showcase.gallery` dès Pro, quota de photos actives, « à la une »
 * réservée à Réseau) ; ce panneau reflète les mêmes règles pour
 * l'expérience (quota affiché, case « à la une » désactivée sinon) et
 * affiche les refus du serveur tels quels.
 *
 * Comme les invitations Gérants, la gestion requiert un compte
 * utilisateur connecté (jeton de session) : en mode local/démo, un avis
 * l'explique au lieu de simuler un appel serveur.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Images, Pencil, Star, Trash2 } from 'lucide-react';
import type { Establishment, EstablishmentRole, StaffMember, SubscriptionPlan } from '../../types/domain';
import type { OrganizationEntitlements } from '../../domain/entitlements';
import { isFeatureEnabled } from '../../domain/entitlements';
import { GALLERY_CATEGORIES, type GalleryItem } from '../../domain/gallery';
import {
  createGalleryItem,
  deleteGalleryItem,
  fetchGalleryItems,
  updateGalleryItem,
  type GalleryMutationInput,
} from '../../services/tenantApiClient';
import { ElevatedCard, INPUT_CLASS, LABEL_CLASS, MotionButton, SafeImage } from '../ui/MotionPrimitives';
import { FeatureGate } from '../entitlements/Gates';

interface SalonGalleryPanelProps {
  organizationId: string;
  establishment: Establishment;
  userToken: string | null;
  entitlements: OrganizationEntitlements;
  operatorRole: EstablishmentRole;
  plans: SubscriptionPlan[];
  staff: StaffMember[];
  onUpgrade?: () => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
}

export function SalonGalleryPanel({
  organizationId,
  establishment,
  userToken,
  entitlements,
  operatorRole,
  plans,
  staff,
  onUpgrade,
  onNotify,
}: SalonGalleryPanelProps) {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [limit, setLimit] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(GALLERY_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [stylistId, setStylistId] = useState('');
  const [featured, setFeatured] = useState(false);

  const canFeature = isFeatureEnabled(entitlements, 'showcase.featured');
  const stylists = useMemo(
    () =>
      staff.filter(
        (m) => m.establishmentId === establishment.id && m.active && ['stylist', 'manager', 'owner', 'supervisor'].includes(m.role)
      ),
    [staff, establishment.id]
  );
  const activeCount = items.filter((i) => i.active).length;

  const reload = useCallback(async () => {
    if (!userToken) return;
    setLoading(true);
    try {
      const res = await fetchGalleryItems(userToken, organizationId, establishment.id);
      setItems(res.items);
      setLimit(res.limit);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Chargement de la galerie impossible.', 'error');
    } finally {
      setLoading(false);
    }
  }, [userToken, organizationId, establishment.id, onNotify]);

  useEffect(() => {
    void reload();
  }, [reload]);

  function resetForm() {
    setEditingId(null);
    setTitle('');
    setCategory(GALLERY_CATEGORIES[0]);
    setDescription('');
    setImageUrl('');
    setStylistId('');
    setFeatured(false);
  }

  function startEdit(item: GalleryItem) {
    setEditingId(item.id);
    setConfirmDeleteId(null);
    setTitle(item.title);
    setCategory(item.category);
    setDescription(item.description);
    setImageUrl(item.imageUrl);
    setStylistId(item.stylistId ?? '');
    setFeatured(item.featured);
  }

  async function handleSubmit() {
    if (!userToken) return;
    const stylist = stylists.find((m) => m.id === stylistId);
    const input: GalleryMutationInput = {
      title: title.trim(),
      category,
      description: description.trim(),
      imageUrl: imageUrl.trim(),
      stylistId: stylistId || null,
      stylistName: stylist?.fullName ?? '',
      featured: featured && canFeature,
    };
    setBusy(true);
    try {
      if (editingId) {
        await updateGalleryItem(userToken, organizationId, establishment.id, editingId, input);
        onNotify('Réalisation mise à jour dans la galerie.', 'success');
      } else {
        await createGalleryItem(userToken, organizationId, establishment.id, {
          title: input.title ?? '',
          category: input.category ?? '',
          imageUrl: input.imageUrl ?? '',
          ...input,
        });
        onNotify('Réalisation ajoutée à la galerie publique du salon.', 'success');
      }
      resetForm();
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Enregistrement impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(item: GalleryItem, patch: GalleryMutationInput) {
    if (!userToken) return;
    setBusy(true);
    try {
      const res = await updateGalleryItem(userToken, organizationId, establishment.id, item.id, patch);
      setItems((current) => current.map((i) => (i.id === item.id ? res.item : i)));
      onNotify(patch.active !== undefined ? (res.item.active ? 'Réalisation republiée.' : 'Réalisation masquée du public.') : 'Galerie mise à jour.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(itemId: string) {
    if (!userToken) return;
    setBusy(true);
    try {
      await deleteGalleryItem(userToken, organizationId, establishment.id, itemId);
      setItems((current) => current.filter((i) => i.id !== itemId));
      if (editingId === itemId) resetForm();
      setConfirmDeleteId(null);
      onNotify('Réalisation retirée de la galerie.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <FeatureGate feature="showcase.gallery" entitlements={entitlements} role={operatorRole} plans={plans} onUpgrade={onUpgrade}>
      <div className="space-y-4">
        <ElevatedCard interactive={false} className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Images className="w-4 h-4" /> Galerie vitrine — {establishment.name}
              </h3>
              <p className="text-xs text-ink mt-1 max-w-xl">
                Publiez vos plus belles réalisations (coupes, coiffures, balayages…) : elles s'affichent
                sur votre page publique HairyCut, dans la section « Réalisations », pour attirer de nouvelles clientes.
              </p>
            </div>
            <p className="text-xs font-mono tabular-nums text-ink">
              {limit === null ? `${activeCount} photo(s) active(s) · illimité` : `${activeCount}/${limit} photo(s) active(s)`}
            </p>
          </div>

          {!userToken ? (
            <p className="text-xs text-ink rounded-lg bg-surface-2 px-3.5 py-3">
              Mode local (démo) : la galerie se gère avec un compte utilisateur connecté au serveur.
              Connectez-vous avec un compte Propriétaire ou Gérant pour publier vos réalisations.
            </p>
          ) : (
            <div className="space-y-3 rounded-xl bg-surface px-4 py-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS} htmlFor="gallery-title">Titre de la réalisation</label>
                  <input
                    id="gallery-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Balayage caramel sur cheveux longs"
                    className={INPUT_CLASS}
                    maxLength={80}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS} htmlFor="gallery-category">Catégorie</label>
                  <select id="gallery-category" value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT_CLASS}>
                    {GALLERY_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLASS} htmlFor="gallery-image">URL de la photo (http/s)</label>
                  <input
                    id="gallery-image"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://…/photo.jpg"
                    className={`${INPUT_CLASS} font-mono text-[11px]`}
                    maxLength={500}
                  />
                  {imageUrl.trim() && (
                    <SafeImage src={imageUrl.trim()} alt="Aperçu" className="mt-2 h-28 w-full rounded-lg object-cover" />
                  )}
                </div>
                <div>
                  <label className={LABEL_CLASS} htmlFor="gallery-stylist">Réalisée par (optionnel)</label>
                  <select id="gallery-stylist" value={stylistId} onChange={(e) => setStylistId(e.target.value)} className={INPUT_CLASS}>
                    <option value="">— Équipe / non précisé —</option>
                    {stylists.map((m) => (
                      <option key={m.id} value={m.id}>{m.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS} htmlFor="gallery-description">Description courte (optionnel)</label>
                  <input
                    id="gallery-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Le savoir-faire de l'équipe en une phrase"
                    className={INPUT_CLASS}
                    maxLength={300}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs cursor-pointer" title={canFeature ? '' : 'Réalisations « à la une » — incluses dans le plan Réseau'}>
                  <input
                    type="checkbox"
                    checked={featured}
                    disabled={!canFeature}
                    onChange={(e) => setFeatured(e.target.checked)}
                    className="accent-black"
                  />
                  <Star className="w-3.5 h-3.5" />
                  Mettre à la une
                  {!canFeature && <span className="text-ink">(plan Réseau)</span>}
                </label>
                <div className="flex gap-2">
                  {editingId && (
                    <MotionButton variant="secondary" size="sm" disabled={busy} onClick={resetForm}>
                      Annuler
                    </MotionButton>
                  )}
                  <MotionButton
                    variant="accent"
                    size="sm"
                    disabled={busy || title.trim().length < 2 || !/^https?:\/\//i.test(imageUrl.trim())}
                    onClick={() => void handleSubmit()}
                  >
                    {editingId ? 'Enregistrer les modifications' : 'Ajouter à la galerie'}
                  </MotionButton>
                </div>
              </div>
            </div>
          )}
        </ElevatedCard>

        {userToken && (
          <div className="space-y-3">
            {loading && items.length === 0 ? (
              <p className="text-xs text-ink">Chargement de la galerie…</p>
            ) : items.length === 0 ? (
              <ElevatedCard interactive={false} className="p-5">
                <p className="text-xs text-ink">
                  Aucune réalisation pour le moment. Ajoutez vos plus belles coupes et coiffures ci-dessus :
                  c'est la vitrine qui donne envie aux clientes de pousser votre porte.
                </p>
              </ElevatedCard>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {items.map((item) => (
                  <ElevatedCard key={item.id} interactive={false} className={`overflow-hidden ${item.active ? '' : 'opacity-70'}`}>
                    <div className="aspect-[4/3] w-full relative">
                      <SafeImage src={item.imageUrl} alt={item.title} className="w-full h-full" />
                      {item.featured && (
                        <span className="absolute top-2 left-2 flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full bg-surface-2 text-ink">
                          <Star className="w-3 h-3 fill-current" /> À la une
                        </span>
                      )}
                      {!item.active && (
                        <span className="absolute top-2 right-2 text-[10px] font-bold px-2 py-1 rounded-full bg-surface-2 text-ink">
                          Masquée
                        </span>
                      )}
                    </div>
                    <div className="p-3.5 space-y-1.5">
                      <p className="text-sm font-semibold leading-snug">{item.title}</p>
                      <p className="text-[11px] text-ink">
                        {item.category}{item.stylistName ? ` · par ${item.stylistName}` : ''}
                      </p>
                      {item.description && <p className="text-xs text-ink line-clamp-2">{item.description}</p>}
                      <div className="flex flex-wrap gap-1.5 pt-1.5">
                        <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleToggle(item, { active: !item.active })}>
                          {item.active ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          {item.active ? 'Masquer' : 'Publier'}
                        </MotionButton>
                        <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => startEdit(item)}>
                          <Pencil className="w-3.5 h-3.5" /> Modifier
                        </MotionButton>
                        {confirmDeleteId === item.id ? (
                          <>
                            <MotionButton variant="danger" size="sm" disabled={busy} onClick={() => void handleDelete(item.id)}>
                              Confirmer
                            </MotionButton>
                            <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => setConfirmDeleteId(null)}>
                              Non
                            </MotionButton>
                          </>
                        ) : (
                          <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => setConfirmDeleteId(item.id)}>
                            <Trash2 className="w-3.5 h-3.5" /> Supprimer
                          </MotionButton>
                        )}
                      </div>
                    </div>
                  </ElevatedCard>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </FeatureGate>
  );
}
