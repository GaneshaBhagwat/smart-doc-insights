import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../core/config/api.config';
import { UploadPdfResponse, UploadService } from './upload.service';

describe('UploadService', () => {
  let service: UploadService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(UploadService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should POST FormData with field name "file" and return typed response', () => {
    const file = new File(['%PDF-1.4'], 'test.pdf', { type: 'application/pdf' });
    const mockResponse: UploadPdfResponse = {
      filename: 'test.pdf',
      pages: 1,
      chunks: 2,
      ocr_pages: [],
    };
    let received: UploadPdfResponse | null = null;

    service.uploadPdf(file).subscribe((event) => {
      if (event.type === HttpEventType.Response) {
        received = event.body;
      }
    });

    const req = httpMock.expectOne(API_ENDPOINTS.upload);
    expect(req.request.method).toBe('POST');
    expect(req.request.body instanceof FormData).toBe(true);
    expect((req.request.body as FormData).get('file')).toBeTruthy();

    req.flush(mockResponse);
    expect(received).toEqual(mockResponse);
  });
});
