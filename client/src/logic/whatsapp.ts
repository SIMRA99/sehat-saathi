/** A share link: no API, the family member presses send themselves. */
export const waLink = (phone: string, text: string): string => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
