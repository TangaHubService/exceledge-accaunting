/** Digits with the usual separators, 6 to 30 characters; an empty value means no number. */
export const isPhone = (value: string | null | undefined) => !value || /^\+?[\d\s().\/-]{6,30}$/.test(value);
export const PHONE_MESSAGE = "Enter a phone number, such as 0788 000 000";
