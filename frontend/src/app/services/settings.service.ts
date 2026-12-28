import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL, API_ENDPOINTS } from '../core/config/api.config';

export interface OllamaHealthStatus {
  connected: boolean;
  url: string;
  model: string;
  model_available: boolean;
  error: string | null;
}

export interface SystemConfigInfo {
  embedding_model: string;
  chunk_size: number;
  overlap: number;
  ocr_scale: number;
  accepted_file_types: string[];
  max_file_size_mb: number | null;
  indexed_chunks: number | null;
}

export interface SystemHealthResponse {
  backend: string;
  ollama: OllamaHealthStatus;
  config: SystemConfigInfo;
}

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly http = inject(HttpClient);
  readonly apiBaseUrl = API_BASE_URL;

  getHealth(): Observable<SystemHealthResponse> {
    return this.http.get<SystemHealthResponse>(API_ENDPOINTS.health);
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return `Unable to reach the FastAPI backend at ${API_BASE_URL}.`;
      }
      const body = error.error;
      if (body && typeof body === 'object' && 'detail' in body) {
        const detail = (body as { detail?: unknown }).detail;
        if (typeof detail === 'string' && detail.trim()) {
          return detail;
        }
      }
      return `Health check failed (HTTP ${error.status}).`;
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }
    return 'Unable to verify backend status.';
  }
}
