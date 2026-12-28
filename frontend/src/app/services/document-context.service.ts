import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'smart_doc_insights_selected_document';

/** Holds the latest uploaded / actively selected PDF filename across routes. */
@Injectable({ providedIn: 'root' })
export class DocumentContextService {
  readonly selectedDocument = signal<string | null>(this.readStoredFilename());

  setSelectedDocument(filename: string | null): void {
    const normalized = filename?.trim() || null;
    this.selectedDocument.set(normalized);
    this.writeStoredFilename(normalized);
  }

  clearSelectedDocument(): void {
    this.selectedDocument.set(null);
    this.writeStoredFilename(null);
  }

  private readStoredFilename(): string | null {
    try {
      if (typeof sessionStorage === 'undefined') {
        return null;
      }
      const value = sessionStorage.getItem(STORAGE_KEY)?.trim();
      return value ? value : null;
    } catch {
      return null;
    }
  }

  private writeStoredFilename(filename: string | null): void {
    try {
      if (typeof sessionStorage === 'undefined') {
        return;
      }
      if (filename) {
        sessionStorage.setItem(STORAGE_KEY, filename);
      } else {
        sessionStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors (e.g. privacy mode / disabled storage)
    }
  }
}
