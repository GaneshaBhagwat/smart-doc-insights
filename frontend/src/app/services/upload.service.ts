import { HttpClient, HttpErrorResponse, HttpEvent } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL, API_ENDPOINTS } from '../core/config/api.config';

/** Matches the exact JSON response returned by FastAPI POST /upload. */
export interface UploadPdfResponse {
  filename: string;
  pages: number;
  chunks: number;
  ocr_pages: number[];
}

@Injectable({ providedIn: 'root' })
export class UploadService {
  private readonly http = inject(HttpClient);

  /** Uploads a single PDF file using multipart/form-data with field name "file". */
  uploadPdf(file: File): Observable<HttpEvent<UploadPdfResponse>> {
    const formData = new FormData();
    formData.append('file', file, file.name);

    return this.http.post<UploadPdfResponse>(API_ENDPOINTS.upload, formData, {
      reportProgress: true,
      observe: 'events',
    });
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

      return `Upload failed (HTTP ${error.status}${error.statusText ? `: ${error.statusText}` : ''}).`;
    }

    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }

    return 'An unexpected error occurred while uploading the PDF.';
  }
}
