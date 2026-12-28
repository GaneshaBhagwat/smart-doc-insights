import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

interface PageMeta {
  title: string;
  subtitle: string;
  emptyTitle: string;
  emptyDescription: string;
}

@Component({
  selector: 'app-placeholder-page',
  imports: [RouterLink],
  templateUrl: './placeholder-page.html',
  styleUrl: './placeholder-page.css',
})
export class PlaceholderPage {
  private readonly route = inject(ActivatedRoute);

  protected readonly page = toSignal(
    this.route.data.pipe(
      map((data) => ({
        title: (data['title'] as string) ?? 'Coming Soon',
        subtitle: (data['subtitle'] as string) ?? 'This section will be implemented next.',
        emptyTitle: (data['emptyTitle'] as string) ?? 'Nothing here yet',
        emptyDescription:
          (data['emptyDescription'] as string) ??
          'We will build and connect this section in a follow-up step.',
      }) satisfies PageMeta)
    ),
    {
      initialValue: {
        title: 'Smart Doc Insights',
        subtitle: '',
        emptyTitle: 'Nothing here yet',
        emptyDescription: '',
      } satisfies PageMeta,
    }
  );
}
