import type { Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { ConsentRepository, type ConsentRow } from './consent.repository.js';
import { PURPOSE_AR } from './labels.js';

const withLabel = (r: ConsentRow) => ({ ...r, purpose_label_ar: PURPOSE_AR[r.purpose] ?? r.purpose });

/** Consent is separate per purpose, and withdrawal is final (product rule 4). */
export class ConsentService {
  constructor(private readonly consents: ConsentRepository) {}

  static for(tx: Tx): ConsentService {
    return new ConsentService(new ConsentRepository(tx));
  }

  async mine() {
    return (await this.consents.mine()).map(withLabel);
  }

  /** Granting again while one is active returns the active one (one active consent per purpose and scope). */
  async grant(purpose: string, textVersion: string) {
    // Only the processing consent is needed to apply; the others come with their features (talent pool, alerts, voice).
    if (purpose !== 'application_processing') throw fail('consent_purpose_not_available');
    const current = await this.consents.currentTextVersion(purpose);
    if (!current || textVersion !== current) throw fail('consent_text_not_current');
    const row = (await this.consents.activePlatformWide(purpose)) ?? (await this.consents.grant(purpose, current));
    return withLabel(row);
  }

  async withdraw(id: string) {
    const done = await this.consents.withdraw(id);
    if (done) return withLabel(done);
    if (await this.consents.exists(id)) throw fail('consent_already_withdrawn');
    throw fail('not_found');
  }
}
