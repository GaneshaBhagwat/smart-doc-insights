import { Injectable, computed, signal } from '@angular/core';
import { AskSourceReference } from './ask.service';

export const CHAT_HISTORY_STORAGE_KEY = 'smart_doc_insights_chat_history';
const ACTIVE_CONVERSATION_STORAGE_KEY = 'smart_doc_insights_active_conversation_id';

export interface ChatHistoryMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sourcePages?: number[];
  sourceFiles?: string[];
  sources?: AskSourceReference[];
  isError?: boolean;
}

export interface ChatConversation {
  id: string;
  title: string;
  documentSource: string | null;
  createdAt: string;
  updatedAt: string;
  messages: ChatHistoryMessage[];
}

@Injectable({ providedIn: 'root' })
export class ChatHistoryService {
  readonly conversations = signal<ChatConversation[]>(this.readStoredConversations());
  readonly activeConversationId = signal<string | null>(this.readActiveConversationId());

  readonly totalConversations = computed(() => this.conversations().length);
  readonly totalMessages = computed(() =>
    this.conversations().reduce((sum, conv) => sum + conv.messages.length, 0)
  );

  createConversation(documentSource: string | null, firstQuestion: string): ChatConversation {
    const now = new Date().toISOString();
    const trimmedTitle = firstQuestion.trim();
    const title =
      trimmedTitle.length > 72 ? `${trimmedTitle.slice(0, 69)}...` : trimmedTitle || 'New conversation';

    const conversation: ChatConversation = {
      id: this.generateId(),
      title,
      documentSource: documentSource?.trim() || null,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };

    this.conversations.update((list) => [conversation, ...list]);
    this.persistConversations();
    this.setActiveConversation(conversation.id);
    return conversation;
  }

  saveMessage(conversationId: string, message: ChatHistoryMessage): void {
    if (message.isError) {
      return;
    }

    const now = new Date().toISOString();
    let updated = false;

    this.conversations.update((list) =>
      list.map((conv) => {
        if (conv.id !== conversationId) {
          return conv;
        }
        const alreadyExists = conv.messages.some((m) => m.id === message.id);
        if (alreadyExists) {
          return conv;
        }
        updated = true;
        return {
          ...conv,
          updatedAt: now,
          messages: [...conv.messages, { ...message }],
        };
      })
    );

    if (updated) {
      this.sortAndPersist();
    }
  }

  saveExchange(
    conversationId: string,
    userMessage: ChatHistoryMessage,
    assistantMessage: ChatHistoryMessage
  ): void {
    if (userMessage.isError || assistantMessage.isError) {
      return;
    }

    const now = new Date().toISOString();
    let updated = false;

    this.conversations.update((list) =>
      list.map((conv) => {
        if (conv.id !== conversationId) {
          return conv;
        }
        const existingIds = new Set(conv.messages.map((m) => m.id));
        const toAdd: ChatHistoryMessage[] = [];
        if (!existingIds.has(userMessage.id)) {
          toAdd.push({ ...userMessage });
        }
        if (!existingIds.has(assistantMessage.id)) {
          toAdd.push({ ...assistantMessage });
        }
        if (toAdd.length === 0) {
          return conv;
        }
        updated = true;
        return {
          ...conv,
          updatedAt: now,
          messages: [...conv.messages, ...toAdd],
        };
      })
    );

    if (updated) {
      this.sortAndPersist();
    }
  }

  getConversationById(id: string): ChatConversation | null {
    return this.conversations().find((conv) => conv.id === id) ?? null;
  }

  setActiveConversation(id: string | null): void {
    const normalized = id?.trim() || null;
    this.activeConversationId.set(normalized);
    this.writeActiveConversationId(normalized);
  }

  deleteConversation(id: string): void {
    this.conversations.update((list) => list.filter((conv) => conv.id !== id));
    this.persistConversations();

    if (this.activeConversationId() === id) {
      this.setActiveConversation(null);
    }
  }

  clearAllHistory(): void {
    this.conversations.set([]);
    this.persistConversations();
    this.setActiveConversation(null);
  }

  private sortAndPersist(): void {
    this.conversations.update((list) =>
      [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    );
    this.persistConversations();
  }

  private generateId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  private readStoredConversations(): ChatConversation[] {
    try {
      if (typeof localStorage === 'undefined') {
        return [];
      }
      const raw = localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
      if (!raw) {
        return [];
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }

      const valid: ChatConversation[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') {
          continue;
        }
        const c = item as Partial<ChatConversation>;
        if (
          typeof c.id !== 'string' ||
          typeof c.title !== 'string' ||
          typeof c.createdAt !== 'string' ||
          typeof c.updatedAt !== 'string' ||
          !Array.isArray(c.messages)
        ) {
          continue;
        }
        const messages = c.messages.filter(
          (m): m is ChatHistoryMessage =>
            Boolean(m) &&
            typeof m === 'object' &&
            typeof m.id === 'number' &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            typeof m.timestamp === 'string' &&
            !m.isError
        );
        valid.push({
          id: c.id,
          title: c.title,
          documentSource: typeof c.documentSource === 'string' ? c.documentSource : null,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          messages,
        });
      }

      return valid.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return [];
    }
  }

  private persistConversations(): void {
    try {
      if (typeof localStorage === 'undefined') {
        return;
      }
      localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(this.conversations()));
    } catch {
      // Ignore storage quota or privacy-mode errors
    }
  }

  private readActiveConversationId(): string | null {
    try {
      if (typeof sessionStorage === 'undefined') {
        return null;
      }
      const val = sessionStorage.getItem(ACTIVE_CONVERSATION_STORAGE_KEY)?.trim();
      return val || null;
    } catch {
      return null;
    }
  }

  private writeActiveConversationId(id: string | null): void {
    try {
      if (typeof sessionStorage === 'undefined') {
        return;
      }
      if (id) {
        sessionStorage.setItem(ACTIVE_CONVERSATION_STORAGE_KEY, id);
      } else {
        sessionStorage.removeItem(ACTIVE_CONVERSATION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
}
