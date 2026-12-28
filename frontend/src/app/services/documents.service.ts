import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL, API_ENDPOINTS } from '../core/config/api.config';

export interface DocumentSummary {
  filename: string;
  file_type: string;
  pages: number | null;
  indexed_pages: number[];
  chunks: number;
  file_size: number | null;
  last_modified: string | null;
  status: string;
}

export interface DocumentsListResponse {
  documents: DocumentSummary[];
  total_documents: number;
  total_pages: number;
}

export interface DocumentDetailsResponse extends DocumentSummary {
  preview: string;
}

export interface DeleteDocumentResponse {
  filename: string;
  deleted_chunks: number;
  file_deleted: boolean;
}

@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly http = inject(HttpClient);

  listDocuments(): Observable<DocumentsListResponse> {
    return this.http.get<DocumentsListResponse>(API_ENDPOINTS.documents);
  }

  getDocumentDetails(filename: string): Observable<DocumentDetailsResponse> {
    return this.http.get<DocumentDetailsResponse>(
      `${API_ENDPOINTS.documents}/${encodeURIComponent(filename)}`
    );
  }

  deleteDocument(filename: string): Observable<DeleteDocumentResponse> {
    return this.http.delete<DeleteDocumentResponse>(
      `${API_ENDPOINTS.documents}/${encodeURIComponent(filename)}`
    );
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return `Unable to reach the backend at ${API_BASE_URL}. Make sure FastAPI is running and open the app at http://localhost:4200.`;
      }

      const body = error.error;
      if (body && typeof body === 'object' && 'detail' in body) {
        const detail = (body as { detail?: unknown }).detail;
        if (typeof detail === 'string' && detail.trim()) {
          return detail;
        }
      }

      if (typeof body === 'string' && body.trim()) {
        return body;
      }

      return `Request failed (HTTP ${error.status}${error.statusText ? `: ${error.statusText}` : ''}).`;
    }

    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }

    return 'An unexpected error occurred while managing documents.';
  }
}
