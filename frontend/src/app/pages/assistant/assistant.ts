import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { AskService, AskSourceReference } from '../../services/ask.service';
import { ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import { DocumentSummary, DocumentsService } from '../../services/documents.service';

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sourcePages?: number[];
  sourceFiles?: string[];
  sources?: AskSourceReference[];
  isError?: boolean;
}

@Component({
  selector: 'app-assistant',
  imports: [FormsModule, RouterLink],
  templateUrl: './assistant.html',
  styleUrl: './assistant.css',
})
export class Assistant implements OnInit, OnDestroy {
  private readonly askService = inject(AskService);
  private readonly chatHistory = inject(ChatHistoryService);
  private readonly documentContext = inject(DocumentContextService);
  private readonly documentsService = inject(DocumentsService);

  @ViewChild('messagesEnd') private messagesEnd?: ElementRef<HTMLDivElement>;

  private nextId = 1;
  private askSubscription: Subscription | null = null;
  private requestSeq = 0;

  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly question = signal('');
  protected readonly sourceFilter = signal(this.documentContext.selectedDocument() ?? '');
  protected readonly isLoading = signal(false);
  protected readonly validationError = signal<string | null>(null);

  protected readonly availableDocuments = signal<DocumentSummary[]>([]);
  protected readonly isLoadingDocs = signal(false);
  protected readonly docsError = signal<string | null>(null);

  protected readonly activeMessageId = signal<number | null>(null);
  protected readonly highlightedEvidenceIndex = signal<number | null>(null);

  protected readonly suggestedQuestions: string[] = [
    'Summarize the key points in this document.',
    'What are the most important dates, numbers, or deadlines mentioned?',
    'List the main sections or topics covered.',
    'Are there any action items, requirements, or conclusions?',
  ];

  protected readonly evidenceSources = computed<AskSourceReference[]>(() => {
    const msgs = this.messages();
    const activeId = this.activeMessageId();
    const target =
      (activeId !== null ? msgs.find((m) => m.id === activeId && m.role === 'assistant') : null) ??
      [...msgs].reverse().find((m) => m.role === 'assistant' && !m.isError && (m.sources?.length ?? 0) > 0);
    return target?.sources ?? [];
  });

  ngOnInit(): void {
    this.loadDocuments();

    const activeId = this.chatHistory.activeConversationId();
    if (!activeId) {
      return;
    }

    const existing = this.chatHistory.getConversationById(activeId);
    if (!existing) {
      this.chatHistory.setActiveConversation(null);
      return;
    }

    const currentSelected = this.documentContext.selectedDocument();
    if (currentSelected && currentSelected !== existing.documentSource) {
      // A different document was explicitly selected (e.g. via Upload or My Documents -> Ask AI).
      // Detach the stale conversation without overwriting the newly selected document.
      this.chatHistory.setActiveConversation(null);
      this.sourceFilter.set(currentSelected);
      return;
    }

    // Restore complete conversation without duplicating messages (safe for old entries without sources)
    this.messages.set(existing.messages.map((m) => ({ ...m })));
    const maxId = existing.messages.reduce((max, m) => Math.max(max, m.id), 0);
    this.nextId = maxId + 1;

    const lastWithSources = [...existing.messages]
      .reverse()
      .find((m) => m.role === 'assistant' && !m.isError && (m.sources?.length ?? 0) > 0);
    this.activeMessageId.set(lastWithSources?.id ?? null);

    if (existing.documentSource) {
      this.sourceFilter.set(existing.documentSource);
      this.documentContext.setSelectedDocument(existing.documentSource);
    }
  }

  ngOnDestroy(): void {
    this.cancelInFlightRequest();
  }

  protected loadDocuments(): void {
    this.isLoadingDocs.set(true);
    this.docsError.set(null);

    this.documentsService
      .listDocuments()
      .pipe(finalize(() => this.isLoadingDocs.set(false)))
      .subscribe({
        next: (res) => this.availableDocuments.set(res.documents ?? []),
        error: () => this.docsError.set('Could not load document list.'),
      });
  }

  protected onEnterKey(event: Event): void {
    const keyEvent = event as KeyboardEvent;
    if (!keyEvent.shiftKey) {
      keyEvent.preventDefault();
      this.sendMessage();
    }
  }

  protected useSuggestion(text: string): void {
    if (this.isLoading()) {
      return;
    }
    this.question.set(text);
    this.validationError.set(null);
    this.sendMessage();
  }

  protected onSourceFilterChange(value: string): void {
    const normalized = (value ?? '').trim();
    const previous = this.sourceFilter().trim();

    this.sourceFilter.set(normalized);
    this.documentContext.setSelectedDocument(normalized || null);

    if (normalized !== previous) {
      this.startFreshConversation();
    }
  }

  protected clearSourceFilter(): void {
    this.sourceFilter.set('');
    this.documentContext.clearSelectedDocument();
    this.startFreshConversation();
  }

  protected clearConversation(): void {
    this.cancelInFlightRequest();
    this.messages.set([]);
    this.activeMessageId.set(null);
    this.highlightedEvidenceIndex.set(null);
    this.validationError.set(null);
    this.chatHistory.setActiveConversation(null);
  }

  protected selectSourceChip(messageId: number, sourceIndex: number): void {
    this.activeMessageId.set(messageId);
    this.highlightedEvidenceIndex.set(sourceIndex);

    setTimeout(() => {
      const el = document.getElementById(`evidence-card-${sourceIndex}`);
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, 0);
  }

  protected sendMessage(): void {
    if (this.isLoading()) {
      return;
    }

    const trimmed = this.question().trim();
    if (!trimmed) {
      this.validationError.set('Please enter a question before sending.');
      return;
    }

    this.validationError.set(null);
    const activeSource = this.documentContext.selectedDocument();

    const userMessage: ChatMessage = {
      id: this.nextId++,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };

    const greetingReply = this.getGreetingReply(trimmed);
    if (greetingReply) {
      this.appendMessage(userMessage);
      this.question.set('');
      this.highlightedEvidenceIndex.set(null);
      const replyMsg: ChatMessage = {
        id: this.nextId++,
        role: 'assistant',
        content: greetingReply,
        timestamp: new Date().toISOString(),
      };
      this.appendMessage(replyMsg);
      this.saveLocalExchange(activeSource, trimmed, userMessage, replyMsg);
      return;
    }

    const pageCountReply = this.getPageCountReply(trimmed, activeSource);
    if (pageCountReply) {
      this.appendMessage(userMessage);
      this.question.set('');
      this.highlightedEvidenceIndex.set(null);
      const replyMsg: ChatMessage = {
        id: this.nextId++,
        role: 'assistant',
        content: pageCountReply,
        timestamp: new Date().toISOString(),
      };
      this.appendMessage(replyMsg);
      this.saveLocalExchange(activeSource, trimmed, userMessage, replyMsg);
      return;
    }

    const currentSeq = ++this.requestSeq;
    this.appendMessage(userMessage);

    this.question.set('');
    this.isLoading.set(true);
    this.highlightedEvidenceIndex.set(null);

    this.askSubscription = this.askService
      .askQuestion(trimmed, activeSource)
      .pipe(
        finalize(() => {
          if (this.requestSeq === currentSeq) {
            this.isLoading.set(false);
            this.askSubscription = null;
            this.scrollToBottom();
          }
        })
      )
      .subscribe({
        next: (response) => {
          if (this.requestSeq !== currentSeq) {
            return;
          }

          const sources = response.sources ?? [];
          const sourceFiles = Array.from(
            new Set(sources.map((s) => s.source).filter((name) => Boolean(name)))
          );

          const assistantMessage: ChatMessage = {
            id: this.nextId++,
            role: 'assistant',
            content: response.answer,
            timestamp: new Date().toISOString(),
            sourcePages: response.source_pages ?? [],
            sourceFiles,
            sources,
          };
          this.appendMessage(assistantMessage);
          this.activeMessageId.set(sources.length > 0 ? assistantMessage.id : null);

          let conversationId = this.chatHistory.activeConversationId();
          if (!conversationId || !this.chatHistory.getConversationById(conversationId)) {
            conversationId = this.chatHistory.createConversation(activeSource, trimmed).id;
          }
          this.chatHistory.saveExchange(conversationId, userMessage, assistantMessage);
        },
        error: (err: unknown) => {
          if (this.requestSeq !== currentSeq) {
            return;
          }

          this.appendMessage({
            id: this.nextId++,
            role: 'assistant',
            content: this.askService.getErrorMessage(err),
            timestamp: new Date().toISOString(),
            isError: true,
          });
        },
      });
  }

  protected formatMessageTime(timestamp: string): string {
    const d = new Date(timestamp);
    if (Number.isNaN(d.getTime())) {
      return timestamp;
    }
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  protected isNotFoundAnswer(text: string): boolean {
    return /\b(could not find|not found|not mentioned|no mention|not present in the (?:context|document)|isn't in the (?:context|document)|is not in the (?:context|document))\b/i.test(
      text
    );
  }

  protected hasSelectedInList(): boolean {
    const current = this.sourceFilter().trim();
    if (!current) {
      return true;
    }
    return this.availableDocuments().some((doc) => doc.filename === current);
  }

  private getGreetingReply(input: string): string | null {
    const cleaned = input.toLowerCase().replace(/[.!?,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (/^(ok|okk|okay|k|alright|got it|cool|great|nice|yes|yeah|no|nope)$/.test(cleaned)) {
      return 'Sounds good! Let me know if you have another question about your document.';
    }
    if (/^(thanks|thank you|thx|ty|ok thanks|okay thanks)$/.test(cleaned)) {
      return "You're welcome! Ask anytime if you need more details from your PDFs.";
    }
    if (/^(bye|goodbye)$/.test(cleaned)) {
      return 'Goodbye! Your saved conversations will be waiting in Chat History.';
    }
    if (/^(hi|hello|hey|good morning|good afternoon|good evening)$/.test(cleaned)) {
      return 'Hi! Select a PDF and ask me anything about its contents.';
    }
    return null;
  }

  private getPageCountReply(input: string, activeSource: string | null): string | null {
    if (!activeSource) {
      return null;
    }
    if (!/\b(how many pages|number of pages|page count|total pages|pages does (?:it|this) have)\b/i.test(input)) {
      return null;
    }
    const doc = this.availableDocuments().find((d) => d.filename === activeSource);
    if (!doc || typeof doc.pages !== 'number') {
      return null;
    }
    const unit = doc.pages === 1 ? 'page' : 'pages';
    return `"${doc.filename}" has ${doc.pages} ${unit}.`;
  }

  private saveLocalExchange(
    activeSource: string | null,
    firstQuestion: string,
    userMessage: ChatMessage,
    assistantMessage: ChatMessage
  ): void {
    let conversationId = this.chatHistory.activeConversationId();
    if (!conversationId || !this.chatHistory.getConversationById(conversationId)) {
      conversationId = this.chatHistory.createConversation(activeSource, firstQuestion).id;
    }
    this.chatHistory.saveExchange(conversationId, userMessage, assistantMessage);
  }

  private startFreshConversation(): void {
    this.cancelInFlightRequest();
    this.messages.set([]);
    this.activeMessageId.set(null);
    this.highlightedEvidenceIndex.set(null);
    this.validationError.set(null);
    this.chatHistory.setActiveConversation(null);
  }

  private cancelInFlightRequest(): void {
    this.requestSeq++;
    if (this.askSubscription) {
      this.askSubscription.unsubscribe();
      this.askSubscription = null;
    }
    this.isLoading.set(false);
  }

  private appendMessage(message: ChatMessage): void {
    this.messages.update((list) => [...list, message]);
    this.scrollToBottom();
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      this.messagesEnd?.nativeElement?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
    }, 0);
  }
}
