import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { API_ENDPOINTS } from '../../core/config/api.config';
import { ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import { Dashboard } from './dashboard';

describe('Dashboard page', () => {
  let httpMock: HttpTestingController;
  let chatHistory: ChatHistoryService;
  let docContext: DocumentContextService;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    chatHistory = TestBed.inject(ChatHistoryService);
    docContext = TestBed.inject(DocumentContextService);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should render real counts and status from services and select PDF on Ask AI', () => {
    chatHistory.createConversation('sample.pdf', 'Summary?');
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();

    httpMock.expectOne(API_ENDPOINTS.documents).flush({
      documents: [
        {
          filename: 'report.pdf',
          file_type: 'PDF',
          pages: 4,
          indexed_pages: [1, 2, 3, 4],
          chunks: 8,
          file_size: 2048,
          last_modified: null,
          status: 'Indexed',
        },
      ],
      total_documents: 1,
      total_pages: 4,
    });
    httpMock.expectOne(API_ENDPOINTS.health).flush({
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
        indexed_chunks: 8,
      },
    });
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('report.pdf');
    expect(text).toContain('4 total pages indexed');
    expect(text).toContain('Online');
    expect(text).toContain('llama3.2:3b ready');

    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const comp = fixture.componentInstance as unknown as {
      openInAssistant(doc: { filename: string }): void;
    };
    comp.openInAssistant({ filename: 'report.pdf' });
    expect(docContext.selectedDocument()).toBe('report.pdf');
    expect(chatHistory.activeConversationId()).toBeNull();
    expect(navSpy).toHaveBeenCalledWith(['/assistant']);
  });

  it('should show dash and Retry instead of 0 when backend is unreachable', () => {
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();

    httpMock
      .expectOne(API_ENDPOINTS.documents)
      .error(new ProgressEvent('error'));
    httpMock
      .expectOne(API_ENDPOINTS.health)
      .error(new ProgressEvent('error'));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('—');
    expect(el.textContent).toContain('Retry');
    expect(el.textContent).toContain('Offline');
    expect(el.textContent).not.toContain('Waiting for backend API setup');
  });
});
