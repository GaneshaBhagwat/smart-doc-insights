import { Injectable, effect, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';

const STORAGE_KEY = 'smart_doc_insights_selected_document';

/** Holds the latest uploaded / actively selected PDF filename, scoped per user. */
@Injectable({ providedIn: 'root' })
export class DocumentContextService {
  private readonly auth = inject(AuthService);

  readonly selectedDocument = signal<string | null>(this.readStoredFilename());

  constructor() {
    let lastUserId = this.auth.currentUser()?.id ?? null;
    effect(() => {
      const currentUserId = this.auth.currentUser()?.id ?? null;
      if (currentUserId !== lastUserId) {
        lastUserId = currentUserId;
        this.selectedDocument.set(this.readStoredFilename());
      }
    });
  }

  setSelectedDocument(filename: string | null): void {
    const normalized = filename?.trim() || null;
    this.selectedDocument.set(normalized);
    this.writeStoredFilename(normalized);
  }

  clearSelectedDocument(): void {
    this.selectedDocument.set(null);
    this.writeStoredFilename(null);
  }

  private storageKey(): string {
    const userId = this.auth.currentUser()?.id;
    return userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY;
  }

  private readStoredFilename(): string | null {
    try {
      if (typeof sessionStorage === 'undefined') {
        return null;
      }
      const value = sessionStorage.getItem(this.storageKey())?.trim();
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
      const key = this.storageKey();
      if (filename) {
        sessionStorage.setItem(key, filename);
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors (e.g. privacy mode / disabled storage)
    }
  }
}
