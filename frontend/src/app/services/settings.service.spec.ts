import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../core/config/api.config';
import { SettingsService, SystemHealthResponse } from './settings.service';

describe('SettingsService', () => {
  let service: SettingsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SettingsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should GET /health and return typed status and config', () => {
    const mockRes: SystemHealthResponse = {
      backend: 'online',
      ollama: {
        connected: true,
        url: 'http://localhost:11434',
        model: 'llama3.2:3b',
        model_available: true,
        error: null,
      },
      config: {
        embedding_model: 'all-MiniLM-L6-v2',
        chunk_size: 800,
        overlap: 150,
        ocr_scale: 3.0,
        accepted_file_types: ['.pdf'],
        max_file_size_mb: null,
        indexed_chunks: 53,
      },
    };
    let result: SystemHealthResponse | undefined;

    service.getHealth().subscribe((res) => (result = res));
    const req = httpMock.expectOne(API_ENDPOINTS.health);
    expect(req.request.method).toBe('GET');
    req.flush(mockRes);
    expect(result).toEqual(mockRes);
  });
});
