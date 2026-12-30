export const ADMIN_SUPPORT_PREVIEW_KEY = 'admin-support-preview-v1';

type PreviewMessage = {
  id: string; role: string; at: string; text: string;
  deleted?: boolean; hiddenFor?: string[]; read?: boolean; delivered?: boolean; pinned?: boolean; edited?: boolean;
  attachment?: { type: string };
};
type Conversation = {
  id: string; email: string; name: string; status: string; presence?: Record<string, number>; messages: PreviewMessage[]; unreadCount?: number;
};

export function clearAdminSupportPreview() {
  try { sessionStorage.removeItem(ADMIN_SUPPORT_PREVIEW_KEY); } catch {}
}

export function saveAdminSupportPreview(owner: string, chats: Conversation[]) {
  if (!owner) return;
  try {
    // Cache the contact list only. Message text must reflect deletions made in other sessions.
    const preview = chats.map(({ id, email, name, status, presence, unreadCount }) => ({
      id, email, name, status, presence: { adminArchived: presence?.adminArchived || 0 }, unreadCount,
      messages: [],
    }));
    sessionStorage.setItem(ADMIN_SUPPORT_PREVIEW_KEY, JSON.stringify({ owner, chats: preview }));
  } catch { clearAdminSupportPreview(); }
}

type StoredChat = Omit<Conversation, 'messages'> & { messages: Omit<PreviewMessage, 'attachment'>[] };

export function readAdminSupportPreview(owner: string): StoredChat[] | undefined {
  if (!owner) return;
  try {
    const raw = sessionStorage.getItem(ADMIN_SUPPORT_PREVIEW_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.owner !== owner) { clearAdminSupportPreview(); return; }
    if (Array.isArray(saved.chats) && saved.chats.some((chat: StoredChat) => chat?.messages?.length)) {
      clearAdminSupportPreview();
      return;
    }
    if (Array.isArray(saved.chats) && saved.chats.every((c: StoredChat) =>
      typeof c?.email === 'string' && typeof c.name === 'string' && Array.isArray(c.messages) &&
      c.messages.every(m => typeof m?.text === 'string'))) return saved.chats;
  } catch { clearAdminSupportPreview(); }
}
