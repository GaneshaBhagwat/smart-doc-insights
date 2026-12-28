import { HttpEventType } from '@angular/common/http';
import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import { UploadPdfResponse, UploadService } from '../../services/upload.service';

@Component({
  selector: 'app-upload',
  imports: [RouterLink],
  templateUrl: './upload.html',
  styleUrl: './upload.css',
})
export class Upload {
  private readonly uploadService = inject(UploadService);
  private readonly documentContext = inject(DocumentContextService);
  private readonly chatHistory = inject(ChatHistoryService);

  @ViewChild('fileInput') private fileInput?: ElementRef<HTMLInputElement>;

  protected readonly selectedFile = signal<File | null>(null);
  protected readonly isDragging = signal(false);
  protected readonly isUploading = signal(false);
  protected readonly uploadProgress = signal(0);
  protected readonly isProcessing = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly uploadResult = signal<UploadPdfResponse | null>(null);

  protected readonly formattedSize = computed(() => {
    const file = this.selectedFile();
    return file ? this.formatBytes(file.size) : '';
  });

  protected readonly ocrPagesLabel = computed(() => {
    const result = this.uploadResult();
    if (!result || result.ocr_pages.length === 0) {
      return 'None (native text extracted)';
    }
    const prefix = result.ocr_pages.length === 1 ? 'Page' : 'Pages';
    return `${prefix} ${result.ocr_pages.join(', ')}`;
  });

  protected readonly statusLabel = computed(() => {
    if (this.isProcessing()) {
      return 'Processing...';
    }
    return `Uploading file... ${this.uploadProgress()}%`;
  });

  protected openFilePicker(): void {
    if (this.isUploading()) {
      return;
    }
    this.fileInput?.nativeElement.click();
  }

  protected onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    if (file) {
      this.handleFile(file);
    }
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.isUploading()) {
      this.isDragging.set(true);
    }
  }

  protected onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging.set(false);

    if (this.isUploading()) {
      return;
    }

    const file = event.dataTransfer?.files?.[0] ?? null;
    if (file) {
      this.handleFile(file);
    }
  }

  protected removeFile(): void {
    if (this.isUploading()) {
      return;
    }
    this.selectedFile.set(null);
    this.errorMessage.set(null);
    this.uploadProgress.set(0);
    this.isProcessing.set(false);
    this.resetFileInput();
  }

  protected uploadFile(): void {
    const file = this.selectedFile();
    if (!file || this.isUploading()) {
      return;
    }

    this.errorMessage.set(null);
    this.uploadResult.set(null);
    this.uploadProgress.set(0);
    this.isProcessing.set(false);
    this.isUploading.set(true);

    this.uploadService
      .uploadPdf(file)
      .pipe(
        finalize(() => {
          this.isUploading.set(false);
          this.isProcessing.set(false);
        })
      )
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress) {
            if (event.total && event.total > 0) {
              const percent = Math.round((100 * event.loaded) / event.total);
              this.uploadProgress.set(Math.min(percent, 100));
              if (percent >= 100) {
                this.isProcessing.set(true);
              }
            }
          } else if (event.type === HttpEventType.Response) {
            this.uploadProgress.set(100);
            if (event.body) {
              this.uploadResult.set(event.body);
              this.documentContext.setSelectedDocument(event.body.filename);
              const activeId = this.chatHistory.activeConversationId();
              if (activeId) {
                const activeConv = this.chatHistory.getConversationById(activeId);
                if (!activeConv || activeConv.documentSource !== event.body.filename) {
                  this.chatHistory.setActiveConversation(null);
                }
              }
              this.selectedFile.set(null);
              this.resetFileInput();
            } else {
              this.errorMessage.set('Upload succeeded, but the server returned an empty response.');
            }
          }
        },
        error: (err: unknown) => {
          this.uploadProgress.set(0);
          this.errorMessage.set(this.uploadService.getErrorMessage(err));
        },
      });
  }

  protected startAnotherUpload(): void {
    this.uploadResult.set(null);
    this.errorMessage.set(null);
    this.uploadProgress.set(0);
    this.selectedFile.set(null);
    this.resetFileInput();
  }

  private handleFile(file: File): void {
    this.errorMessage.set(null);
    this.uploadResult.set(null);

    const hasPdfExtension = file.name.toLowerCase().endsWith('.pdf');
    const hasValidMime = !file.type || file.type === 'application/pdf';

    if (!hasPdfExtension || !hasValidMime) {
      this.selectedFile.set(null);
      this.resetFileInput();
      this.errorMessage.set('Only PDF files (.pdf) are allowed. Please select a valid PDF document.');
      return;
    }

    if (file.size === 0) {
      this.selectedFile.set(null);
      this.resetFileInput();
      this.errorMessage.set('The selected PDF file is empty. Please choose a non-empty PDF.');
      return;
    }

    this.selectedFile.set(file);
    this.uploadProgress.set(0);
  }

  private resetFileInput(): void {
    if (this.fileInput?.nativeElement) {
      this.fileInput.nativeElement.value = '';
    }
  }

  private formatBytes(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
}
