import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL, API_ENDPOINTS } from '../core/config/api.config';

/** Matches the exact Question Pydantic model in backend/main.py. */
export interface AskRequest {
  question: string;
  source?: string | null;
}

/** Matches each item in the "sources" array returned by POST /ask. */
export interface AskSourceReference {
  page: number | string;
  source: string;
  text: string;
}

/** Matches the exact JSON response returned by FastAPI POST /ask. */
export interface AskResponse {
  answer: string;
  source_pages: number[];
  sources: AskSourceReference[];
}

@Injectable({ providedIn: 'root' })
export class AskService {
  private readonly http = inject(HttpClient);

  /** Sends a question (with optional source filename filter) to FastAPI POST /ask. */
  askQuestion(question: string, source?: string | null): Observable<AskResponse> {
    const trimmedSource = source?.trim();
    const payload: AskRequest = trimmedSource
      ? { question: question.trim(), source: trimmedSource }
      : { question: question.trim() };

    return this.http.post<AskResponse>(API_ENDPOINTS.ask, payload);
  }

  /** Converts HttpErrorResponse or unknown errors into a clear user-facing message. */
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

    return 'An unexpected error occurred while asking the AI Assistant.';
  }
}
