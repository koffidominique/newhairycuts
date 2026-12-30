import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, MessageCircle, Plus, Send } from 'lucide-react';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
} from '../ui/MotionPrimitives';
import { formatDateTimeFr } from '../../utils/format';
import {
  createChatConversationViaApi,
  fetchChatConversationViaApi,
  fetchChatConversations,
  postChatMessageViaApi,
  setChatConversationStatusViaApi,
  type ChatConversationDto,
  type ChatMessageDto,
} from '../../services/tenantApiClient';

export interface InternalChatProps {
  authToken: string | null;
  variant: 'salon' | 'webmaster' | 'customer';
  /** Salon : établissement courant (verrouillé). */
  currentEstablishmentId?: string | null;
  /** Webmaster / client : établissements sélectionnables pour un nouveau fil. */
  establishments?: { id: string; name: string }[];
  /** Salon : membres de l’équipe joignables (comptes liés). */
  staffOptions?: { userId: string; name: string }[];
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  onUnreadChange?: (total: number) => void;
}

const ROLE_LABELS: Record<string, string> = {
  webmaster: 'Webmaster',
  owner: 'Propriétaire',
  manager: 'Manager',
  supervisor: 'Superviseur',
  cashier: 'Caisse',
  stylist: 'Coiffeur',
  inventory_manager: 'Stock',
  customer: 'Client',
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function conversationTitle(conv: ChatConversationDto): string {
  if (conv.subject.trim()) return conv.subject;
  const others = conv.participants
    .filter((p) => p.role !== 'webmaster')
    .map((p) => p.name);
  return others.length > 0 ? others.join(', ') : 'Conversation';
}

export function InternalChat({
  authToken,
  variant,
  currentEstablishmentId,
  establishments = [],
  staffOptions = [],
  onNotify,
  onUnreadChange,
}: InternalChatProps) {
  const [conversations, setConversations] = useState<ChatConversationDto[]>([]);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ChatConversationDto | null>(null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const messagesRef = useRef<ChatMessageDto[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newTarget, setNewTarget] = useState<string>('support');
  const [newEstablishmentId, setNewEstablishmentId] = useState<string>('');
  const [creating, setCreating] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  function applyMessages(next: ChatMessageDto[]) {
    messagesRef.current = next;
    setMessages(next);
  }

  async function loadConversations(): Promise<void> {
    if (!authToken) return;
    try {
      const res = await fetchChatConversations(authToken);
      setConversations(res.conversations);
      setConversationsLoaded(true);
      onUnreadChange?.(res.conversations.reduce((sum, c) => sum + c.unreadCount, 0));
    } catch {
      setConversationsLoaded(true);
    }
  }

  useEffect(() => {
    void loadConversations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Chargement initial du fil sélectionné puis long-polling des nouveautés.
  useEffect(() => {
    if (!authToken || !selectedId) return;
    const token = authToken;
    const conversationId = selectedId;
    let cancelled = false;

    async function run() {
      try {
        const first = await fetchChatConversationViaApi(token, conversationId);
        if (cancelled) return;
        applyMessages(first.messages);
        setSelected(first.conversation);
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? { ...c, unreadCount: 0 } : c))
        );
        onUnreadChange?.(
          conversations.reduce((sum, c) => sum + (c.id === selectedId ? 0 : c.unreadCount), 0)
        );
      } catch (err) {
        if (!cancelled) onNotify(err instanceof Error ? err.message : 'Conversation illisible', 'error');
        return;
      }

      while (!cancelled) {
        const last = messagesRef.current[messagesRef.current.length - 1];
        try {
          const res = await fetchChatConversationViaApi(token, conversationId, {
            afterTs: last?.createdAt ?? null,
            afterId: last?.id ?? null,
            waitSeconds: 15,
          });
          if (cancelled) break;
          if (res.messages.length > 0) {
            const existing = new Set(messagesRef.current.map((m) => m.id));
            const fresh = res.messages.filter((m) => !existing.has(m.id));
            if (fresh.length > 0) {
              applyMessages([...messagesRef.current, ...fresh]);
              setSelected(res.conversation);
              void loadConversations();
            }
          }
        } catch {
          await sleep(3000);
        }
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, selectedId]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!authToken || !selectedId) return;
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    try {
      const res = await postChatMessageViaApi(authToken, selectedId, body);
      setDraft('');
      if (!messagesRef.current.some((m) => m.id === res.message.id)) {
        applyMessages([...messagesRef.current, res.message]);
      }
      void loadConversations();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Envoi impossible', 'error');
    } finally {
      setSending(false);
    }
  }

  async function handleToggleStatus() {
    if (!authToken || !selected) return;
    const next = selected.status === 'OPEN' ? 'CLOSED' : 'OPEN';
    setStatusBusy(true);
    try {
      await setChatConversationStatusViaApi(authToken, selected.id, next);
      setSelected({ ...selected, status: next });
      setConversations((prev) => prev.map((c) => (c.id === selected.id ? { ...c, status: next } : c)));
      onNotify(next === 'CLOSED' ? 'Conversation fermée.' : 'Conversation rouverte.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Changement de statut impossible', 'error');
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!authToken) return;
    if (newBody.trim().length < 1) {
      onNotify('Écrivez un premier message.', 'error');
      return;
    }
    setCreating(true);
    try {
      const input: Parameters<typeof createChatConversationViaApi>[1] = {
        subject: newSubject.trim() || undefined,
        initialMessage: newBody.trim(),
      };
      if (variant === 'salon') {
        input.establishmentId = currentEstablishmentId ?? undefined;
        if (newTarget === 'support') {
          input.kind = 'support';
        } else {
          input.kind = 'direct';
          input.participantUserIds = [newTarget];
        }
      } else if (variant === 'webmaster') {
        if (!newEstablishmentId) {
          onNotify('Choisissez un établissement.', 'error');
          setCreating(false);
          return;
        }
        input.establishmentId = newEstablishmentId;
        input.kind = 'direct';
      } else {
        if (newTarget === 'webmaster') {
          input.kind = 'support';
        } else {
          if (!newEstablishmentId) {
            onNotify('Choisissez un salon.', 'error');
            setCreating(false);
            return;
          }
          input.establishmentId = newEstablishmentId;
          input.kind = 'direct';
        }
      }
      const res = await createChatConversationViaApi(authToken, input);
      setShowNew(false);
      setNewSubject('');
      setNewBody('');
      await loadConversations();
      setSelectedId(res.conversation.id);
      onNotify('Conversation ouverte.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création de conversation impossible', 'error');
    } finally {
      setCreating(false);
    }
  }

  if (!authToken) {
    return (
      <ElevatedCard interactive={false} className="p-8 text-center space-y-2">
        <MessageCircle className="w-8 h-8 mx-auto text-black" />
        <p className="text-sm font-medium">Messagerie interne</p>
        <p className="text-xs text-black">
          Connectez-vous avec votre compte pour discuter avec l’équipe HairyCut (Webmaster, salon ou vos interlocuteurs).
        </p>
      </ElevatedCard>
    );
  }

  const isClosed = selected?.status === 'CLOSED';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4 items-start">
      <ElevatedCard interactive={false} className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Conversations</h3>
          <MotionButton variant="secondary" size="sm" onClick={() => setShowNew((v) => !v)}>
            <Plus className="w-3.5 h-3.5" />
            Nouveau fil
          </MotionButton>
        </div>

        {showNew && (
          <form onSubmit={handleCreate} className="space-y-2 p-3 rounded-xl bg-white dark:bg-black">
            {variant === 'salon' && (
              <div>
                <label className={LABEL_CLASS}>Destinataire</label>
                <select value={newTarget} onChange={(e) => setNewTarget(e.target.value)} className={INPUT_CLASS}>
                  <option value="support">Webmaster HairyCut (support)</option>
                  {staffOptions.map((s) => (
                    <option key={s.userId} value={s.userId}>
                      {s.name} (équipe)
                    </option>
                  ))}
                </select>
              </div>
            )}
            {variant === 'webmaster' && (
              <div>
                <label className={LABEL_CLASS}>Établissement</label>
                <select
                  value={newEstablishmentId}
                  onChange={(e) => setNewEstablishmentId(e.target.value)}
                  required
                  className={INPUT_CLASS}
                >
                  <option value="">Choisir un salon…</option>
                  {establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {variant === 'customer' && (
              <>
                <div>
                  <label className={LABEL_CLASS}>Destinataire</label>
                  <select value={newTarget} onChange={(e) => setNewTarget(e.target.value)} className={INPUT_CLASS}>
                    <option value="webmaster">Webmaster HairyCut (support)</option>
                    <option value="salon">Un salon partenaire</option>
                  </select>
                </div>
                {newTarget === 'salon' && (
                  <div>
                    <label className={LABEL_CLASS}>Salon</label>
                    <select
                      value={newEstablishmentId}
                      onChange={(e) => setNewEstablishmentId(e.target.value)}
                      required
                      className={INPUT_CLASS}
                    >
                      <option value="">Choisir un salon…</option>
                      {establishments.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}
            <div>
              <label className={LABEL_CLASS}>Sujet (optionnel)</label>
              <input
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                placeholder="Ex. Question facturation"
                maxLength={200}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Premier message</label>
              <textarea
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                rows={3}
                required
                placeholder="Bonjour…"
                className={INPUT_CLASS}
              />
            </div>
            <MotionButton type="submit" variant="accent" size="sm" className="w-full" disabled={creating}>
              {creating ? 'Ouverture…' : 'Ouvrir la conversation'}
            </MotionButton>
          </form>
        )}

        <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-0.5">
          {conversationsLoaded && conversations.length === 0 && (
            <p className="text-xs text-black py-4 text-center">
              Aucune conversation pour le moment. Ouvrez un premier fil ci-dessus.
            </p>
          )}
          {conversations.map((conv) => {
            const active = conv.id === selectedId;
            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => {
                  setSelectedId(conv.id);
                  setSelected(conv);
                  applyMessages([]);
                }}
                className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'border-black dark:border-white bg-white dark:bg-black'
                    : 'border-transparent hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold truncate">{conversationTitle(conv)}</p>
                  {conv.unreadCount > 0 && (
                    <span className="shrink-0 min-w-5 h-5 px-1 rounded-full bg-black text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center">
                      {conv.unreadCount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-black truncate">
                  {conv.kind === 'support' ? 'Support Webmaster' : 'Conversation directe'}
                  {conv.status === 'CLOSED' ? ' · fermée' : ''}
                  {conv.lastMessage ? ` · ${conv.lastMessage.createdAt ? formatDateTimeFr(conv.lastMessage.createdAt) : ''}` : ''}
                </p>
                <p className="text-xs text-black dark:text-white truncate">
                  {conv.lastMessage
                    ? `${conv.lastMessage.senderName} : ${conv.lastMessage.body}`
                    : 'Aucun message pour le moment'}
                </p>
              </button>
            );
          })}
        </div>
      </ElevatedCard>

      <ElevatedCard interactive={false} className="p-4 flex flex-col min-h-[480px]">
        {!selected ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-16">
            <MessageCircle className="w-8 h-8 text-black" />
            <p className="text-sm font-medium">Sélectionnez une conversation</p>
            <p className="text-xs text-black max-w-sm">
              Les conversations sont synchronisées en temps réel avec l’équipe HairyCut, votre salon et vos clients.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-black dark:border-white">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    setSelected(null);
                    applyMessages([]);
                  }}
                  className="lg:hidden cursor-pointer text-black dark:text-white"
                  aria-label="Retour aux conversations"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{conversationTitle(selected)}</p>
                  <p className="text-[11px] text-black truncate">
                    {selected.participants.map((p) => `${p.name} (${ROLE_LABELS[p.role] ?? p.role})`).join(' · ')}
                    {selected.status === 'CLOSED' ? ' · fermée' : ''}
                  </p>
                </div>
              </div>
              <MotionButton variant="ghost" size="sm" disabled={statusBusy} onClick={() => void handleToggleStatus()}>
                {statusBusy ? '…' : isClosed ? 'Rouvrir' : 'Fermer'}
              </MotionButton>
            </div>

            <div ref={scrollRef} className="flex-1 overflow-y-auto py-3 space-y-2.5 max-h-[460px] min-h-[280px] pr-1">
              {messages.length === 0 && (
                <p className="text-xs text-black text-center py-8">Aucun message pour le moment.</p>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 ${
                      m.mine
                        ? 'bg-black text-white dark:bg-white dark:text-black rounded-br-md'
                        : 'bg-white dark:bg-black rounded-bl-md'
                    }`}
                  >
                    {!m.mine && (
                      <p className="text-[11px] font-bold mb-0.5">
                        {m.senderName} <span className="font-normal opacity-70">({ROLE_LABELS[m.senderRole] ?? m.senderRole})</span>
                      </p>
                    )}
                    <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
                    <p className={`text-[10px] mt-1 ${m.mine ? 'opacity-70 text-right' : 'text-black'}`}>
                      {formatDateTimeFr(m.createdAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {isClosed ? (
              <div className="pt-3 border-t border-black dark:border-white flex items-center justify-between gap-2">
                <p className="text-xs text-black">Conversation fermée — rouvrez-la pour continuer.</p>
                <MotionButton variant="accent" size="sm" disabled={statusBusy} onClick={() => void handleToggleStatus()}>
                  Rouvrir
                </MotionButton>
              </div>
            ) : (
              <form onSubmit={handleSend} className="pt-3 border-t border-black dark:border-white flex items-end gap-2">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend(e);
                    }
                  }}
                  rows={2}
                  placeholder="Écrivez votre message… (Entrée pour envoyer)"
                  className={`${INPUT_CLASS} flex-1 resize-none`}
                />
                <MotionButton type="submit" variant="accent" size="sm" disabled={sending || !draft.trim()}>
                  <Send className="w-3.5 h-3.5" />
                  {sending ? '…' : 'Envoyer'}
                </MotionButton>
              </form>
            )}
          </>
        )}
      </ElevatedCard>
    </div>
  );
}
