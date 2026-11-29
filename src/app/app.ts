import { Component, inject, signal, ChangeDetectionStrategy, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import {MnConfigService, MnLanguageService, MnSectionDirective} from 'mn-angular-lib/core';
import {NavbarComponent} from './components/navbar/navbar.component';
import {FooterComponent} from './components/footer/footer';
import {SeoService} from './services/seo.service';
import {startPreview} from './preview/start-preview';

/** Root component: the navbar, routed page and footer shell. */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, MnSectionDirective, NavbarComponent, FooterComponent],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.css'
})
export class App {
  /** Site name. */
  protected readonly title = signal('SlopeWorks');
  /** Keeps per-route title, description and structured data in sync. */
  private readonly seo = inject(SeoService);

  /** Starts syncing per-route SEO metadata, and the MnWebManager preview when framed by it. */
  constructor() {
    this.seo.init();
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      startPreview(inject(MnConfigService), inject(MnLanguageService));
    }
  }
}
