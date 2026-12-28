import { TestBed } from '@angular/core/testing';
import { DocumentContextService } from './document-context.service';

describe('DocumentContextService', () => {
  let service: DocumentContextService;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(DocumentContextService);
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it('should start with no selected document', () => {
    expect(service.selectedDocument()).toBeNull();
  });

  it('should store, trim, and clear the selected document filename', () => {
    service.setSelectedDocument('  report.pdf  ');
    expect(service.selectedDocument()).toBe('report.pdf');
    expect(sessionStorage.getItem('smart_doc_insights_selected_document')).toBe('report.pdf');

    service.clearSelectedDocument();
    expect(service.selectedDocument()).toBeNull();
    expect(sessionStorage.getItem('smart_doc_insights_selected_document')).toBeNull();
  });
});
