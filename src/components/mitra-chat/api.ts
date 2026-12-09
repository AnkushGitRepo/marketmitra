import type { UIMessage } from 'ai';
import type { AvailableProviderGroup } from '@/lib/ai/modelRouterLogic';
import type { AttachmentKind } from '@/lib/mitra-chat/attachments';
import type { FeedbackRating, FeedbackTag } from '@/lib/mitra-harness/types';
import type { MitraSkillView, SkillCategory } from '@/lib/mitra-skills/skillFormat';

export interface MessageFeedbackDto {
  readonly id: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly rating: FeedbackRating;
  readonly tags: readonly FeedbackTag[];
  readonly note: string | null;
  readonly updatedAt: string;
}

export interface ConversationDto {
  readonly id: string;
  readonly title: string;
  readonly titleSource: 'auto' | 'generated' | 'user';
  readonly messageCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface UploadedFile {
  readonly id: string;
  readonly url: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly kind: AttachmentKind;
  readonly size: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('Network error. Check your connection and try again.', 0);
  }
  const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; error?: string } | null;
  if (!res.ok || !json?.success) throw new ApiError(json?.error ?? 'Something went wrong. Please try again.', res.status);
  return json.data as T;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const mitraApi = {
  models: () => request<{ hasKeys: boolean; groups: AvailableProviderGroup[] }>('/api/mitra/models'),
  skills: () => request<MitraSkillView[]>('/api/mitra/skills'),
  createSkill: (payload: {
    name: string;
    description: string;
    slashCommand?: string | null;
    category?: SkillCategory;
    markdownBody: string;
  }) => request<MitraSkillView>('/api/mitra/skills', jsonInit('POST', payload)),
  importSkillMarkdown: (markdown: string) =>
    request<MitraSkillView>('/api/mitra/skills', jsonInit('POST', { markdown })),
  updateSkill: (
    name: string,
    patch: {
      description?: string;
      slashCommand?: string | null;
      category?: SkillCategory;
      markdownBody?: string;
      enabled?: boolean;
      changeSummary?: string;
    }
  ) => request<MitraSkillView>(`/api/mitra/skills/${encodeURIComponent(name)}`, jsonInit('PATCH', patch)),
  rollbackSkill: (name: string, version?: number) =>
    request<MitraSkillView>(
      `/api/mitra/skills/${encodeURIComponent(name)}/rollback`,
      jsonInit('POST', version !== undefined ? { version } : {})
    ),
  deleteSkill: (name: string) =>
    request<{ name: string }>(`/api/mitra/skills/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  list: (q?: string) => request<ConversationDto[]>(`/api/mitra/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  create: (title?: string) => request<ConversationDto>('/api/mitra/conversations', jsonInit('POST', title ? { title } : {})),
  get: (id: string) =>
    request<{ conversation: ConversationDto; messages: UIMessage[]; feedback?: MessageFeedbackDto[] }>(`/api/mitra/conversations/${id}`),
  rename: (id: string, title: string) => request<ConversationDto>(`/api/mitra/conversations/${id}`, jsonInit('PATCH', { title })),
  generateTitle: (id: string) => request<ConversationDto>(`/api/mitra/conversations/${id}/title`, { method: 'POST' }),
  remove: (id: string) => request<{ removed: boolean }>(`/api/mitra/conversations/${id}`, { method: 'DELETE' }),
  sendFeedback: (
    conversationId: string,
    payload: { messageId: string; rating: FeedbackRating; tags?: readonly FeedbackTag[]; note?: string }
  ) => request<MessageFeedbackDto>(`/api/mitra/conversations/${conversationId}/feedback`, jsonInit('POST', payload)),
  upload: (conversationId: string, file: File) => {
    const form = new FormData();
    form.set('file', file);
    form.set('conversationId', conversationId);
    return request<UploadedFile>('/api/mitra/files', { method: 'POST', body: form });
  },
  removeFile: (id: string) => request<{ removed: boolean }>(`/api/mitra/files/${id}`, { method: 'DELETE' }),
};

/** Maps a failed chat request to a message the user can act on. */
export function chatErrorMessage(error: Error): { text: string; needsKey: boolean } {
  let body: { error?: string; hint?: string } | null = null;
  try {
    body = JSON.parse(error.message);
  } catch {
    body = null;
  }
  if (body?.error === 'no_ai_key') return { text: 'Add your AI provider key in Settings to chat with Mitra.', needsKey: true };
  if (body?.error === 'attachment_unsupported' && body.hint) return { text: body.hint, needsKey: false };
  if (body?.error) return { text: body.error, needsKey: false };
  return { text: 'Mitra could not answer just now. Try again in a moment.', needsKey: false };
}
