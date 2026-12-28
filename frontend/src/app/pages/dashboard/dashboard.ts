import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import { DocumentSummary, DocumentsService } from '../../services/documents.service';
import { SettingsService, SystemHealthResponse } from '../../services/settings.service';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Dashboard implements OnInit {
  private readonly documentsService = inject(DocumentsService);
  private readonly chatHistory = inject(ChatHistoryService);
  private readonly settingsService = inject(SettingsService);
  private readonly documentContext = inject(DocumentContextService);
  private readonly router = inject(Router);

  protected readonly documents = signal<DocumentSummary[]>([]);
  protected readonly totalDocuments = signal<number | null>(null);
  protected readonly totalPages = signal<number | null>(null);
  protected readonly isLoadingDocs = signal(true);
  protected readonly docsError = signal<string | null>(null);

  protected readonly health = signal<SystemHealthResponse | null>(null);
  protected readonly isLoadingHealth = signal(true);
  protected readonly healthError = signal<string | null>(null);

  protected readonly totalConversations = this.chatHistory.totalConversations;
  protected readonly totalMessages = this.chatHistory.totalMessages;

  protected readonly recentDocuments = computed(() => this.documents().slice(0, 5));

  protected readonly workspaceStatus = computed(() => {
    if (this.isLoadingHealth()) {
      return 'Checking...';
    }
    const h = this.health();
    if (!h || h.backend !== 'online') {
      return 'Offline';
    }
    return h.ollama.connected ? 'Online' : 'Degraded';
  });

  protected readonly workspaceHint = computed(() => {
    if (this.isLoadingHealth()) {
      return 'Checking FastAPI and Ollama status';
    }
    const h = this.health();
    if (!h || this.healthError()) {
      return 'Backend unreachable';
    }
    if (!h.ollama.connected) {
      return 'FastAPI online · Ollama unavailable';
    }
    return h.ollama.model_available
      ? `FastAPI online · ${h.ollama.model} ready`
      : `FastAPI online · ${h.ollama.model} missing`;
  });

  ngOnInit(): void {
    this.loadDashboard();
  }

  protected loadDashboard(): void {
    this.loadDocuments();
    this.loadHealth();
  }

  protected openInAssistant(doc: DocumentSummary): void {
    this.documentContext.setSelectedDocument(doc.filename);
    const activeId = this.chatHistory.activeConversationId();
    if (activeId) {
      const activeConv = this.chatHistory.getConversationById(activeId);
      if (!activeConv || activeConv.documentSource !== doc.filename) {
        this.chatHistory.setActiveConversation(null);
      }
    }
    void this.router.navigate(['/assistant']);
  }

  private loadDocuments(): void {
    this.isLoadingDocs.set(true);
    this.docsError.set(null);

    this.documentsService
      .listDocuments()
      .pipe(finalize(() => this.isLoadingDocs.set(false)))
      .subscribe({
        next: (res) => {
          this.documents.set(res.documents ?? []);
          this.totalDocuments.set(res.total_documents ?? res.documents.length);
          this.totalPages.set(res.total_pages ?? 0);
        },
        error: (err: unknown) => {
          this.documents.set([]);
          this.totalDocuments.set(null);
          this.totalPages.set(null);
          this.docsError.set(this.documentsService.getErrorMessage(err));
        },
      });
  }

  private loadHealth(): void {
    this.isLoadingHealth.set(true);
    this.healthError.set(null);

    this.settingsService
      .getHealth()
      .pipe(finalize(() => this.isLoadingHealth.set(false)))
      .subscribe({
        next: (res) => this.health.set(res),
        error: (err: unknown) => {
          this.health.set(null);
          this.healthError.set(this.settingsService.getErrorMessage(err));
        },
      });
  }
}
