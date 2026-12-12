import {EnvironmentInjector, runInInjectionContext} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, convertToParamMap} from '@angular/router';
import {of} from 'rxjs';
import {MnConfigService, MnContactFormData, MnContactFormResult, MnLanguageService} from 'mn-angular-lib/core';
import {vi} from 'vitest';
import {APP_CONTACT_SECTION_COMPONENT_CONFIG, ContactSectionComponent} from './contact-section';

/** Address the stub config sends the form to. */
const ENDPOINT = 'https://mnwebmanager.mn-platform.nl/api/forms/slopeworks';

/** The contact section with its send seam replaced and its protected state readable. */
class TestableContactSection extends ContactSectionComponent {
  /** Stands in for the request to MnWebManager. */
  readonly postSpy = vi.fn<(endpoint: string, data: MnContactFormData, shownAt: number) => Promise<MnContactFormResult>>();

  /** Routes sends to {@link postSpy}. */
  protected override post(endpoint: string, data: MnContactFormData, shownAt: number): Promise<MnContactFormResult> {
    return this.postSpy(endpoint, data, shownAt);
  }

  /** Current send state. */
  get state(): string {
    return this.sendState();
  }

  /** i18n key of the message above the send button. */
  get messageKey(): string | null {
    return this.formMessageKey();
  }

  /** Where the address link in an error message points. */
  get mail(): string {
    return this.mailLink();
  }

  /** What was sent or last tried. */
  get sent(): MnContactFormData | null {
    return this.sentData();
  }
}

/** Creates the section with stub config, language and route. */
function createSection(): TestableContactSection {
  TestBed.configureTestingModule({
    providers: [
      {provide: MnConfigService, useValue: {settings: {contactForm: {endpoint: ENDPOINT}}}},
      {provide: MnLanguageService, useValue: {locale: 'nl', locale$: of('nl'), translate: (key: string) => key}},
      {provide: ActivatedRoute, useValue: {snapshot: {queryParamMap: convertToParamMap({})}}},
      {provide: APP_CONTACT_SECTION_COMPONENT_CONFIG, useValue: {contactEmail: 'info@slopeworks.nl'}},
    ],
  });
  return runInInjectionContext(TestBed.inject(EnvironmentInjector), () => new TestableContactSection());
}

/**
 * Fills in every required field.
 *
 * @param section The section under test.
 * @param subject The subject to use.
 */
function fill(section: TestableContactSection, subject = 'Ski-retreat voor 20 personen'): void {
  section.form.setValue({
    name: ' Oliver Slopes ',
    email: 'oliver@bedrijf.nl',
    subject,
    description: 'Wij willen in februari.',
    website: '',
  });
}

describe('ContactSectionComponent submit', () => {
  it('sends the form to MnWebManager and shows the thank-you note', async () => {
    const section = createSection();
    section.postSpy.mockResolvedValue({ok: true});
    fill(section);

    await section.submit();

    expect(section.postSpy).toHaveBeenCalledWith(ENDPOINT, {
      name: 'Oliver Slopes',
      email: 'oliver@bedrijf.nl',
      message: 'Wij willen in februari.',
      service: 'Ski-retreat voor 20 personen',
      website: '',
    }, expect.any(Number));
    expect(section.state).toBe('sent');
    expect(section.sent?.message).toBe('Wij willen in februari.');
    expect(section.form.controls.name.value).toBeNull();
  });

  it('caps a long subject for the manager and sends it in full as an extra', async () => {
    const section = createSection();
    section.postSpy.mockResolvedValue({ok: true});
    const subject = 'x'.repeat(150);
    fill(section, subject);

    await section.submit();

    const data = section.postSpy.mock.calls[0][1];
    expect(data.service?.length).toBe(120);
    expect(data.extra).toEqual({'home.contact.form.subject.label': subject});
  });

  it('treats a filled-in honeypot as sent without sending', async () => {
    const section = createSection();
    fill(section);
    section.form.controls.website.setValue('https://spam.example');

    await section.submit();

    expect(section.postSpy).not.toHaveBeenCalled();
    expect(section.state).toBe('sent');
  });

  it('does not send an incomplete form', async () => {
    const section = createSection();

    await section.submit();

    expect(section.postSpy).not.toHaveBeenCalled();
    expect(section.messageKey).toBe('home.contact.form.incomplete');
  });

  it.each([
    ['limit', 'home.contact.form.error.limit'],
    ['invalid', 'home.contact.form.error.invalid'],
    ['unavailable', 'home.contact.form.error.failed'],
    ['unreachable', 'home.contact.form.error.failed'],
  ] as const)('explains a %s failure and offers a mail with the text in it', async (reason, key) => {
    const section = createSection();
    section.postSpy.mockResolvedValue({ok: false, reason});
    fill(section);

    await section.submit();

    expect(section.state).toBe('idle');
    expect(section.messageKey).toBe(key);
    expect(section.form.controls.description.value).toBe('Wij willen in februari.');
    expect(section.mail.startsWith('mailto:info@slopeworks.nl?')).toBe(true);
    expect(decodeURIComponent(section.mail)).toContain('Wij willen in februari.');
    expect(decodeURIComponent(section.mail)).toContain('Ski-retreat voor 20 personen');
  });

  it('says the connection is down when the visitor is offline', async () => {
    const section = createSection();
    section.postSpy.mockResolvedValue({ok: false, reason: 'unreachable'});
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fill(section);

    await section.submit();

    expect(section.messageKey).toBe('home.contact.form.error.offline');
    vi.restoreAllMocks();
  });
});
