import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_ENDPOINTS } from '../../core/config/api.config';
import {
  CHAT_HISTORY_STORAGE_KEY,
  ChatHistoryService,
} from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import { Assistant } from './assistant';

describe('Assistant (Chat History integration)', () => {
  let httpMock: HttpTestingController;
  let chatHistory: ChatHistoryService;
  let docContext: DocumentContextService;

  const flushDocs = (filenames: string[] = ['resume.pdf', 'sample.pdf']) => {
    const reqs = httpMock.match(API_ENDPOINTS.documents);
    for (const r of reqs) {
      r.flush({
        documents: filenames.map((filename) => ({
          filename,
          file_type: 'PDF',
          pages: 1,
          indexed_pages: [1],
          chunks: 1,
          file_size: 1000,
          last_modified: null,
          status: 'Indexed',
        })),
        total_documents: filenames.length,
        total_pages: filenames.length,
      });
    }
  };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Assistant],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    chatHistory = TestBed.inject(ChatHistoryService);
    docContext = TestBed.inject(DocumentContextService);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should save successful Q&A to localStorage and skip failed error responses', () => {
    docContext.setSelectedDocument('resume.pdf');
    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['resume.pdf']);
    const comp = fixture.componentInstance as unknown as {
      question: { set(v: string): void };
      sendMessage(): void;
      clearConversation(): void;
    };

    comp.question.set('What is the CGPA?');
    comp.sendMessage();

    const okReq = httpMock.expectOne(API_ENDPOINTS.ask);
    okReq.flush({
      answer: '8.55 CGPA',
      source_pages: [1],
      sources: [{ page: 1, source: 'resume.pdf', text: '8.55 CGPA' }],
    });

    expect(chatHistory.totalConversations()).toBe(1);
    expect(chatHistory.totalMessages()).toBe(2);

    comp.question.set('Will fail');
    comp.sendMessage();
    const errReq = httpMock.expectOne(API_ENDPOINTS.ask);
    errReq.flush({ detail: 'Ollama error' }, { status: 503, statusText: 'Unavailable' });

    expect(chatHistory.totalMessages()).toBe(2);

    comp.clearConversation();
    expect(chatHistory.activeConversationId()).toBeNull();
    expect(chatHistory.totalConversations()).toBe(1);

    comp.question.set('New conversation question');
    comp.sendMessage();
    const secondReq = httpMock.expectOne(API_ENDPOINTS.ask);
    secondReq.flush({
      answer: 'Second answer',
      source_pages: [1],
      sources: [{ page: 1, source: 'resume.pdf', text: 'Excerpt' }],
    });

    expect(chatHistory.totalConversations()).toBe(2);
    const persisted = JSON.parse(localStorage.getItem(CHAT_HISTORY_STORAGE_KEY) || '[]');
    expect(persisted.length).toBe(2);
  });

  it('should restore an active conversation and associated document on init without duplicates', () => {
    const conv = chatHistory.createConversation('sample.pdf', 'How is it evaluated?');
    chatHistory.saveExchange(
      conv.id,
      { id: 1, role: 'user', content: 'How is it evaluated?', timestamp: '2026-12-25T10:00:00.000Z' },
      {
        id: 2,
        role: 'assistant',
        content: '100 marks rubric',
        timestamp: '2026-12-25T10:00:03.000Z',
        sourcePages: [13],
        sourceFiles: ['sample.pdf'],
        sources: [{ page: 13, source: 'sample.pdf', text: 'Rubric' }],
      }
    );

    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['sample.pdf']);
    const compiled = fixture.nativeElement as HTMLElement;

    expect(docContext.selectedDocument()).toBe('sample.pdf');
    expect(compiled.querySelectorAll('.msg-row').length).toBe(2);
    expect(compiled.textContent).toContain('100 marks rubric');
    expect(compiled.textContent).toContain('Page 13');
  });

  it('should not overwrite a newly selected document with a stale active conversation and should detach on Clear filter', () => {
    const collegeConv = chatHistory.createConversation('college fee rec 2026.pdf', 'Receipt no?');
    chatHistory.saveExchange(
      collegeConv.id,
      { id: 1, role: 'user', content: 'Receipt no?', timestamp: '2026-12-25T10:00:00.000Z' },
      { id: 2, role: 'assistant', content: '01T-260951', timestamp: '2026-12-25T10:00:02.000Z' }
    );

    docContext.setSelectedDocument('nptel fee receipt.pdf');

    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['college fee rec 2026.pdf', 'nptel fee receipt.pdf']);
    const comp = fixture.componentInstance as unknown as {
      sourceFilter: { (): string };
      question: { set(v: string): void };
      sendMessage(): void;
      clearSourceFilter(): void;
      messages: { (): unknown[] };
    };

    expect(docContext.selectedDocument()).toBe('nptel fee receipt.pdf');
    expect(comp.sourceFilter()).toBe('nptel fee receipt.pdf');
    expect(chatHistory.activeConversationId()).toBeNull();

    comp.question.set('What is the NPTEL fee?');
    comp.sendMessage();
    const nptelReq = httpMock.expectOne(API_ENDPOINTS.ask);
    expect(nptelReq.request.body).toEqual({
      question: 'What is the NPTEL fee?',
      source: 'nptel fee receipt.pdf',
    });
    nptelReq.flush({
      answer: 'Rs. 1000',
      source_pages: [1],
      sources: [{ page: 1, source: 'nptel fee receipt.pdf', text: 'Fee: 1000' }],
    });
    expect(chatHistory.activeConversationId()).toBeTruthy();

    comp.clearSourceFilter();
    expect(docContext.selectedDocument()).toBeNull();
    expect(chatHistory.activeConversationId()).toBeNull();
    expect(comp.messages().length).toBe(0);
    expect(chatHistory.totalConversations()).toBe(2);

    comp.question.set('General question');
    comp.sendMessage();
    const genReq = httpMock.expectOne(API_ENDPOINTS.ask);
    expect(genReq.request.body).toEqual({ question: 'General question' });
    genReq.flush({ answer: 'General answer', source_pages: [1], sources: [] });
    expect(chatHistory.totalConversations()).toBe(3);

    chatHistory.setActiveConversation(collegeConv.id);
    docContext.setSelectedDocument(collegeConv.documentSource);
    const reopenFixture = TestBed.createComponent(Assistant);
    reopenFixture.detectChanges();
    flushDocs(['college fee rec 2026.pdf', 'nptel fee receipt.pdf']);
    expect(docContext.selectedDocument()).toBe('college fee rec 2026.pdf');
    expect((reopenFixture.nativeElement as HTMLElement).querySelectorAll('.msg-row').length).toBe(2);
  });

  it('should start a fresh conversation when switching documents and ignore an in-flight response', () => {
    docContext.setSelectedDocument('docA.pdf');
    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['docA.pdf', 'docB.pdf']);
    const comp = fixture.componentInstance as unknown as {
      question: { set(v: string): void };
      sendMessage(): void;
      onSourceFilterChange(v: string): void;
      messages: { (): unknown[] };
      isLoading: { (): boolean };
    };

    // First exchange on docA.pdf is saved
    comp.question.set('Q1 on docA');
    comp.sendMessage();
    const r1 = httpMock.expectOne(API_ENDPOINTS.ask);
    r1.flush({ answer: 'A1', source_pages: [1], sources: [{ page: 1, source: 'docA.pdf', text: 't' }] });
    expect(chatHistory.totalConversations()).toBe(1);
    expect(comp.messages().length).toBe(2);

    // Start a second request on docA.pdf, then switch to docB.pdf before it finishes
    comp.question.set('In-flight Q2');
    comp.sendMessage();
    const inFlight = httpMock.expectOne(API_ENDPOINTS.ask);

    comp.onSourceFilterChange('docB.pdf');
    expect(docContext.selectedDocument()).toBe('docB.pdf');
    expect(comp.messages().length).toBe(0);
    expect(comp.isLoading()).toBe(false);
    expect(chatHistory.activeConversationId()).toBeNull();
    expect(chatHistory.totalConversations()).toBe(1);
    expect(inFlight.cancelled).toBe(true);
  });

  it('should reply locally to greetings/acknowledgements without calling /ask', () => {
    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['resume.pdf']);
    const comp = fixture.componentInstance as unknown as {
      question: { set(v: string): void };
      sendMessage(): void;
      messages: { (): Array<{ role: string; content: string; sources?: unknown[] }> };
    };

    comp.question.set('thanks!');
    comp.sendMessage();
    httpMock.expectNone(API_ENDPOINTS.ask);

    const msgs = comp.messages();
    expect(msgs.length).toBe(2);
    expect(msgs[1].role).toBe('assistant');
    expect(msgs[1].sources).toBeUndefined();
  });

  it('should match yes/no/nope/yeah/ok thanks/bye locally but still send real questions to /ask', () => {
    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['resume.pdf']);
    const comp = fixture.componentInstance as unknown as {
      question: { set(v: string): void };
      sendMessage(): void;
      messages: { (): Array<{ role: string; content: string; sources?: unknown[] }> };
    };

    for (const phrase of ['NO!', 'Yes.', 'nope', 'Yeah', 'ok, thanks!', 'Bye!']) {
      comp.question.set(phrase);
      comp.sendMessage();
      httpMock.expectNone(API_ENDPOINTS.ask);
    }

    // Real question containing a greeting word must still go to /ask
    comp.question.set('Yes, what is the total amount?');
    comp.sendMessage();
    const req = httpMock.expectOne(API_ENDPOINTS.ask);
    expect(req.request.body).toEqual({ question: 'Yes, what is the total amount?' });
    req.flush({ answer: 'Total is 100', source_pages: [1], sources: [] });
  });

  it('should answer page count questions from GET /documents without calling /ask', () => {
    docContext.setSelectedDocument('report.pdf');
    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    const req = httpMock.expectOne(API_ENDPOINTS.documents);
    req.flush({
      documents: [
        {
          filename: 'report.pdf',
          file_type: 'PDF',
          pages: 7,
          indexed_pages: [1, 2, 3, 4, 5, 6, 7],
          chunks: 10,
          file_size: 4000,
          last_modified: null,
          status: 'Indexed',
        },
      ],
      total_documents: 1,
      total_pages: 7,
    });
    const comp = fixture.componentInstance as unknown as {
      question: { set(v: string): void };
      sendMessage(): void;
      messages: { (): Array<{ content: string; sources?: unknown[] }> };
    };

    comp.question.set('How many pages does this document have?');
    comp.sendMessage();
    httpMock.expectNone(API_ENDPOINTS.ask);
    expect(comp.messages()[1].content).toContain('7 pages');
    expect(comp.messages()[1].sources).toBeUndefined();
  });

  it('should label chips "Searched pages" when the answer says not found', () => {
    docContext.setSelectedDocument('resume.pdf');
    const fixture = TestBed.createComponent(Assistant);
    fixture.detectChanges();
    flushDocs(['resume.pdf']);
    const comp = fixture.componentInstance as unknown as {
      question: { set(v: string): void };
      sendMessage(): void;
    };

    comp.question.set('What is my passport number?');
    comp.sendMessage();
    httpMock.expectOne(API_ENDPOINTS.ask).flush({
      answer: 'I could not find this in the document.',
      source_pages: [1],
      sources: [{ page: 1, source: 'resume.pdf', text: 'Resume text' }],
    });
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Searched pages:');
  });
});
