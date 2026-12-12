/** A real phone call placed by the server. The browser names a role, never a number. */
export type PhoneRole = 'family' | 'guardian' | 'helpline';
export type PhoneResult = 'ok' | 'error' | 'not_set' | 'already_calling';
/**
 * What Saathi tells the person on the call and answers their questions from (emergency details).
 * Without it the call is the short alert.
 */
export interface CallBrief {
  recipient: string;
  relation: string;
  elder: string;
  summary: string;
  details: string;
  lang: 'hi' | 'en';
}
export type PhoneCall = (role: PhoneRole, elderName: string, brief?: CallBrief) => Promise<PhoneResult>;
