import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import {
  DocumentDetailsResponse,
  DocumentSummary,
  DocumentsService,
} from '../../services/documents.service';

@Component({
  selector: 'app-documents',
  imports: [FormsModule, RouterLink],
  templateUrl: './documents.html',
  styleUrl: './documents.css',
})
export class Documents implements OnInit {
  private readonly documentsService = inject(DocumentsService);
  private readonly documentContext = inject(DocumentContextService);
  private readonly chatHistory = inject(ChatHistoryService);
  private readonly router = inject(Router);

  protected readonly documents = signal<DocumentSummary[]>([]);
  protected readonly totalDocuments = signal(0);
  protected readonly totalPages = signal(0);
  protected readonly searchQuery = signal('');

  protected readonly isLoading = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly successMessage = signal<string | null>(null);

  protected readonly activeDetails = signal<DocumentDetailsResponse | null>(null);
  protected readonly isLoadingDetails = signal(false);
  protected readonly detailsOpen = signal(false);

  protected readonly deleteTarget = signal<DocumentSummary | null>(null);
  protected readonly isDeleting = signal(false);

  protected readonly filteredDocuments = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) {
      return this.documents();
    }
    return this.documents().filter((doc) => doc.filename.toLowerCase().includes(query));
  });

  ngOnInit(): void {
    this.loadDocuments();
  }

  protected loadDocuments(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.documentsService
      .listDocuments()
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (res) => {
          this.documents.set(res.documents ?? []);
          this.totalDocuments.set(res.total_documents ?? res.documents.length);
          this.totalPages.set(res.total_pages ?? 0);
        },
        error: (err: unknown) => {
          this.errorMessage.set(this.documentsService.getErrorMessage(err));
        },
      });
  }

  protected openDetails(doc: DocumentSummary): void {
    this.detailsOpen.set(true);
    this.isLoadingDetails.set(true);
    this.activeDetails.set(null);
    this.errorMessage.set(null);

    this.documentsService
      .getDocumentDetails(doc.filename)
      .pipe(finalize(() => this.isLoadingDetails.set(false)))
      .subscribe({
        next: (details) => this.activeDetails.set(details),
        error: (err: unknown) => {
          this.detailsOpen.set(false);
          this.errorMessage.set(this.documentsService.getErrorMessage(err));
        },
      });
  }

  protected closeDetails(): void {
    this.detailsOpen.set(false);
    this.activeDetails.set(null);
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

  protected confirmDelete(doc: DocumentSummary): void {
    this.successMessage.set(null);
    this.errorMessage.set(null);
    this.deleteTarget.set(doc);
  }

  protected cancelDelete(): void {
    if (!this.isDeleting()) {
      this.deleteTarget.set(null);
    }
  }

  protected executeDelete(): void {
    const target = this.deleteTarget();
    if (!target || this.isDeleting()) {
      return;
    }

    this.isDeleting.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);

    this.documentsService
      .deleteDocument(target.filename)
      .pipe(finalize(() => this.isDeleting.set(false)))
      .subscribe({
        next: (res) => {
          if (this.documentContext.selectedDocument() === target.filename) {
            this.documentContext.clearSelectedDocument();
          }
          if (this.activeDetails()?.filename === target.filename) {
            this.closeDetails();
          }
          this.deleteTarget.set(null);
          this.successMessage.set(
            `Deleted "${res.filename}" (${res.deleted_chunks} chunks removed${res.file_deleted ? ', PDF file removed' : ''}).`
          );
          this.loadDocuments();
        },
        error: (err: unknown) => {
          this.deleteTarget.set(null);
          this.errorMessage.set(this.documentsService.getErrorMessage(err));
        },
      });
  }

  protected dismissMessages(): void {
    this.errorMessage.set(null);
    this.successMessage.set(null);
  }

  protected formatBytes(bytes: number | null): string {
    if (bytes === null || bytes === undefined) {
      return '—';
    }
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  protected formatDate(iso: string | null): string {
    if (!iso) {
      return 'Not available';
    }
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
  }
}
