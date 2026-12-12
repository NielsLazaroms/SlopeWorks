import {afterNextRender, Component, computed, inject, InjectionToken, signal, ChangeDetectionStrategy} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {
  MnConfigService,
  MnContactFormData,
  MnContactFormFailure,
  MnContactFormResult,
  mnContactFormMailto,
  MnLanguageService,
  MnSectionDirective,
  MnTranslatePipe,
  provideMnComponentConfig,
  sendMnContactForm,
} from 'mn-angular-lib/core';
import {MnButton, MnButtonTypes} from 'mn-angular-lib/button';
import {MnInputField, MnInputProps, MnTextarea, MnTextareaProps} from 'mn-angular-lib/forms';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {EyebrowComponent} from '../../../../components/eyebrow/eyebrow';
import {FORM_FIELD_CLASS, formFieldText, FormFieldText} from '../../../../components/form-fields';
import {notBlank, SUBMISSION_EMAIL_PATTERN} from '../../../../services/submission.service';

/**
 * Injected configuration for the contact section.
 *
 * The channel copy (email, phone, location) is read straight from i18n in the
 * template; this config only carries the section's prose and the note's printed
 * salutation/closing.
 */
export interface ContactSectionConfig {
  /** Lead paragraph shown beside the contact channels. */
  informationDescription?: string;
  /** Supporting line describing what to put in the message. */
  formDescription?: string;
  /** Label for the send button. */
  formButtonText?: string;
  /** Opening line printed atop the note card. */
  emailSalutation?: string;
  /** Closing line printed above the note's signature. */
  emailClosing?: string;
  /** Direct address shown as a fallback when sending fails. */
  contactEmail?: string;
}

/** DI token exposing the resolved {@link ContactSectionConfig}. */
export const APP_CONTACT_SECTION_COMPONENT_CONFIG = new InjectionToken<ContactSectionConfig>('APP_CONTACT_SECTION_CONFIG');

/** A single direct contact channel rendered in the left-hand list. */
interface ContactChannel {
  /** i18n key for the channel label (e.g. "Email"). */
  labelKey: string;
  /** i18n key for the channel value (address, number or region). */
  valueKey: string;
  /** `mailto:`/`tel:` target, or `null` for non-actionable rows (location). */
  href: string | null;
}

/** Lifecycle of a contact-form submission. */
type SendState = 'idle' | 'sending' | 'sent';

/** Longest `service` MnWebManager accepts; a longer subject also goes along in full under `extra`. */
const MAX_SERVICE_LENGTH = 120;

/** i18n key of the message shown for each reason MnWebManager did not take the message. */
const FAILURE_MESSAGE_KEYS: Record<MnContactFormFailure, string> = {
  unreachable: 'home.contact.form.error.failed',
  unavailable: 'home.contact.form.error.failed',
  limit: 'home.contact.form.error.limit',
  invalid: 'home.contact.form.error.invalid',
};

/**
 * Contact section for the `/contact` page.
 *
 * Presents the send-a-message form as an honest note to the two founders: the
 * card is framed by a printed salutation and closing, and the closing signs
 * itself with the visitor's name as they type. Submitting sends the message to
 * MnWebManager (`settings.contactForm.endpoint` in `mn-config.json5`), which mails
 * SlopeWorks with the visitor as Reply-To. The visitor gets no email, so the page
 * shows what was sent; when sending fails, a mail link with the text already in
 * it takes over, so nothing typed is lost.
 */
@Component({
  selector: 'app-contact-section',
  standalone: true,
  imports: [
    MnInputField,
    ReactiveFormsModule,
    MnButton,
    MnSectionDirective,
    MnTextarea,
    MnTranslatePipe,
    EyebrowComponent,
    RouterLink,
  ],
  providers: [
    provideMnComponentConfig<ContactSectionConfig>(APP_CONTACT_SECTION_COMPONENT_CONFIG, 'app-contact-section'),
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './contact-section.html',
})
export class ContactSectionComponent {

  /** Section copy and note framing resolved from `mn-config.json5`. */
  protected readonly componentConfig = inject(APP_CONTACT_SECTION_COMPONENT_CONFIG);

  /** Source of `settings.contactForm.endpoint`. */
  private readonly config = inject(MnConfigService);

  /** When the form appeared (`Date.now()`); a form sent within seconds of that is a bot's. */
  private shownAt = 0;

  /** What was sent (shown back on the thank-you note) or last tried (for the mail link). */
  protected readonly sentData = signal<MnContactFormData | null>(null);

  /** Current state of the submission, driving the button and result messages. */
  protected readonly sendState = signal<SendState>('idle');

  /** Translation service, used to build the reactive input placeholders. */
  private readonly language = inject(MnLanguageService);

  /**
   * Current locale as a signal so the placeholder props below recompute when the
   * visitor switches language.
   */
  private readonly locale = toSignal(this.language.locale$, {initialValue: this.language.locale});

  /**
   * The active locale wrapped in a single-element array, used as an `@for` key
   * around the text inputs so they are re-created on language switch.
   *
   * `mn-input-field` resolves its `props` only on init and on its own locale
   * subscription (which fires before Angular pushes the recomputed `props`),
   * so a plain binding leaves the translated placeholder one switch behind.
   * Re-creating the input makes it read the fresh `props` on init instead; the
   * reactive `FormControl` restores the typed value into the new instance.
   */
  protected readonly localeGroup = computed(() => [this.locale()]);

  /**
   * Message form: name, email, subject and message are required before sending
   * is enabled. `website` is a honeypot hidden from people; bots that fill it in
   * get a fake success and nothing is stored.
   */
  form = new FormGroup({
    name: new FormControl('', { validators: [Validators.required, notBlank, Validators.maxLength(200)] }),
    email: new FormControl('', { validators: [Validators.required, notBlank, Validators.pattern(SUBMISSION_EMAIL_PATTERN), Validators.maxLength(254)] }),
    subject: new FormControl('', { validators: [Validators.required, notBlank, Validators.maxLength(200)] }),
    description: new FormControl('', { validators: [Validators.required, notBlank, Validators.maxLength(5000)] }),
    website: new FormControl(''),
  });

  /**
   * Pre-fills the subject from `?subject=` (used by the Ski Trip Scan's intake
   * button). `setValue` leaves the field untouched, so no errors show yet.
   */
  constructor() {
    afterNextRender(() => (this.shownAt = Date.now()));
    const subject = inject(ActivatedRoute).snapshot.queryParamMap.get('subject')?.trim();
    if (subject) {
      this.form.controls.subject.setValue(subject.slice(0, 200));
    }
  }

  /**
   * i18n key of the message shown above the send button: why the form cannot
   * be sent yet, or why saving failed. `null` when there is nothing to report.
   */
  protected readonly formMessageKey = signal<string | null>(null);

  /**
   * The message to show above the send button. The "fields missing" notice
   * disappears by itself once every field is filled in correctly.
   */
  protected get visibleFormMessageKey(): string | null {
    const key = this.formMessageKey();
    return key === 'home.contact.form.incomplete' && this.form.valid ? null : key;
  }

  /**
   * Live value of the name field, used to sign the note's closing as the
   * visitor types. Falls back to an empty string before any input.
   */
  protected readonly nameValue = toSignal(this.form.controls.name.valueChanges, { initialValue: '' });

  /**
   * The direct-contact channels shown beside the form. Email and phone carry
   * stable `mailto:`/`tel:` targets; the location row is informational only.
   */
  protected readonly channels: ContactChannel[] = [
    { labelKey: 'home.contact.email.title', valueKey: 'home.contact.email.description', href: 'mailto:info@slopeworks.nl' },
    { labelKey: 'home.contact.call.title', valueKey: 'home.contact.call.description', href: 'tel:+32468411287' },
    { labelKey: 'home.contact.location.title', valueKey: 'home.contact.location.description', href: null },
  ];

  /**
   * Props for the name input: translated label, placeholder and error messages.
   *
   * The label goes through `props` so the library renders it with its red `*`
   * for required fields. `mn-input-field` overwrites its config-resolved
   * label/placeholder with `props`, so they must be supplied here rather than in
   * `mn-config.json5`. Kept as a `computed` so it re-resolves on language switch.
   */
  protected readonly nameProps = computed<MnInputProps>(() => {
    this.locale();
    return {...this.fieldText('name'), id: 'name', type: 'text', autocomplete: 'name'};
  });

  /** Props for the email input. See {@link nameProps}. */
  protected readonly emailProps = computed<MnInputProps>(() => {
    this.locale();
    return {...this.fieldText('email'), id: 'email', type: 'email', autocomplete: 'email'};
  });

  /** Props for the subject input. See {@link nameProps}. */
  protected readonly subjectProps = computed<MnInputProps>(() => {
    this.locale();
    return {...this.fieldText('subject'), id: 'subject', type: 'text'};
  });

  /**
   * Props for the message textarea: translated label and error messages. Its
   * placeholder comes from `mn-config.json5`, which the textarea keeps.
   */
  protected readonly descriptionProps = computed<MnTextareaProps>(() => {
    this.locale();
    const {label, errorMessages} = this.fieldText('description');
    return {id: 'description', resize: 'none', rows: 5, label, errorMessages};
  });

  /**
   * Where the address link in an error message points: a mail with the visitor's
   * text already in it once a send failed, otherwise a plain `mailto:`.
   */
  protected readonly mailLink = computed(() => {
    const to = this.componentConfig.contactEmail ?? '';
    const data = this.sentData();
    if (!data || this.sendState() === 'sent') {
      return `mailto:${to}`;
    }
    return mnContactFormMailto(to, this.subjectOf(data), data, {
      name: this.language.translate('home.contact.form.name.label'),
      email: this.language.translate('home.contact.form.email.label'),
    });
  });

  /** Host classes shared by every form field (see {@link FORM_FIELD_CLASS}). */
  protected readonly fieldClass = FORM_FIELD_CLASS;

  /** Base styling for the send button; disabled/loading state is applied per render. */
  formButton: MnButtonTypes = {
    color: 'primary',
    size: 'md',
    variant: 'fill',
    borderRadius: 'xl',
    hover: true,
  };

  /**
   * Send-button config. Stays clickable while the form is incomplete so a click
   * can point out what is missing; only disabled while sending.
   */
  get formButtonData(): MnButtonTypes {
    const sending = this.sendState() === 'sending';
    return {
      ...this.formButton,
      disabled: sending,
      loading: sending,
    };
  }

  /**
   * Translated label, placeholder and per-validator error messages for a field,
   * read from `home.contact.form.<field>.*`.
   *
   * @param field The form field the texts belong to.
   */
  private fieldText(field: 'name' | 'email' | 'subject' | 'description'): FormFieldText {
    return formFieldText(this.language, 'home.contact.form', field);
  }

  /**
   * Sends the message to MnWebManager and shows the result in place of the form.
   *
   * An incomplete form is not sent: every field shows its error and the first
   * invalid field gets focus. A filled-in honeypot is treated as sent without
   * sending anything. When MnWebManager does not take the message, the reason is
   * explained and the address link becomes a mail with the visitor's text in it.
   */
  async submit(): Promise<void> {
    if (this.sendState() === 'sending') {
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.formMessageKey.set('home.contact.form.incomplete');
      this.focusFirstInvalid();
      return;
    }
    if (this.form.controls.website.value) {
      this.sentData.set(null);
      this.sendState.set('sent');
      return;
    }

    const data = this.formData();
    this.sentData.set(data);
    this.formMessageKey.set(null);
    this.sendState.set('sending');
    const endpoint = this.config.settings.contactForm?.endpoint ?? '';
    const result = await this.post(endpoint, data, this.shownAt);
    if (result.ok) {
      this.sendState.set('sent');
      this.form.reset();
    } else {
      const offline = result.reason === 'unreachable' && !navigator.onLine;
      this.formMessageKey.set(offline ? 'home.contact.form.error.offline' : FAILURE_MESSAGE_KEYS[result.reason]);
      this.sendState.set('idle');
    }
  }

  /**
   * Posts the message to MnWebManager. A seam for tests; never throws.
   *
   * @param endpoint The site's form address.
   * @param data What the visitor filled in.
   * @param shownAt When the form appeared.
   */
  protected post(endpoint: string, data: MnContactFormData, shownAt: number): Promise<MnContactFormResult> {
    return sendMnContactForm(endpoint, data, shownAt);
  }

  /**
   * The form's values as MnWebManager takes them: the subject as `service`, and
   * in full under `extra` when it is longer than the manager allows there.
   */
  private formData(): MnContactFormData {
    const {name, email, subject, description, website} = this.form.getRawValue();
    const fullSubject = (subject ?? '').trim();
    const data: MnContactFormData = {
      name: (name ?? '').trim(),
      email: (email ?? '').trim(),
      message: (description ?? '').trim(),
      service: fullSubject.length > MAX_SERVICE_LENGTH ? fullSubject.slice(0, MAX_SERVICE_LENGTH - 1) + '…' : fullSubject,
      website: website ?? '',
    };
    if (fullSubject.length > MAX_SERVICE_LENGTH) {
      data.extra = {[this.language.translate('home.contact.form.subject.label')]: fullSubject};
    }
    return data;
  }

  /**
   * The full subject of a sent message, from `extra` when it was too long for `service`.
   *
   * @param data The message as sent.
   */
  protected subjectOf(data: MnContactFormData): string {
    const full = data.extra?.[this.language.translate('home.contact.form.subject.label')];
    return full ? String(full) : data.service ?? '';
  }

  /** Moves focus to the first field (in form order) that still has an error. */
  private focusFirstInvalid(): void {
    const first = (['name', 'email', 'subject', 'description'] as const)
      .find(field => this.form.controls[field].invalid);
    if (first) {
      document.getElementById(first)?.focus();
    }
  }

  /** Returns from the thank-you message to an empty form. */
  writeAnother(): void {
    this.formMessageKey.set(null);
    this.sentData.set(null);
    this.shownAt = Date.now();
    this.sendState.set('idle');
  }

}
