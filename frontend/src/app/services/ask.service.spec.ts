import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../core/config/api.config';
import { AskResponse, AskService } from './ask.service';

describe('AskService', () => {
  let service: AskService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AskService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should POST question without source when filter is empty', () => {
    const mockResponse: AskResponse = {
      answer: 'Sample answer',
      source_pages: [1],
      sources: [{ page: 1, source: 'resume.pdf', text: 'Excerpt' }],
    };
    let result: AskResponse | undefined;

    service.askQuestion('  What are the skills?  ', '   ').subscribe((res) => {
      result = res;
    });

    const req = httpMock.expectOne(API_ENDPOINTS.ask);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ question: 'What are the skills?' });
    req.flush(mockResponse);
    expect(result).toEqual(mockResponse);
  });

  it('should include optional source filename when provided', () => {
    service.askQuestion('CGPA?', '105_Ganesha_Bhagwat_Resume.pdf').subscribe();

    const req = httpMock.expectOne(API_ENDPOINTS.ask);
    expect(req.request.body).toEqual({
      question: 'CGPA?',
      source: '105_Ganesha_Bhagwat_Resume.pdf',
    });
    req.flush({ answer: '8.55', source_pages: [1], sources: [] });
  });

  it('should extract FastAPI detail message from HTTP error responses', () => {
    let errorText = '';

    service.askQuestion('').subscribe({
      error: (err) => {
        errorText = service.getErrorMessage(err);
      },
    });

    const req = httpMock.expectOne(API_ENDPOINTS.ask);
    req.flush({ detail: 'Question cannot be empty' }, { status: 400, statusText: 'Bad Request' });
    expect(errorText).toBe('Question cannot be empty');
  });
});
