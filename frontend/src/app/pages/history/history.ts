import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ChatConversation, ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';

@Component({
  selector: 'app-history',
  imports: [FormsModule, RouterLink],
  templateUrl: './history.html',
  styleUrl: './history.css',
})
export class History {
  private readonly chatHistory = inject(ChatHistoryService);
  private readonly documentContext = inject(DocumentContextService);
  private readonly router = inject(Router);

  protected readonly searchQuery = signal('');
  protected readonly deleteTarget = signal<ChatConversation | null>(null);
  protected readonly confirmClearAllOpen = signal(false);
  protected readonly statusMessage = signal<string | null>(null);

  protected readonly conversations = this.chatHistory.conversations;
  protected readonly totalConversations = this.chatHistory.totalConversations;
  protected readonly totalMessages = this.chatHistory.totalMessages;

  protected readonly filteredConversations = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const list = this.conversations();
    if (!query) {
      return list;
    }

    return list.filter((conv) => {
      if (conv.title.toLowerCase().includes(query)) {
        return true;
      }
      if (conv.documentSource?.toLowerCase().includes(query)) {
        return true;
      }
      return conv.messages.some((m) => m.content.toLowerCase().includes(query));
    });
  });

  protected reopenConversation(conv: ChatConversation): void {
    this.chatHistory.setActiveConversation(conv.id);
    if (conv.documentSource) {
      this.documentContext.setSelectedDocument(conv.documentSource);
    } else {
      this.documentContext.clearSelectedDocument();
    }
    void this.router.navigate(['/assistant']);
  }

  protected confirmDelete(conv: ChatConversation): void {
    this.statusMessage.set(null);
    this.deleteTarget.set(conv);
  }

  protected cancelDelete(): void {
    this.deleteTarget.set(null);
  }

  protected executeDelete(): void {
    const target = this.deleteTarget();
    if (!target) {
      return;
    }
    this.chatHistory.deleteConversation(target.id);
    this.deleteTarget.set(null);
    this.statusMessage.set(`Deleted conversation "${target.title}".`);
  }

  protected openClearAllConfirm(): void {
    if (this.totalConversations() === 0) {
      return;
    }
    this.statusMessage.set(null);
    this.confirmClearAllOpen.set(true);
  }

  protected cancelClearAll(): void {
    this.confirmClearAllOpen.set(false);
  }

  protected executeClearAll(): void {
    this.chatHistory.clearAllHistory();
    this.confirmClearAllOpen.set(false);
    this.searchQuery.set('');
    this.statusMessage.set('All chat history has been cleared.');
  }

  protected dismissStatus(): void {
    this.statusMessage.set(null);
  }

  protected getPreview(conv: ChatConversation): string {
    const lastAssistant = [...conv.messages].reverse().find((m) => m.role === 'assistant');
    const text = lastAssistant?.content ?? conv.messages[0]?.content ?? '';
    return text.length > 160 ? `${text.slice(0, 157)}...` : text;
  }

  protected formatDateTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return iso;
    }
    return d.toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
