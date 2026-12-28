import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../core/config/api.config';
import {
  DeleteDocumentResponse,
  DocumentsListResponse,
  DocumentsService,
} from './documents.service';

describe('DocumentsService', () => {
  let service: DocumentsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DocumentsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should GET the list of indexed documents', () => {
    const mockRes: DocumentsListResponse = {
      documents: [
        {
          filename: 'doc.pdf',
          file_type: 'PDF',
          pages: 2,
          indexed_pages: [1, 2],
          chunks: 4,
          file_size: 12000,
          last_modified: '2026-12-25T13:00:00',
          status: 'Indexed',
        },
      ],
      total_documents: 1,
      total_pages: 2,
    };
    let result: DocumentsListResponse | undefined;
    service.listDocuments().subscribe((res) => (result = res));

    const req = httpMock.expectOne(API_ENDPOINTS.documents);
    expect(req.request.method).toBe('GET');
    req.flush(mockRes);
    expect(result).toEqual(mockRes);
  });

  it('should DELETE a specific encoded filename', () => {
    const mockRes: DeleteDocumentResponse = {
      filename: 'my doc.pdf',
      deleted_chunks: 3,
      file_deleted: true,
    };
    let result: DeleteDocumentResponse | undefined;
    service.deleteDocument('my doc.pdf').subscribe((res) => (result = res));

    const req = httpMock.expectOne(`${API_ENDPOINTS.documents}/my%20doc.pdf`);
    expect(req.request.method).toBe('DELETE');
    req.flush(mockRes);
    expect(result).toEqual(mockRes);
  });

  it('should extract FastAPI detail message on error', () => {
    let message = '';
    service.deleteDocument('missing.pdf').subscribe({
      error: (err) => (message = service.getErrorMessage(err)),
    });

    const req = httpMock.expectOne(`${API_ENDPOINTS.documents}/missing.pdf`);
    req.flush({ detail: "Document 'missing.pdf' not found" }, { status: 404, statusText: 'Not Found' });
    expect(message).toBe("Document 'missing.pdf' not found");
  });
});
