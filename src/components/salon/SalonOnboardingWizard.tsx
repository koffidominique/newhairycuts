import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Plus,
  Scissors,
  Store,
  Trash2,
  Upload,
  Users,
  Loader2,
} from 'lucide-react';
import type {
  Establishment,
  HairyCutDatabase,
  SalonAudience,
} from '../../types/domain';
import { formatXof } from '../../utils/format';
import {
  computeMarketplacePrice,
  createProductItem,
  createServiceItem,
  sanitizeProductImageUrl,
  updateEstablishmentProfile,
} from '../../services/hairycutStore';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
  SafeImage,
} from '../ui/MotionPrimitives';
import {
  fetchOnboardingProgress,
  saveOnboardingStep,
  type OnboardingStep1Data,
  type OnboardingStep2Data,
  type OnboardingStep3Data,
} from '../../services/tenantApiClient';

const COMMUNES = [
  'Cocody',
  'Le Plateau',
  'Marcory',
  'Yopougon',
  'Treichville',
  'Koumassi',
  'Abobo',
  'Port-Bouët',
  'Adjamé',
  'Bingerville',
];

const AUDIENCE_OPTIONS: { id: SalonAudience; label: string; hint: string }[] = [
  { id: 'homme', label: 'Homme', hint: 'Barber, dégradés, barbe' },
  { id: 'dame', label: 'Dame', hint: 'Tresses, brushing, soins' },
  { id: 'enfant', label: 'Enfant', hint: 'Coupes & tresses junior' },
];

const DEFAULT_CATEGORIES_BY_AUDIENCE: Record<SalonAudience, string[]> = {
  homme: ['Coupes Homme', 'Barbe & Soins'],
  dame: ['Coiffure Dame', 'Tresses & Locks', 'Soins Capillaires'],
  enfant: ['Coupes Enfant'],
};

const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

interface SalonOnboardingWizardProps {
  db: HairyCutDatabase;
  establishment: Establishment;
  operatorName: string;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  onComplete: () => void;
  /** Jeton de session utilisateur : si present, la progression est persistee cote serveur. */
  authToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
}

export function SalonOnboardingWizard({
  db,
  establishment,
  operatorName,
  onUpdateDb,
  onNotify,
  onComplete,
  authToken,
  onServerSynced,
}: SalonOnboardingWizardProps) {
  const serverMode = Boolean(authToken);
  const [saving, setSaving] = useState(false);
  const existingSeats = useMemo(
    () =>
      db.seats
        .filter((s) => s.establishmentId === establishment.id)
        .sort((a, b) => a.number - b.number),
    [db.seats, establishment.id]
  );

  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Reprise : en mode connecte, repartir de l'etape serveur non terminee.
  useEffect(() => {
    if (!authToken) return;
    let active = true;
    fetchOnboardingProgress(authToken, establishment.id)
      .then((res) => {
        if (active && res.progress.status !== 'COMPLETED') {
          setStep(res.progress.currentStep);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [authToken, establishment.id]);

  // Step 1 — Salon info, audiences & chairs
  const [name, setName] = useState(establishment.name);
  const [description, setDescription] = useState(establishment.description);
  const [phone, setPhone] = useState(establishment.phone);
  const [email, setEmail] = useState(establishment.email);
  const [commune, setCommune] = useState(establishment.commune);
  const [address, setAddress] = useState(establishment.address);
  const [audiences, setAudiences] = useState<SalonAudience[]>(
    establishment.audiences?.length ? establishment.audiences : ['homme', 'dame']
  );
  const [seatCount, setSeatCount] = useState<number>(Math.max(1, establishment.seatCount || existingSeats.length || 3));
  const [seatLabels, setSeatLabels] = useState<string[]>(() => {
    const count = Math.max(1, establishment.seatCount || existingSeats.length || 3);
    return Array.from({ length: count }, (_, idx) => existingSeats[idx]?.label ?? `Chaise ${String(idx + 1).padStart(2, '0')}`);
  });

  // Step 2 — Categories & quick services
  const [categories, setCategories] = useState<string[]>(() => {
    if (establishment.serviceCategories?.length) return establishment.serviceCategories;
    const fromServices = Array.from(
      new Set(db.services.filter((s) => s.establishmentId === establishment.id).map((s) => s.category))
    );
    return fromServices.length > 0 ? fromServices : ['Coupes Homme', 'Barbe & Soins', 'Coiffure Dame'];
  });
  const [newCategory, setNewCategory] = useState('');
  const [srvName, setSrvName] = useState('');
  const [srvCategory, setSrvCategory] = useState<string>(categories[0] ?? 'Coupes Homme');
  const [srvPrice, setSrvPrice] = useState(5000);
  const [srvDuration, setSrvDuration] = useState(30);

  // Step 3 — Optional products for online sale
  const [hasProducts, setHasProducts] = useState(true);
  const [prdName, setPrdName] = useState('');
  const [prdCategory, setPrdCategory] = useState('Soins Cheveux');
  const [prdDesc, setPrdDesc] = useState('');
  const [prdPrice, setPrdPrice] = useState(5000);
  const [prdStock, setPrdStock] = useState(10);
  const [prdImageUrl, setPrdImageUrl] = useState('');
  const [prdFileError, setPrdFileError] = useState<string | null>(null);

  const estServices = db.services.filter((s) => s.establishmentId === establishment.id);
  const estProducts = db.products.filter((p) => p.establishmentId === establishment.id);
  const markupPercent = db.platformSettings.marketplaceCommissionRate;
  const livePricing = computeMarketplacePrice(prdPrice, markupPercent);
  const previewSrc = sanitizeProductImageUrl(prdImageUrl);

  function syncSeatCount(nextCountRaw: number) {
    const clamped = Math.max(1, Math.min(30, Math.round(nextCountRaw || 1)));
    setSeatCount(clamped);
    setSeatLabels((prev) =>
      Array.from({ length: clamped }, (_, idx) => prev[idx] ?? `Chaise ${String(idx + 1).padStart(2, '0')}`)
    );
  }

  function toggleAudience(aud: SalonAudience) {
    setAudiences((prev) => {
      const exists = prev.includes(aud);
      if (exists) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== aud);
      }
      const next = [...prev, aud];
      // Suggest matching default categories when user enables a new audience
      const suggested = DEFAULT_CATEGORIES_BY_AUDIENCE[aud];
      setCategories((cats) => Array.from(new Set([...cats, ...suggested])));
      return next;
    });
  }

  function handleAddCategory() {
    const clean = newCategory.trim();
    if (!clean) return;
    if (categories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      onNotify('Cette catégorie existe déjà.', 'info');
      return;
    }
    setCategories((prev) => [...prev, clean]);
    setSrvCategory(clean);
    setNewCategory('');
  }

  function handleRemoveCategory(cat: string) {
    setCategories((prev) => {
      const next = prev.filter((c) => c !== cat);
      if (srvCategory === cat) setSrvCategory(next[0] ?? 'Général');
      return next;
    });
  }

  function currentStep1Data(): OnboardingStep1Data {
    return {
      name,
      description,
      phone,
      email,
      commune,
      address,
      audiences,
      seatCount,
      seatLabels,
      serviceCategories: categories,
    };
  }

  async function persistServerStep(
    step: 1 | 2 | 3,
    data: OnboardingStep1Data | OnboardingStep2Data | OnboardingStep3Data,
    markComplete: boolean
  ) {
    if (!authToken) return;
    await saveOnboardingStep(authToken, establishment.id, step, data, markComplete);
    await onServerSynced?.();
  }

  async function handleSaveStep1AndNext() {
    if (!name.trim() || !phone.trim() || !address.trim()) {
      onNotify('Veuillez renseigner le nom, le téléphone et l’adresse du salon.', 'error');
      return;
    }
    if (serverMode) {
      setSaving(true);
      try {
        await persistServerStep(1, currentStep1Data(), true);
        setStep(2);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Enregistrement serveur impossible.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }
    const nextDb = updateEstablishmentProfile(
      db,
      establishment.id,
      {
        name,
        description,
        phone,
        email,
        commune,
        address,
        audiences,
        seatCount,
        seatLabels,
        serviceCategories: categories,
      },
      operatorName
    );
    onUpdateDb(nextDb);
    setStep(2);
  }

  async function handleAddQuickService(e: React.FormEvent) {
    e.preventDefault();
    if (!srvName.trim()) return;
    const chosenCat = srvCategory.trim() || categories[0] || 'Général';
    const nextCategories = Array.from(new Set([...categories, chosenCat]));
    setCategories(nextCategories);
    if (serverMode) {
      setSaving(true);
      try {
        await persistServerStep(
          2,
          {
            serviceCategories: nextCategories,
            services: [
              {
                name: srvName.trim(),
                category: chosenCat,
                priceXof: srvPrice,
                durationMin: srvDuration,
                description: `${chosenCat} · ${srvDuration} min`,
                active: true,
              },
            ],
          },
          false
        );
        setSrvName('');
        onNotify('Prestation ajoutée au catalogue (serveur).', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Ajout impossible.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }
    const updatedWithCat = updateEstablishmentProfile(
      db,
      establishment.id,
      { serviceCategories: nextCategories },
      operatorName
    );
    const nextDb = createServiceItem(updatedWithCat, {
      establishmentId: establishment.id,
      category: chosenCat,
      name: srvName.trim(),
      description: `${chosenCat} · ${srvDuration} min`,
      priceXof: srvPrice,
      durationMin: srvDuration,
      active: true,
    });
    onUpdateDb(nextDb);
    setSrvName('');
    onNotify('Prestation ajoutée au catalogue.', 'success');
  }

  async function handleSaveStep2AndNext() {
    if (serverMode) {
      setSaving(true);
      try {
        await persistServerStep(2, { serviceCategories: categories }, true);
        setStep(3);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Enregistrement serveur impossible.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }
    const nextDb = updateEstablishmentProfile(
      db,
      establishment.id,
      { serviceCategories: categories },
      operatorName
    );
    onUpdateDb(nextDb);
    setStep(3);
  }

  function handleImageFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setPrdFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setPrdFileError('Format accepté : PNG, JPG ou WEBP uniquement.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setPrdFileError('Image trop volumineuse (max 1,5 Mo).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const sanitized = sanitizeProductImageUrl(reader.result);
        if (!sanitized) {
          setPrdFileError('Image invalide ou trop lourde après encodage.');
          return;
        }
        setPrdImageUrl(sanitized);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmitOnboardingProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!prdName.trim() || !prdDesc.trim()) {
      onNotify('Renseignez le nom et la description du produit.', 'error');
      return;
    }
    if (prdImageUrl.trim() && !sanitizeProductImageUrl(prdImageUrl)) {
      onNotify('URL ou format d’image invalide (PNG/JPG/WEBP ou https://).', 'error');
      return;
    }
    if (serverMode) {
      setSaving(true);
      try {
        await persistServerStep(
          3,
          {
            products: [
              {
                name: prdName.trim(),
                description: prdDesc.trim(),
                category: prdCategory,
                priceXof: prdPrice,
                stockQty: prdStock,
                lowStockThreshold: 3,
                imageUrl: prdImageUrl.trim(),
                publishedToMarketplace: true,
              },
            ],
          },
          false
        );
        setPrdName('');
        setPrdDesc('');
        setPrdImageUrl('');
        onNotify('Produit soumis à la validation du webmaster (serveur).', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Envoi impossible.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }
    const nextDb = createProductItem(db, {
      establishmentId: establishment.id,
      name: prdName,
      description: prdDesc,
      category: prdCategory,
      priceXof: prdPrice,
      stockQty: prdStock,
      lowStockThreshold: 3,
      imageUrl: prdImageUrl,
      publishedToMarketplace: true,
    });
    onUpdateDb(nextDb);
    setPrdName('');
    setPrdDesc('');
    setPrdImageUrl('');
    onNotify('Produit soumis à la validation du webmaster.', 'success');
  }

  async function handleFinishOnboarding() {
    if (serverMode) {
      setSaving(true);
      try {
        await persistServerStep(1, currentStep1Data(), true);
        await persistServerStep(3, {}, true);
        onNotify('Configuration terminée ! Bienvenue dans votre tableau de bord.', 'success');
        onComplete();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Finalisation impossible.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }
    const nextDb = updateEstablishmentProfile(
      db,
      establishment.id,
      {
        name,
        description,
        phone,
        email,
        commune,
        address,
        audiences,
        seatCount,
        seatLabels,
        serviceCategories: categories,
        isPublished: true,
        markOnboardingComplete: true,
      },
      operatorName
    );
    onUpdateDb(nextDb);
    onNotify('Configuration terminée ! Bienvenue dans votre tableau de bord.', 'success');
    onComplete();
  }

  const stepsMeta = [
    { id: 1 as const, label: 'Salon, publics & chaises', icon: Users },
    { id: 2 as const, label: 'Catégories & prestations', icon: Scissors },
    { id: 3 as const, label: 'Boutique en ligne (optionnel)', icon: Store },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header & 3-step indicator */}
      <ElevatedCard interactive={false} className="p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs font-mono font-semibold text-black">
              CONFIGURATION INITIALE · ÉTAPE {step} / 3
            </p>
            <h2 className="mt-1 text-xl sm:text-2xl font-extrabold tracking-tight">
              Bienvenue sur Hair&amp;Cuts 225, {operatorName}
            </h2>
            <p className="mt-1 text-sm text-black dark:text-white">
              Renseignez les informations essentielles de votre salon en 3 étapes rapides pour démarrer.
            </p>
            {serverMode && (
              <p className="mt-2 text-[11px] font-medium text-black">
                Progression synchronisée sur le serveur — reprenable à tout moment, même après déconnexion.
              </p>
            )}
          </div>
          <span className="font-mono text-sm font-bold tabular-nums text-black">
            {Math.round((step / 3) * 100)}%
          </span>
        </div>

        <div className="mt-4 h-2 rounded-full bg-white dark:bg-black overflow-hidden">
          <div
            className="h-full bg-black dark:bg-white transition-all duration-300"
            style={{ width: `${(step / 3) * 100}%` }}
          />
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {stepsMeta.map((meta) => {
            const Icon = meta.icon;
            const active = step === meta.id;
            const done = step > meta.id;
            return (
              <button
                key={meta.id}
                type="button"
                onClick={() => setStep(meta.id)}
                className={`p-3 rounded-xl border-[1.5px] text-left flex items-center gap-3 transition-colors cursor-pointer ${
                  active
                    ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                    : done
                    ? 'border-black/50 bg-black/5 text-black dark:text-white'
                    : 'border-black dark:border-white hover:border-black/40 dark:hover:border-white/40'
                }`}
              >
                {done ? (
                  <CheckCircle2 className="w-4 h-4 text-black shrink-0" />
                ) : (
                  <Icon className="w-4 h-4 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-[10px] font-mono opacity-75">Étape 0{meta.id}</p>
                  <p className="text-xs font-semibold truncate">{meta.label}</p>
                </div>
              </button>
            );
          })}
        </div>
      </ElevatedCard>

      {/* Step 1: Salon Info, Audiences & Chairs */}
      {step === 1 && (
        <ElevatedCard interactive={false} className="p-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Nom du salon</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required className={INPUT_CLASS} />
            </div>
            <div>
              <label className={LABEL_CLASS}>Commune (Abidjan)</label>
              <select value={commune} onChange={(e) => setCommune(e.target.value)} className={INPUT_CLASS}>
                {COMMUNES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Téléphone</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} required className={INPUT_CLASS} />
            </div>
            <div>
              <label className={LABEL_CLASS}>E-mail du salon</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT_CLASS} />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Adresse / Repère</label>
              <input value={address} onChange={(e) => setAddress(e.target.value)} required className={INPUT_CLASS} />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Description du salon</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Décrivez votre ambiance, vos spécialités et votre accueil..."
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="pt-4 border-t border-black dark:border-white">
            <label className={LABEL_CLASS}>Types de clientèle accueillis</label>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
              {AUDIENCE_OPTIONS.map((opt) => {
                const selected = audiences.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleAudience(opt.id)}
                    className={`p-3.5 rounded-xl border-[1.5px] text-left cursor-pointer transition-colors ${
                      selected
                        ? 'border-black bg-black/10'
                        : 'border-black dark:border-white hover:border-black/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">{opt.label}</span>
                      {selected && <CheckCircle2 className="w-4 h-4 text-black" />}
                    </div>
                    <p className="text-xs text-black dark:text-white mt-0.5">{opt.hint}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-black dark:border-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <label className={LABEL_CLASS}>Nombre de chaises / postes de coiffage</label>
                <p className="text-xs text-black">
                  Personnalisez le nom de chaque chaise affichée sur votre caisse POS.
                </p>
              </div>
              <input
                type="number"
                min={1}
                max={30}
                value={seatCount}
                onChange={(e) => syncSeatCount(Number(e.target.value))}
                className={`${INPUT_CLASS} w-24 font-mono text-center`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {seatLabels.map((lbl, idx) => (
                <div key={idx}>
                  <label className="text-[11px] font-mono text-black block mb-1">
                    Poste #{String(idx + 1).padStart(2, '0')}
                  </label>
                  <input
                    value={lbl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSeatLabels((prev) => prev.map((item, i) => (i === idx ? val : item)));
                    }}
                    className={`${INPUT_CLASS} text-xs py-2`}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-black dark:border-white flex justify-end">
            <MotionButton variant="accent" onClick={handleSaveStep1AndNext} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Continuer : Catégories &amp; Prestations
              <ArrowRight className="w-4 h-4" />
            </MotionButton>
          </div>
        </ElevatedCard>
      )}

      {/* Step 2: Service Categories & Prestations */}
      {step === 2 && (
        <ElevatedCard interactive={false} className="p-6 space-y-6">
          <div>
            <h3 className="text-base font-bold">Catégories de prestations</h3>
            <p className="text-xs text-black dark:text-white mt-0.5">
              Ajoutez ou retirez les catégories correspondant à vos services (Homme, Dame, Enfant, Soins...).
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {categories.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-black border border-black dark:border-white text-xs font-medium"
                >
                  {cat}
                  <button
                    type="button"
                    onClick={() => handleRemoveCategory(cat)}
                    className="text-black hover:text-black cursor-pointer"
                    aria-label={`Supprimer ${cat}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-3 flex gap-2 max-w-md">
              <input
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="Ex. Coloration, Locks, Maquillage..."
                className={`${INPUT_CLASS} py-2 text-sm`}
              />
              <MotionButton type="button" variant="secondary" onClick={handleAddCategory}>
                <Plus className="w-4 h-4" />
                Ajouter
              </MotionButton>
            </div>
          </div>

          <div className="pt-4 border-t border-black dark:border-white">
            <h3 className="text-base font-bold">Ajouter vos premières prestations</h3>
            <form onSubmit={handleAddQuickService} className="mt-3 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className={LABEL_CLASS}>Nom de la prestation</label>
                <input
                  value={srvName}
                  onChange={(e) => setSrvName(e.target.value)}
                  placeholder="Ex. Coupe dégradé américain"
                  required
                  className={INPUT_CLASS}
                />
              </div>
              <div className="sm:col-span-3">
                <label className={LABEL_CLASS}>Catégorie</label>
                <select
                  value={srvCategory}
                  onChange={(e) => setSrvCategory(e.target.value)}
                  className={INPUT_CLASS}
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  {categories.length === 0 && <option value="Général">Général</option>}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className={LABEL_CLASS}>Prix (FCFA)</label>
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={srvPrice}
                  onChange={(e) => setSrvPrice(Number(e.target.value) || 0)}
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
              <div className="sm:col-span-1">
                <label className={LABEL_CLASS}>Min</label>
                <input
                  type="number"
                  min={10}
                  step={5}
                  value={srvDuration}
                  onChange={(e) => setSrvDuration(Number(e.target.value) || 30)}
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
              <div className="sm:col-span-2">
                <MotionButton type="submit" variant="primary" className="w-full">
                  <Plus className="w-4 h-4" />
                  Ajouter
                </MotionButton>
              </div>
            </form>

            <div className="mt-4 space-y-2">
              {estServices.length === 0 ? (
                <p className="text-xs text-black py-3">
                  Aucune prestation enregistrée pour le moment. Vous pourrez aussi en ajouter plus tard depuis l’onglet Prestations.
                </p>
              ) : (
                estServices.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-white dark:bg-black border border-black dark:border-white text-sm"
                  >
                    <div>
                      <span className="font-semibold">{s.name}</span>
                      <span className="ml-2 text-xs text-black">
                        {s.category} · {s.durationMin} min
                      </span>
                    </div>
                    <span className="font-mono font-bold tabular-nums">{formatXof(s.priceXof)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-black dark:border-white flex items-center justify-between gap-3">
            <MotionButton variant="secondary" onClick={() => setStep(1)}>
              <ArrowLeft className="w-4 h-4" />
              Précédent
            </MotionButton>
            <MotionButton variant="accent" onClick={handleSaveStep2AndNext} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Continuer : Produits boutique
              <ArrowRight className="w-4 h-4" />
            </MotionButton>
          </div>
        </ElevatedCard>
      )}

      {/* Step 3: Optional Marketplace Products */}
      {step === 3 && (
        <ElevatedCard interactive={false} className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold">Vendez-vous des produits capillaires ?</h3>
              <p className="text-xs text-black dark:text-white mt-0.5">
                Crèmes, sprays, pommades, huiles, shampoings… Chaque produit soumis est vérifié par le webmaster avant publication.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={hasProducts}
                onChange={(e) => setHasProducts(e.target.checked)}
              />
              Oui, proposer des produits
            </label>
          </div>

          {hasProducts && (
            <form onSubmit={handleSubmitOnboardingProduct} className="space-y-4 pt-2 border-t border-black dark:border-white">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={LABEL_CLASS}>Nom du produit</label>
                  <input
                    value={prdName}
                    onChange={(e) => setPrdName(e.target.value)}
                    placeholder="Ex. Spray hydratant karité"
                    required
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Catégorie</label>
                  <select
                    value={prdCategory}
                    onChange={(e) => setPrdCategory(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="Soins Cheveux">Soins Cheveux</option>
                    <option value="Pommades & Cires">Pommades &amp; Cires</option>
                    <option value="Sprays & Huiles">Sprays &amp; Huiles</option>
                    <option value="Barbe">Barbe</option>
                    <option value="Shampoings">Shampoings</option>
                    <option value="Accessoires">Accessoires</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLASS}>Description du produit</label>
                  <textarea
                    rows={2}
                    value={prdDesc}
                    onChange={(e) => setPrdDesc(e.target.value)}
                    placeholder="Bienfaits, contenance, mode d’utilisation..."
                    required
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Prix salon (FCFA)</label>
                  <input
                    type="number"
                    min={500}
                    step={500}
                    value={prdPrice}
                    onChange={(e) => setPrdPrice(Number(e.target.value) || 0)}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Stock disponible</label>
                  <input
                    type="number"
                    min={1}
                    value={prdStock}
                    onChange={(e) => setPrdStock(Number(e.target.value) || 1)}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>

              {/* +40% real-time pricing transparency */}
              <div className="p-4 rounded-xl bg-black/5 border border-black/30 text-xs space-y-1">
                <p className="font-semibold text-black dark:text-white">
                  Tarification boutique (+{livePricing.markupPercent}% plateforme)
                </p>
                <div className="flex flex-wrap gap-x-6 gap-y-1 font-mono tabular-nums text-black dark:text-white">
                  <span>Votre prix salon : <strong className="text-black dark:text-white">{formatXof(livePricing.vendorPriceXof)}</strong></span>
                  <span>Majoration plateforme (+{livePricing.markupPercent}%) : <strong className="text-black">{formatXof(livePricing.markupXof)}</strong></span>
                  <span>Prix public affiché : <strong className="text-black">{formatXof(livePricing.publicPriceXof)}</strong></span>
                </div>
                <p className="text-[11px] text-black pt-1">
                  La livraison et l’encaissement en espèces auprès du client sont coordonnés par le webmaster.
                </p>
              </div>

              {/* Image upload or URL */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <div className="sm:col-span-8 space-y-2">
                  <label className={LABEL_CLASS}>Photo du produit (PNG/JPG/WEBP ≤ 1,5 Mo ou lien https://)</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border-[1.5px] border-black dark:border-white text-xs font-medium cursor-pointer hover:border-black dark:hover:border-white">
                      <Upload className="w-3.5 h-3.5" />
                      Choisir une image
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleImageFileChange}
                        className="hidden"
                      />
                    </label>
                    <input
                      value={prdImageUrl.startsWith('data:') ? '' : prdImageUrl}
                      onChange={(e) => {
                        setPrdFileError(null);
                        setPrdImageUrl(e.target.value);
                      }}
                      placeholder="...ou coller une URL https://"
                      className={`${INPUT_CLASS} flex-1 min-w-[200px] py-2 text-xs`}
                    />
                  </div>
                  {prdFileError && <p className="text-xs text-black">{prdFileError}</p>}
                </div>
                <div className="sm:col-span-4 flex justify-end">
                  <div className="w-24 h-24 rounded-xl overflow-hidden border border-black dark:border-white bg-white dark:bg-black flex items-center justify-center">
                    {previewSrc ? (
                      <SafeImage src={previewSrc} alt="Aperçu produit" className="w-full h-full" />
                    ) : (
                      <span className="text-[10px] text-black text-center px-2">Aperçu image</span>
                    )}
                  </div>
                </div>
              </div>

              <MotionButton type="submit" variant="secondary">
                <Plus className="w-4 h-4" />
                Soumettre ce produit à validation
              </MotionButton>

              {estProducts.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-semibold text-black dark:text-white">
                    Produits enregistrés ({estProducts.length})
                  </p>
                  {estProducts.map((p) => {
                    const priced = computeMarketplacePrice(p.priceXof, markupPercent);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-white dark:bg-black border border-black dark:border-white text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{p.name}</p>
                          <p className="text-black">
                            Statut : {p.moderationStatus === 'pending' ? 'En attente de validation webmaster' : p.moderationStatus}
                          </p>
                        </div>
                        <span className="font-mono font-bold tabular-nums shrink-0">
                          {formatXof(priced.vendorPriceXof)} → {formatXof(priced.publicPriceXof)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </form>
          )}

          <div className="pt-4 border-t border-black dark:border-white flex flex-wrap items-center justify-between gap-3">
            <MotionButton variant="secondary" onClick={() => setStep(2)}>
              <ArrowLeft className="w-4 h-4" />
              Précédent
            </MotionButton>
            <MotionButton variant="accent" size="lg" onClick={handleFinishOnboarding} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <CheckCircle2 className="w-4 h-4" />
              Accéder à mon tableau de bord
            </MotionButton>
          </div>
        </ElevatedCard>
      )}
    </div>
  );
}
