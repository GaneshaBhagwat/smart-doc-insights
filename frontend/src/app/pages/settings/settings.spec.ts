import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../../core/config/api.config';
import { ChatHistoryService } from '../../services/chat-history.service';
import { Settings } from './settings';

describe('Settings page', () => {
  let httpMock: HttpTestingController;
  let chatHistory: ChatHistoryService;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Settings],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    chatHistory = TestBed.inject(ChatHistoryService);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should load health status and clear chat history only after confirmation', () => {
    chatHistory.createConversation('resume.pdf', 'Test question');
    expect(chatHistory.totalConversations()).toBe(1);

    const fixture = TestBed.createComponent(Settings);
    fixture.detectChanges();

    const req = httpMock.expectOne(API_ENDPOINTS.health);
    req.flush({
      backend: 'online',
      ollama: {
        connected: false,
        url: 'http://localhost:11434',
        model: 'llama3.2:3b',
        model_available: false,
        error: 'Ollama is unreachable',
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
    });
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Connected');
    expect(compiled.textContent).toContain('Unavailable');
    expect(compiled.textContent).toContain('No hard limit enforced');

    const comp = fixture.componentInstance as unknown as {
      openClearConfirm(): void;
      executeClearHistory(): void;
    };
    comp.openClearConfirm();
    expect(chatHistory.totalConversations()).toBe(1);
    comp.executeClearHistory();
    expect(chatHistory.totalConversations()).toBe(0);
  });
});
