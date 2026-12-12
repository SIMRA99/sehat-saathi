/** A real phone call placed by the server. The browser names a role, never a number. */
export type PhoneRole = 'family' | 'guardian' | 'helpline';
export type PhoneResult = 'ok' | 'error' | 'not_set' | 'already_calling';
export type PhoneCall = (role: PhoneRole, elderName: string) => Promise<PhoneResult>;
